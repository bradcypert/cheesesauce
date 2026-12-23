# Cheesesauce

Cheesesauce is a desktop workspace for software development. You can discuss code, capture follow-ups, and manage GitHub issues with a bundled Codex agent and an eligible ChatGPT plan. It runs without a separate API key or global Codex installation.

## Try it

Open Cheesesauce, choose **Continue with ChatGPT**, and allow plan usage in your system browser. Pick a model from your account, attach a small source file, and ask about it. Enter submits a message. Shift+Enter adds a line. Use the square stop button to interrupt a response. Reopen a session from the sidebar to continue it.

The app sends prompts and selected text files to OpenAI. It accepts up to six UTF-8 files totaling 128 KB per turn. Attach only content you intend to share. A file is sent as text, so questions about later edits require attaching the updated file. The agent runs in an empty directory with read-only permissions and shell execution disabled. It cannot inspect a whole checkout, edit files, or run your tests.

Manage accounts and plan usage from **Connection settings**. OpenAI determines eligibility, limits, and model access. There is no fallback to API-key billing. The subscription connection follows OpenAI’s [local application sign-in flow](https://developers.openai.com/siwc/token-sharing-open-source) and [Codex integration](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server). Check [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) before changing distribution or enabling additional tools.

## Manage GitHub issues

Install the [GitHub CLI](https://cli.github.com/) separately. If you already use it with GitHub.com, open **Issues** and choose a repository. Otherwise run `gh auth login --hostname github.com` first. You can also enter an owner/repository pair or repository URL. No local checkout is required. The GitHub identity is independent of your ChatGPT account. Check the username, repository and visibility in the review panel.

| To do this | Start here |
| --- | --- |
| Capture a follow-up | Select text in a conversation or issue and press **Ctrl+I** or **⌘I**. Edit the draft yourself or ask the agent to fill it in. Your unsent chat stays in place. |
| Find an issue | Press **Ctrl+Shift+I** or **⌘⇧I**. Search by words, number or issue URL in the selected repository. Filter by status or assignment. |
| Work from chat | Type `/issue Add a retry button to failed uploads` or `/issues #42 Draft a reply asking for reproduction steps`. Enter opens the relevant view with your request ready to send. |
| Triage several issues | Choose **Triage issues** to start with up to ten recently updated open issues, or check up to 30 in the inbox. Ask the agent to group duplicates, suggest labels or draft replies. |
| Review work | Open **Drafts**, select changes and review the exact fields. Only **Publish … to GitHub** sends a write. Find successful changes and locally linked issues in **Activity**. |

You can create issues, revise titles and descriptions, change labels and assignees, comment, close and reopen. Automatic duplicate suggestions compare against loaded issues locally. **Check GitHub for duplicates** searches GitHub using words from the title. **Link instead** records a local reference and leaves GitHub unchanged.

When you ask the issue assistant for help, it receives the instruction, relevant draft, selected issues, loaded discussion for a focused issue, any attached excerpt, available labels and assignees, and any previous issue summary. Review private details before asking and again before publishing. GitHub CLI handles GitHub authentication. The agent only produces local proposals.

**Save draft** keeps work across restarts. A paused editor is temporary. Before publishing, the app checks the account, destination, visibility and existing issue version. A stale edit needs fresh review. Each change has its own result. If delivery is uncertain, inspect GitHub and link the result or confirm the earlier attempt failed before retrying. A remote change between the preflight check and the write is still possible.

## Run from source

Use Node.js 24 and npm on Linux, macOS, or Windows. Keep optional dependencies enabled so npm installs the correct native Codex runtime.

```sh
npm ci
npm start
```

To verify and package the native app on the current OS, run the following commands. Close any app running from the target package directory before replacing it.

```sh
npm run check
npm test
npm run package
npm run smoke
```

On headless Linux, use `xvfb-run -a npm run smoke` for the last command. The packaged app is under `release/Cheesesauce-<platform>-<arch>`. Keep the package contents together. The Windows and macOS packages built on Linux are unsigned development builds. Native macOS packaging uses an ad hoc signature. Distribution signing and notarization are separate release work.

The [desktop workflow](.github/workflows/desktop.yml) runs these checks on native Linux, macOS, and Windows runners. Tests use a temporary profile, a test identity, and a loopback model endpoint. They exercise the real bundled Codex process without spending plan credits. A live user-approved turn remains the check for actual account access.

The packaged issue workflow uses a simulated GitHub service. For a separate read-only check with your GitHub CLI account, run `node --import tsx scripts/check-github.ts OWNER/REPOSITORY` against a repository with issues.

## Storage and trust boundaries

The Electron main process owns account credentials, the SQLite journal, file selection, and child processes. The sandboxed UI uses the narrow bridge in [preload](src/preload.ts). OAuth uses the system browser, a loopback callback with state and PKCE, and signed identity verification. The app requests the account’s model list and starts a fresh Codex process for each turn. It resumes the saved thread and refreshes expiring tokens in the main process.

Electron’s per-user application data directory contains `desktop.sqlite` and a private `codex` directory. Credentials are encrypted through the OS keychain when available. Without secure storage, tokens remain in memory and you will need to sign in again after quitting. Conversation history, account labels, and the Codex record of submitted text are local data and are not encrypted by Cheesesauce. Signing out disconnects the account and keeps local history.

The local SQLite database also retains the chosen issue destination, saved drafts, issue snapshots, source excerpts and publication results without encryption. Drafts and activity are grouped by tracker, account and project.

## Adding an issue tracker

Implement [Tracker](src/issues/tracker.ts) and register an instance alongside [GitHub](src/issues/github.ts) in [main](src/main.ts). Map the provider’s projects, identities, issue keys, status, versions, pagination and write results into the [shared types](src/issues/types.ts). A project can represent a GitHub repository or a Linear team. Keep URL validation, authentication, and definitive rejection handling in the adapter.

[IssueDesk](src/issues/desk.ts) owns local drafts, approvals, conflict checks and delivery recovery. The [issue assistant](src/issues/agent.ts) uses the same agent interface as chat. [Issue tests](tests/issues.test.ts) exercise the common workflow with opaque keys and a simulated tracker. GitHub.com is the only production tracker currently implemented.

## Adding an agent

Implement [AgentProvider](src/provider.ts) and register it in [the desktop entry point](src/main.ts). Keep authentication, model discovery, native packaging, and protocol messages inside the adapter. Report supported capabilities honestly. The [session service](src/session.ts) owns user-visible history and cancellation. It stores an opaque continuation reference scoped to the provider and account. The renderer never needs a provider’s thread format.

[Provider tests](tests/sessions.test.ts) exercise a second, simulated backend. Codex is the only implemented production adapter. See the [development plan](PLAN.md) for later milestones.
