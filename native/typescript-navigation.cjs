// A single process for immutable Windows reviews. No tsserver forks,
// project plugins, package discovery or typings installer. Source and
// dependency lookups use only the files selected for this side of the diff.
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const ts = require("./node_modules/typescript/lib/typescript.js");

const root = process.cwd();
const sources = new Map();
const key = (name) => path.resolve(name).replaceAll("\\", "/").toLowerCase();
for (const name of fs.readdirSync(root, { recursive: true })) {
  if (!/\.[cm]?[jt]sx?$/i.test(name)) continue;
  const file = path.join(root, name);
  if (!fs.lstatSync(file).isFile()) continue;
  const text = fs.readFileSync(file, "utf8");
  sources.set(key(file), {
    file,
    text,
    snapshot: ts.ScriptSnapshot.fromString(text),
  });
}
const service = ts.createLanguageService({
  getCompilationSettings: () => ({
    allowJs: true,
    checkJs: true,
    noEmit: true,
    noLib: true,
    types: [],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.Preserve,
  }),
  getScriptFileNames: () => Array.from(sources.values(), (s) => s.file),
  getScriptVersion: () => "1",
  getScriptSnapshot: (f) => sources.get(key(f))?.snapshot,
  getCurrentDirectory: () => root,
  getDefaultLibFileName: () => "",
  useCaseSensitiveFileNames: () => false,
  fileExists: (f) => sources.has(key(f)),
  readFile: (f) => sources.get(key(f))?.text,
});
function location({ fileName, textSpan }) {
  const source = sources.get(key(fileName));
  const doc = source && service.getProgram().getSourceFile(source.file);
  if (!doc) return;
  return {
    uri: pathToFileURL(source.file).href,
    range: {
      start: doc.getLineAndCharacterOfPosition(textSpan.start),
      end: doc.getLineAndCharacterOfPosition(textSpan.start + textSpan.length),
    },
  };
}
function answer({ method, params }) {
  if (method === "initialize")
    return {
      capabilities: {
        definitionProvider: true,
        referencesProvider: true,
        hoverProvider: true,
        implementationProvider: true,
      },
    };
  if (!params?.textDocument) return null;
  const source = sources.get(key(fileURLToPath(params.textDocument.uri)));
  if (!source) return null;
  const { file } = source;
  const doc = service.getProgram().getSourceFile(file);
  if (!doc) return null;
  const { line, character } = params.position;
  const offset = doc.getPositionOfLineAndCharacter(line, character);
  let rows;
  switch (method) {
    case "textDocument/definition":
      rows = service.getDefinitionAtPosition(file, offset);
      break;
    case "textDocument/references":
      rows = service
        .findReferences(file, offset)
        ?.flatMap((group) =>
          group.references.filter(
            (r) => params.context.includeDeclaration || !r.isDefinition,
          ),
        );
      break;
    case "textDocument/implementation":
      rows = service.getImplementationAtPosition(file, offset);
      break;
    case "textDocument/hover": {
      const info = service.getQuickInfoAtPosition(file, offset);
      return info
        ? { contents: ts.displayPartsToString(info.displayParts) }
        : null;
    }
    default:
      return null;
  }
  return (rows || []).slice(0, 120).map(location).filter(Boolean);
}
let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const header = buffer.indexOf("\r\n\r\n");
    if (header < 0) return;
    const length = Number(
      buffer
        .toString("ascii", 0, header)
        .match(/Content-Length:\s*(\d+)/i)?.[1],
    );
    if (!Number.isSafeInteger(length) || length < 1 || length > 12000000)
      process.exit(1);
    const end = header + 4 + length;
    if (buffer.length < end) return;
    const packet = JSON.parse(buffer.toString("utf8", header + 4, end));
    buffer = buffer.subarray(end);
    if (packet.id === undefined) continue;
    const reply = { jsonrpc: "2.0", id: packet.id };
    try {
      reply.result = answer(packet);
    } catch {
      reply.error = { code: -32603, message: "Unable to resolve symbol" };
    }
    const text = JSON.stringify(reply);
    process.stdout.write(
      "Content-Length: " + Buffer.byteLength(text) + "\r\n\r\n" + text,
    );
  }
});
