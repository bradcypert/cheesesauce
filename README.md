# Cheesesauce

Cheesesauce is a desktop workspace for software development. You can discuss code, manage GitHub and Linear issues, and take an issue or a standalone task through planning, local implementation and testing with a bundled Codex agent and an eligible ChatGPT plan. The agent runs without a separate OpenAI API key or global Codex installation.

## Try it

Open Cheesesauce, choose **Continue with ChatGPT**, and allow plan usage in your system browser. Pick a model from your account, attach a small source file, and ask about it. Enter submits a message. Shift+Enter adds a line. Use the square stop button to interrupt a response. Reopen a session under **Conversations** to continue it.

Ordinary chat sends prompts and selected text files to OpenAI. It accepts up to six UTF-8 files totaling 128 KB per turn. Attach only content you intend to share. A file is sent as text, so questions about later edits require attaching the updated file. Chat runs in an empty directory with read-only permissions and shell execution disabled. Choose **Add repository** for code questions, **New local task** or **Plan issue** for implementation.

Manage accounts and plan usage from **Connection settings**. OpenAI determines eligibility, limits, and model access. There is no fallback to API-key billing. The subscription connection follows OpenAI’s [local application sign-in flow](https://developers.openai.com/siwc/token-sharing-open-source) and [Codex integration](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server). Check [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) before changing distribution or enabling additional tools.

## Start with a goal

Choose **New** or press **Ctrl/Cmd+Shift+N**. Describe the outcome in your own words. For example, “Help me decide how to explain a breaking change to our users” or “Make the command line and desktop app read the same report.”

- **No project** is the default, even inside a project. Keep it for independent work or choose up to 12 saved projects. You can change this later. **Manage projects** lets you connect an existing checkout.
- **Save for later** keeps your goal on this desktop. **Talk it through** sends the goal and any selected project names to the displayed agent. The discussion can use your brief and previous replies. Selecting projects shares no repository files, local paths, project memory or tracker records.
- If the answer or document is all you need, choose **Finish**. Return through **New** or **Ideas** to look it up and **Reopen work**. No repository is required.
- With one project, **Draft one task** opens a local task form filled from the brief. Check the branch and scope before asking for a plan. The brief stays available in Ideas.
- For larger goals, choose **Draft plan** and **Break into tasks**. With multiple projects, review the project assigned to each task, then choose **Review projects**. **Save as feature** pins each default branch. **Plan remaining tasks** saves and opens the [shared approval preview](#approve-the-remaining-tasks-together). You decide when to inspect code and when to approve local work.

The arrow beside **New** opens the direct shortcuts. **Ctrl/Cmd+N** still starts a conversation.

## Work inside a project

Open **Overview → Manage projects** or use the settings button beside **All work**. Save a checkout, review its checks and optionally link a GitHub repository or Linear team. Choose the project in the switcher above **New**. Returning to a project restores its own view and list filters. The switcher shows checkout paths when names repeat.

- **Overview** shows decisions, runs and recent work. **Conversations**, **Issues**, **Tasks**, **Pull requests** and **Features** narrow the list. A shared feature appears in each participating project. Choose **All work** for unassigned work and cross-project triage.
- Use the arrow beside **New** to start a conversation, idea, issue, local task or local diff review. In a conversation, use **Preview** to inspect the project snapshot before sharing code. Selecting a project leaves running tasks alone and sends no code to an agent.
- **Home** and **Find work** span projects. **Activity** counts tasks across projects, including those queued or running. The project overview also includes other decisions, such as incoming reviews. Look for **Last opened** to see where you left off. Each row keeps its specific next action.

### Find your next task

Press **Ctrl/Cmd+K** to search work across projects. Choose **Projects** to find a checkout by name, repository or branch, or **Actions** to start something new. **Ctrl/Cmd+Shift+P** goes straight to the project switcher, with recently visited projects first. Inside the switcher, **Ctrl/Cmd+←** and **Ctrl/Cmd+→** move between tabs.

On Home or a project list, press **/** to filter. Use **↓** to focus the first match, then **↑** and **↓** to move through the list. **Enter** opens the focused item. Choose a group heading to collapse it. Searching temporarily reveals matches in collapsed groups. Press **Escape** in the filter to clear it.

Press **Space** on a row or choose its eye icon for **Quick look**. Browse with **↑** and **↓**, then press **Escape** to return to the row you just previewed. A task preview can show the plan, changed files and check results. Conversations show recent messages and features show their dependent tasks. Previews use data already on the desktop. They do not refresh checks, contact an agent or mark a request seen.

### Make the workspace yours

Press **?** outside a text field or choose the keyboard icon beside Cheesesauce. **Appearance** switches between Comfortable and Compact spacing and can stop ambient motion. The desktop remembers these settings and the widths of resizable panes. The system’s reduced motion preference takes priority.

- Right-click a work item, issue, project or diff file for actions specific to it. **Shift+F10** opens the menu from the keyboard. Use the arrows to move, Enter to choose and Escape to return.
- Drag the divider next to the issue list, planning conversation, change navigator or inspector. With a divider focused, use **←** and **→** to resize, **Shift** for larger steps and **Home** or **End** for the limits. Double-click or press **Enter** to reset. Compact windows adapt to the space available.
- In a local or GitHub review, press **F** outside an editor to focus on the diff. Use **Ctrl/Cmd+F** to search, **J** to jump to the next unread change and **C** to comment on the current change. Escape leaves a comment editor with its draft intact. In focus mode, you can still check results or compare revisions.
- Choose **Preview agent context** beside a chat, issue or planning message. Expand individual entries to inspect attachments, selected edits, issue data or the plan. The preview is local. An agent may request further source text from the selected snapshot during a turn. Ordinary chats may resume an existing provider conversation.

### Project memory

Open **Project memory** on a saved project’s Overview or search for it in **Find work**. Tell the agent something repeatable, such as “In tests/*-flow.mjs, always wait for settings to close after saving.” A successful turn can save that instruction locally. **View change** opens its history. **Undo** creates a revision, so earlier wording remains inspectable. Search, edit, pause or delete entries here. Turning off automatic capture leaves existing guidance available.

- The memory button previews what the selected agent will receive. Project-wide entries apply by default. Paths use repository-relative names, `*` within a path segment and `**` for nested folders. Topics match individual words when no path is set. Select other entries manually or **Exclude all** for one request. The limit is eight entries and 3,000 characters of guidance.
- Project chats, repository questions, task discussions, local feedback and GitHub review questions can save short decisions from your own words. Capture uses the existing agent turn and conservative English language rules. Keep credentials and private notes out of guidance. History stays in the desktop SQLite database, including deleted entries. Selected wording goes to the chosen provider. Start a new chat if earlier context should be left behind.
- A new project chat uses that project automatically. An older unbound chat can be linked on its next send. Repository questions and tasks use the saved checkout. GitHub review needs one matching origin and tracker link for the signed-in GitHub account.
- **Review & run** binds your selection to the run, including repairs. If guidance changes, dequeue and approve a waiting plan again, or review the changes at the paused run before resuming. A separate review can use its own selection. Expand a cited convention on a finding to inspect that revision. Memory never grants permissions or automatically publishes a comment.

### Explore the component gallery

Press **Ctrl/Cmd+K**, choose **Actions**, then **Component gallery**. Try a draft, dismiss a notice, select and accept example tasks, or send a message to a local echo. These examples reset when you switch tabs. They use no project data, tracker writes or model calls.

Amber marks a selection or next decision. Lavender identifies agent activity, mint marks completion and coral flags errors or destructive actions. The outline on a feature’s task strip follows your selection. A segment fills only when its task is accepted. A project keeps its pixel icon when renamed, and the landscape on Home and Overview follows your computer’s local time. Preview Lake, Peaks, Coast and City at each time of day under **Foundations**. The landscape follows the saved project ID across renames. **States** shows loading, empty, offline, private draft and confirmed merge examples.

### Take an issue to a draft PR

1. Open **Issues**. Select an assignment or choose a linked tracker to browse its backlog. **Plan issue** starts a task. If a task exists, use its next action, such as **Review plan**, or choose **Plan another task**.
2. Refine the plan and inspect the checkout, agent, file scope and checks in **Review & run**. Approve only when ready. Follow the run in **Tasks** or open **Activity** from any project.
3. In review, use the issue number in the header to revisit the request and plan. Leave inline comments, send feedback and compare revisions after checks rerun. You can switch projects mid-comment. The draft stays with its original revision.
4. **Accept locally** when satisfied. Review the commit, push destination and draft PR separately. The linked PR appears in **Pull requests**. Open it to inspect checks and feedback.

For longer work such as feature planning, integration, target updates and project setup, use the workspace back arrow or Escape to return one level. Finish or save an edit when prompted before switching. Navigation never approves a run, publication or merge.

## Choose a coding agent

Use **Connection settings → Claude Code → Test CLI connection** to try the optional Claude Code adapter. You can also open **Connections** from a task or review. The existing ChatGPT account owns the workspace, including saved projects, private drafts and tasks. Chat, repository discussions, tracker assistance and teammate PR reviews continue to use Codex.

**Experimental.** The signed-in Claude workflow has been tested with a simulated CLI. A live subscription turn is still unverified. Use the official [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) installed in your user’s `.local/bin` or on the desktop PATH. Sign in through the CLI with `claude auth login`. Check [Anthropic’s usage and distribution terms](https://code.claude.com/docs/en/legal-and-compliance) for your environment.

The connection test checks the CLI account and sends a synthetic request to Sonnet. It uses your plan allowance and sends no project data. Cheesesauce requires a recognized first-party subscription, a concrete Sonnet model and a response with built-in tools and MCP servers disabled. It passes prompts over standard input from an empty temporary directory. It does not read Claude credential files or pass through API keys. The CLI manages its own authentication and usage. Testing the connection or disconnecting ends any phone pairing.

- **Implement with** chooses a connected agent before planning a local task, GitHub or Linear issue, feature step or separate PR fix. For **Review local diff**, choose who should handle later revisions. A linked PR fix stays with the original agent. Combined changes inherit the first task’s agent.
- **Task activity** shows the agent and model. Different providers share the same two coding slots, project settings, overlap checks and pause controls. Each task keeps its own worktree. Only Cheesesauce applies proposed edits and runs approved commands.
- **AI review → Review with** lets either agent review the current local revision. Expand **Inspect exact project data to be sent** before starting. The reviewer sees the plan, eligible diff and check summary. Review findings start unchecked. Select the ones you want and choose **Send feedback** to preview the next pass with the implementing agent. Earlier reviews remain attached to their revisions.
- **Reconnect** after restarting the desktop or changing the CLI account. Cheesesauce remembers the assignment, including the verified model, and requires the same account and model before continuing. A blocked queue entry needs fresh review. Disconnecting leaves the official CLI signed in. No task switches providers automatically.

## Set up a project

Open **Projects → Set up project** or start from a task’s checkout picker. Choose a trusted Git checkout, a name and a preferred local branch. Review detected directories, choose a manager where lockfiles conflict and put checks in the order you want. **Add directory** accepts a committed relative path or `.` for the root. You can use manual checks, skip dependency restoration or leave a directory off. **Rescan** keeps your edits. Select **Use detected checks** to replace the commands in one directory.

**Try setup** runs only the selected directory at the displayed commit. Each check gets a fresh disposable copy, so checks should be independent. No uncommitted edits, global writable caches or original checkout are passed to the commands. Trials can execute project code. Expand **Trial output** to inspect a failure and retry that directory. **Save locally** works without a successful trial. Only the result, commit and settings information are saved with the project. A trial never counts toward task verification.

### Prepare offline dependencies

Install the language tools on the desktop PATH. In **Projects → Set up project**, select the directories you want and enable **Restore dependencies**. Choose **Review dependencies** to inspect the displayed commit locally. This reads pinned files and checks local inputs without running project code or contacting registries.

**Approve downloads once** covers one batch across the selected directories. Expand a registry to see the package names, versions, file types and directories involved. The listed hosts receive those package names and versions. A pip batch can include a PyPI metadata lookup to identify a matching wheel. Cheesesauce sends no registry credentials, rejects redirects and checks the files against the pinned hashes. Download approval never starts a command. Choose **Try setup** separately.

The desktop keeps verified files for reuse across tasks. Each check gets its own writable installation. Parallel tasks can share an in-progress transfer. **Cancel** stops your request and keeps completed files. Review again to see only outstanding downloads. Changing the revision, runtime, directory selection or dependency inputs requires a fresh preview. With all files available locally, setup needs no download approval.

For fully offline setup, **Choose offline inputs** accepts a dedicated directory with the subdirectories described below. Keep it free of secrets, links and unrelated files. Private registries, source builds for Python, linked JS workspaces and automatic runtime installation are outside this workflow.

On Windows, Go and Cargo need access to the `NUL` device for child process input. If a check reports access denied for `NUL`, that Windows configuration blocks the tool inside AppContainer. The desktop leaves device permissions unchanged. The Windows Server integration job uses a separate test helper that temporarily grants only its disposable profile access to `NUL`.

| Manager | Supported downloads | Existing offline inputs |
| --- | --- | --- |
| npm | Public SHA-512 tarballs from a v2 or v3 `package-lock.json` with `package.json`. Install scripts stay disabled. | The local npm cache and previously verified downloads. |
| pnpm | Public SHA-512 tarballs from a v9 `pnpm-lock.yaml`. Use pnpm 10. Installation is frozen with scripts and pnpmfile hooks disabled. | A dedicated `pnpm/` store with the v10 index and files. |
| pip | Pin every entry in `requirements.txt` with `==` and SHA-256 hashes. Automatic selection supports universal Python 3 wheels from PyPI. Install Python with venv and ensurepip. | Compatible hashed wheels in committed `wheels/` or the offline directory’s `wheels/`. |
| uv | Commit `pyproject.toml` and `uv.lock` with hashed universal Python 3 wheels from PyPI. The installer uses frozen requirements. | Supply platform-specific or other compatible wheels as for pip. |
| Go | Public requirements in `go.mod` with both module and manifest checksums in `go.sum`. The desktop verifies files from `proxy.golang.org`. An isolated `go mod vendor` reads a local file proxy. Checks use vendor mode with cgo disabled. | A committed `vendor/` including `vendor/modules.txt`. Use this for replacements, exclusions and modules that require redirects. |
| Cargo | Commit `Cargo.toml` and `Cargo.lock` with checksummed crates.io dependencies. Install stable Rust and a linker. Checks can execute build scripts and procedural macros. | Committed `vendor/` or vendored crates with checksum files under `cargo/` in the offline directory. |

Use one source per package. Disposable copies omit Git metadata, symlinks and common credential paths. Up to 64 directories and 12 checks can be active. Each staged source or offline input set has a 1 GB limit and individual files are limited to 128 MB. Never put secrets in check commands, scripts, source files, packages or logs. Task planning shares the selected commands with the agent.

### Reuse settings

Link a GitHub repository or Linear team to suggest a checkout for matching assignments. A unique account and project match selects the saved checkout. Multiple matches leave the choice to you. New tasks use the current local branch tip. Repository conversations, feature prerequisites and PR fixes retain their pinned starting points. **Reconnect** reviews a moved or replaced checkout. **Forget** removes the local settings and leaves the checkout and task history alone.

Expand project settings in a plan to adjust checks or skip a restore for that task. **Save checks as defaults** opens the project editor for review. **Compare with project** shows newer defaults. Dequeue a waiting plan before applying changes and approving it again. Changing defaults never updates approved runs. If the selected dependency metadata, package inputs or runtime change, review setup again. If an approved task changes a supported lockfile, review the revised pins at the paused checkpoint. This updates that task’s inputs only. Changes to the manager, runtime or offline directory require reviewing the project settings again. Project restores require desktop approval. When combining tasks with different settings, choose which setup to use and review the combined checks.

Run `npm run test:projects` with the six tools installed to exercise a trial and two independent task checks per manager using generated fixtures. On Windows, build the AppContainer helper first with `node scripts/windows-check.mjs`.

## Ask a repository

1. Choose **Add repository** in chat and select a trusted local Git checkout. Pick a branch or enter a commit ID. **Use commit only** keeps all working changes out. At the checked-out commit you can expand changed files, check individual files and choose **Use selected edits**. This includes the previewed working copy of each whole file, including staged and unstaged changes together.
2. Ask a question. The desktop sends your question, recent messages for this snapshot, eligible file names, search matches and requested text excerpts to the selected agent. A single investigation can use several model requests. The agent can search and read, with no commands, tests or code changes. Expand **files read** to see which files supplied text. Click a reference to inspect the cited lines. A verified location tells you what the agent saw. You still need to assess its interpretation.
3. Follow-ups use the same snapshot even if the branch or working files change. Open the repository name above the message box to review a new selection. Applying it starts fresh code context and leaves earlier messages and citations intact. Start a new session to switch repositories.
4. Choose **Turn into work** and select up to 12 messages. Only your selection and optional instructions go into the breakdown request.

| Goal | Next step |
| --- | --- |
| Fix one thing | Choose **One task** → **Preview task**. Edit the goal and acceptance criteria. **Save for later** creates a local task. **Save & draft plan** also asks the selected agent for a plan. You review it before coding starts. |
| Coordinate several tasks | Choose **Feature** → **Plan a feature** to break the work into tasks. **Plan remaining tasks** opens one approval preview for the whole breakdown. Choose **Start with a brief** if you want to refine the idea first. |
| Keep tasks and issue drafts together | Choose **Tasks & drafts** → **Preview work**. Select the items to keep and choose a repository or team for each draft. **Save selected** keeps them locally. Retry failed items individually. Review each draft for private information in Issues before publishing. |

**Source session** returns to the discussion. A saved task can also start planning later from Home with **Draft plan**. Planning reads committed code at the saved revision. Confirm the starting point when the checkout moved or the discussion included local edits. Cancelling that confirmation leaves the task saved.

The picker previews up to 100 changed files totaling 2 MB. Selected edits must fit within 512 KB. Text reads are limited to 256 KB per file. Common credential paths, symlinks and binary content are excluded. File restrictions cannot detect secrets embedded in ordinary source files. Choose only repositories and edits you can share with your agent.

## Develop an idea before you have a repository

1. Choose **Ideas** in the sidebar or **More ways to start → Idea**. Describe a problem, a rough example or a goal. From an open conversation, optionally select up to 12 messages. **Save for later** stores the idea locally. **Develop with agent** also sends the idea and selected text to your connected agent.
2. Answer one focused question at a time or edit the **Brief** directly. You can leave questions open, record decisions and exclude work. The agent highlights changed fields. Use **Undo** to restore the previous version before making more edits. If you edit while the agent is replying, compare the suggestion with your saved version before applying it.
3. Choose **Draft plan**. Review the approach, tradeoffs, risks and success criteria. Enter one outcome per line. Ask for revisions in the discussion or edit directly. Confirm that the plan still fits if you change the brief.
4. Choose **Break into tasks**. Review 1–12 tasks. Select a task to edit its acceptance criteria, choose the outcomes it covers and mark only the tasks whose code it needs. Each dependency requires a reason. Cover every outcome and remove dependency cycles before implementation. Return to **Ideas** to resume later.
5. When ready, set up a checkout in **Projects**. Choose **Connect project → Inspect repository**. The agent receives the brief, plan, tasks, eligible paths and requested excerpts from the saved default branch at the displayed commit. Uncommitted files stay out. Review the findings and each task’s plan, editable paths and offline commands. Saved project checks are included. No coding task starts during inspection.
6. **Approve & queue** authorizes local work for this batch with the displayed agent and scopes. Independent tasks enter the coding queue. Review each diff, send feedback and choose **Accept locally** to unlock dependent work on the exact accepted changes. A changed plan, checkout or prerequisite can hold affected work for review. The existing restart, overlap and download controls still apply. One-task ideas use the individual task’s delivery controls.
7. Use **Source idea** from a task or feature to revisit the original discussion and approved brief. After approval, revise remaining work in the feature workspace. Testing the combined result, publishing tracker updates, commits, pushes and PRs remain separate decisions.

Ideas are stored on this desktop under the current provider account. A project is optional until implementation. Direct approval uses one saved checkout and the idea’s agent. After **Connect project**, choose **Plan remaining tasks** for the shared preview and per-task agents. To assign multiple repositories first, choose **Save as feature** → **Edit feature**. No project memory, chat attachments or repository content are added automatically to the initial brainstorming conversation.

## Plan and deliver a feature

1. From a repository discussion, choose **Turn into work** → **Feature**, select the messages to share and choose **Plan a feature**. Edit the proposed outcome, tasks, acceptance criteria and checks. Add a prerequisite with a reason, or link a compatible existing task. **Save feature** stores the breakdown locally. Saving makes no tracker updates and starts no coding runs.
2. Open **Features** or find the feature on **Home**. Select a task to see what it needs and what it unlocks. Choose **Plan task** for individual approval or **Plan remaining tasks** for a single approval across the feature. Independent tasks use the normal coding queue.
3. **Accept locally** unlocks dependent tasks before merge. Review any overlapping inputs, then inspect **View inherited code** before drafting the next plan. Each task's review shows its contribution against the inherited files. Use **Feature** to see the cumulative diff. If a prerequisite changes, review the new input and rebuild affected tasks. Previous work remains available in Task activity.
4. Once all contributions are accepted, choose **Test feature** to review the complete diff and run the combined checks with approval. For an early subset use **Test together** and select prerequisites first. Keep results local or choose a delivery strategy in **Edit feature** before delivery starts.
5. **One combined PR** uses the combined review. **Separate task PRs** lets independent tasks ship first. Refresh PR status and update your local target branch after prerequisite PRs merge. Choose **Prepare separate branch** to inspect merged inputs and reconcile any differences. Run the checks on the new review. Each commit, push and draft PR still needs separate approval. **Refresh PRs** updates the feature with available CI, merge and release evidence.

A single-repository feature spans 2–12 tasks from one checkout, account and base commit. Selected local edits can inform the discussion but stay outside the starting code. The desktop keeps inherited trees reachable under local Git refs in `refs/cheesesauce/inputs/`. It uses new worktrees for execution and delivery. Separate PRs target the original named branch, so keep that branch up to date locally. Transfer changes made only in the combined review back to the relevant source tasks before separate delivery.

### Approve the remaining tasks together

1. Choose **Plan remaining tasks** from the breakdown or a saved feature. Check the ready and waiting counts. Drafts, linked tasks, earlier approvals and existing reviews stay on their current path. If the checkout is missing, save it in **Projects** and return to the feature.
2. Choose **Inspect repository** or **Inspect repositories**. The feature’s agent separately reads each pinned commit. It receives the feature goal, that repository’s remaining tasks, eligible paths, configured checks and requested code excerpts. Uncommitted edits stay out.
3. Review the proposal by repository. Choose **Edit** on a task to change the agent, implementation, editable paths or extra checks. Required project checks stay in place. For a dependency in another repository, choose whether to pause for text references after local acceptance. Use **Review batch** to return to the summary.
4. Choose **Approve** with the displayed task count. This covers every remaining task’s local implementation and checks. Cancelling leaves the feature saved. If a checkout, setup or existing plan has changed since inspection, inspect again. Downloads, integration checks, tracker updates and delivery still need separate approval.
5. Review each result and choose **Accept locally** to release its dependents. Open **Task activity** to review changed prerequisites or pick references. Tasks inherit accepted code only within their own repository. Other repositories receive only the reference text you explicitly select and approve.

### Plan from existing issues

1. In **Issues**, open a GitHub repository or Linear team. Focus an issue or check several, then choose **Plan a feature**. Use **Save for later** and **Resume plan** to collect more from other searches. Each tracker account, project and agent account has its own local draft with room for 30 issues.
2. **Find related issues** searches one page of open issues. Inspect up to 20 candidate titles before choosing **Suggest related issues**. The agent sees your guidance and the issue identifiers and titles. Read each suggestion and choose **Include** to add it. You can skip discovery entirely.
3. Select any comments you want from the first page of discussion. **Preview agent context** shows the selected issue descriptions, comments and guidance. Choose **Draft feature**, then edit the breakdown, answer questions in the guidance field or ask for a revision. Review both versions before replacing your edits. Changing the selected source material asks you to reset the breakdown.
4. Open **Coverage** and switch between issues and tasks. Check the quoted evidence and decide whether each issue is fully or partially covered, supplies context or should be deferred. A task can serve several issues. Only explicit code dependencies block execution. Unmapped work stays local and still counts toward feature verification.
5. Choose a trusted checkout and branch. Confirm the checkout for Linear or a different GitHub origin. **Save feature** pins the reviewed commit and creates a local feature with links to the existing issues. It creates no parent issue, issue drafts or worktrees. Choose **Plan remaining tasks** to save and go straight to the batch preview, or return from a source issue, **Features** or **Home**.

**Issue coverage** tracks verified merges for the tasks mapped to each issue. **Review changes** shows changes in scope and affected work. Recheck the coverage or use **Plan local follow-up** for new requirements. Completion is proposed only for fully covered issues once every mapped contribution has merged. Preview and approve the updates you want. A tracker outage can hide the source snapshots until access is verified again. Saved local feature text and tasks remain on this device.

### Share a feature with GitHub or Linear

Open a feature created from a repository discussion and choose **Share plan**. Pick one repository or team, check the account and visibility, and uncheck any tasks you want to keep local. Expand a row to edit the public text or search for an existing issue. **Draft public copy** sends the feature outcome and selected task descriptions and criteria to your agent. Review the result for sensitive information. **Save for later** keeps the draft on this desktop.

- **Checklist** creates one issue or appends a Tasks section to an existing one. Each row has a short reference so it can move without losing its connection. If someone renames or duplicates a row, check the match before restoring it. The final preview shows the surrounding issue description.
- **Linked issues** creates or reuses a parent and one issue per included task. After the issues have verified URLs, choose which parent and blocking relationships to add. Plain references are the default. You can choose native links where available or keep a relationship local. Check your team's automation rules before adding native links or changing statuses.

Choose **Review actions** and approve the exact preview. If a request is interrupted, check the tracker and match a created issue or verify the last update. Completed actions remain recorded. Restarting never retries a write.

**Home** and the feature workspace check for changes when opened and periodically while the desktop is visible. Open **Review changes** to compare progress, inspect conflicting descriptions, or bring tracker copy into a local feature draft. Tracker changes never start a coding run or satisfy a prerequisite. **Keep difference** dismisses a suggestion. Leave a proposal unchecked to revisit it later.

Use **Refresh PRs** to collect current delivery evidence. A verified merge can suggest checking a row or completing an issue. Finishing the parent requires every task, including local-only work. Select the updates you want and choose **Preview selected**. Multiple checkbox edits share a single description update. A changed issue, account or plan requires another review.

### Deliver across repositories

1. Save each checkout in **Projects** under the same workspace account. Start **Plan a feature** from a repository conversation on a named branch, or choose the starting checkout in a backlog draft and open **Edit breakdown**. Choose **Add project** in the feature editor. The starting checkout must match the original branch and commit.
2. Select the other projects and target branches. Arrange the proposed merge order and explain why each change goes there. To get a suggested split, expand **Ask the agent to split the work**, review the context, then inspect its proposal. You can assign tasks manually instead. Each of the 2–12 tasks belongs to one repository. Standalone task links are available for single-repository plans.
3. Accept prerequisites locally. Same-repository tasks inherit the accepted code. For a dependency in another repository, enter a relative path and choose **Preview file** to include an optional text reference with the receiving agent’s requests. External files stay out of the receiving checkout. Changed prerequisites require fresh dependent plans.
4. Open **Integration & delivery** and **Prepare candidate** for each repository. Review the contributions, choose the checks and inspect each outgoing diff. Feature-level commands apply to the starting repository. Use the saved project checks in the others.
5. Describe the shared check and enter one offline command per repository. For example, have an API command write a new `order.json` in its check directory, then select that fixture for the client’s contract test. Reorder stages independently of PR order. Each stage runs in an isolated copy and can consume one earlier output and generate one new JSON, TXT or CSV file up to 256 KB. Fixtures stay out of Git. This workflow does not start live services. Check the logs before sharing failure details for an agent fix.
6. After a passing shared run, review and accept each candidate, then approve its commit, push and draft PR individually. All drafts can open before any merge. **Refresh PRs** tracks each branch, CI, feedback, merges and releases. Follow the order manually or [approve an ordered batch](#merge-a-features-prs-in-order). New candidate trees or setup changes require a new shared check. Cheesesauce keeps the ten most recent check reports locally.

### Update a feature after the target changes

For features using one combined PR per repository, Home and the feature workspace check named targets automatically. **Review update** opens the affected repository. **Targets** shows the last local and GitHub observations. With a GitHub origin, the published branch is the delivery target. With a local-only project, Cheesesauce follows the local branch. Previews may fetch missing commit objects. They leave checkouts, indexes and branches alone.

1. Compare **Incoming**, **My changes** and **Since my review**. The update includes edits made during combined review. Unpublished edits and changes already supplied upstream are called out separately. If there is no candidate yet, prepare a combined review first.
2. For conflicts, compare the shared base and both versions. Choose a side or edit the draft. **Ask agent** sends only that file’s versions, path and your guidance. Review the result and **Approve resolution**. Drafts stay local. A changed target requires a fresh comparison.
3. Check the setup and commands, then choose **Approve update & run checks** for the selected repository. This creates a fresh worktree and keeps earlier reviews and results. A changed planning reference holds affected queued work. Dequeue and review the difference before keeping the original reference. New contents are never shared automatically.
4. Review the refreshed diff and rerun the shared check under **Integration & delivery**. Unchanged repositories keep matching local results. Each shared run regenerates its fixtures. For a shared failure, select a combined review to request a fix without replacing its PR.
5. Accept the revision locally. For an existing PR, verify both merge parents and the tested tree before **Approve merge commit**. **Approve push** separately updates the same remote branch. After an interrupted push, reopen delivery to verify the published head. Changed PR heads, unavailable targets and rewritten history require inspection. An empty patch never counts as a confirmed merge.

### Merge a feature’s PRs in order

For a multi-repository feature with one combined GitHub PR per repository, choose **View merges** on Home or open **Integration & delivery**. The desktop reads the PRs with your signed-in GitHub CLI account. Opening the view runs no checks and submits nothing.

1. Read the numbered sequence. Expand **GitHub checks** to distinguish required checks and advisory failures. Open a PR by number, follow **Review diff and feedback**, or choose **Review update** if the target moved. **Mark ready for review** requires its own confirmation and can notify reviewers. The readiness report checks up to 100 check contexts, 100 latest reviews and 100 threads per PR. Incomplete results block submission.
2. Select a merge method for each ready PR and choose where to stop with **Merge through**. Only consecutive ready PRs starting at the first unmerged repository can be included. Where GitHub uses a merge queue, the action is **Join merge queue**.
3. Choose **Review merges** and check the account, repository, branch, revisions, method, commit title and checks for each step. One approval covers only that sequence. Keep the desktop running while you work elsewhere. Cheesesauce rechecks the remaining selection before each submission and waits for GitHub to confirm the preceding merge.
4. If conditions change, expand **What changed**. Fix the blocker, refresh readiness and approve a new preview for the remaining work. A merged tree that differs from the verified candidate requires manual inspection. Cheesesauce cannot carry that verification forward automatically.

**Stop remaining merges** prevents future submissions. GitHub can finish an already submitted request, including a queued PR against an updated target. Use the PR link to manage the entry on GitHub. After a restart or account switch, the desktop checks existing submissions and requires new approval for unsent steps. If the outcome is unclear, inspect GitHub before allowing another preview. The desktop never automatically retries a write, jumps the queue or requests a rules bypass.

## Pick up work across projects

Open **Home** with **Ctrl+Shift+H** on Windows or Linux and **Cmd+Shift+H** on macOS. Use **Ctrl/Cmd+K** to jump directly to a task, conversation, issue, saved draft or review request by project, title, issue key or PR number. Arrow keys move through matches and Enter opens the selection. The project filter on Home leaves the issue desk’s current destination alone. Opening a specific assignment or draft switches the desk to that project.

- **Last opened** marks your most recent work in the list. Select a task in Home, Overview or Activity to open its next decision. **Finish comment** returns to the unsent comment on the matching revision. An earlier draft stays separate when the revision changes.
- **Investigate failure** opens recovery with the first failed check expanded for supported local tasks. **Review proposed changes** opens the amendment, and **Retry implementation** opens the guidance prompt. Choose the action inside the panel to start work.
- For an accepted standalone task, **Review commit**, **Review push** and **Draft PR** open the corresponding preview. The preview can check Git and GitHub state. Only explicit approval writes a commit, pushes a branch or opens a PR. Closing a preview or restarting the desktop leaves it closed.
- **Needs you** prioritizes uncertain operations, setup problems, failed checks, plans and reviews. A running repair stays in **Running**. Opening an item never approves a plan, starts a command or publishes a change.
- **Incoming** shows open assignments across accessible GitHub repositories and Linear teams, direct GitHub review requests and Linear review notifications. GitHub discovery skips archived repositories and checks direct requests separately. Enable **Team reviews** to also fetch requests for your teams. Linear supplies an opaque PR identifier in notifications. Open the Linear inbox to check whether the request is still outstanding.
- Pin work to keep it at the top. Marking something seen changes only this desktop’s queue. Search and **Recent** still include acknowledged items. Updated issues, new notifications and changed PR heads can return to Incoming.

Opening Home or Find work checks tracker identities, fetches My PRs and refreshes assignment and review feeds older than three minutes. Use **Refresh** to check now. Each scan reads up to three pages per feed (75 GitHub or 150 Linear records) and checks all pending draft projects in batches of four per tracker. Expand the source status to see whether more results are available or a service needs attention. No agent request is involved.

If a tracker rate-limits a refresh, Home keeps the pages it received and marks earlier results for the same verified account as potentially stale. Confirmed closures and withdrawn requests stay off the list. If Cheesesauce cannot verify access to a draft, it hides the draft on Home and in Issues. Reconnect the original account and project to see it again. Saved drafts remain on this device.

The desktop reopens your last main view for the signed-in account. It remembers Home filters and pins, the current conversation, unsent messages, plan edits and revision-specific inline comment drafts. Attachments must be selected again. A changed revision keeps earlier comment text separate so you can check its placement. Restarting never reopens confirmation dialogs or resumes a command.

## Run several tasks at once

Open **Task activity** from the sidebar or press **Ctrl/Cmd+Shift+A**, even with the sidebar hidden. Filter by **Needs you**, **Running** or **Queued**. A task appears once, with its next action. A failed check opens the report for that revision. A task waiting for capacity stays out of the attention count. Press **Escape** to return to your editor.

The desktop runs up to two coding tasks at once, each in its own Git worktree. Choose **One at a time** in Task activity to lower the limit. Active runs finish normally. Dependency setup, implementation, repairs and tests use a slot. A paused run frees its slot. Chat, planning and read-only review stay available.

- When both slots are occupied, review the files, checks and setup choices and choose **Approve & queue**. The first eligible plan starts automatically when a slot opens. Resuming a paused run, requesting another review pass and rerunning checks are interactive actions. Retry them when capacity is available.
- Use **First** or **Last** to change the order. **Hold** keeps a plan from starting. **Dequeue** returns it to editing with the plan intact.
- If an active plan touches the same files, inspect the paths and task title. Leave the new plan on hold and choose **Check again** later, revise it, or explicitly allow the overlap in separate worktrees. Changes are reviewed independently. You still need to reconcile conflicting edits before merging.
- Queued plans are checked again before starting. If the branch moved or the approval is stale, return to the plan and review it again. After restarting Cheesesauce, resume waiting entries individually. Interrupted commands are never replayed automatically.

Each run stops for local review. Committing, pushing, publishing and sending replies still require separate confirmation.

## Schedule work

**Start an approved task later.** In **Review & run**, select **Schedule once** and choose a local date and time. Review the commit, agent, files, project memory, setup, checks and repair allowance, then choose **Approve & schedule**. The plan leaves coding slots free until its start time. Open **Task activity** to reschedule, run early or cancel the start and keep the plan. At the scheduled time, the normal queue checks the approval again and waits for capacity.

**Repeat an assignment.** Open a saved project’s **Overview → Schedules → New routine**. You can also start with **New routine** on a task or in its review details. Give the agent an instruction and list individual editable files. For example, ask it to add missing CSV regression cases in `tests/csv.test.ts` and run `node --test tests/csv.test.ts`. Choose daily, weekdays or specific days of the week and a time zone.

**Preview routine** shows three dates, a sample commit, the selected agent and guidance, allowed files, offline setup, checks and automatic repairs. Previewing makes no agent request. **Approve & enable** authorizes future local runs with those permissions. Each run uses the latest committed code on the saved local branch in a separate worktree. Uncommitted changes in your checkout stay out of the run. A changed project configuration or selected memory can block a start. Review the reason in **Schedules** or **Task activity**. New downloads still require approval.

Open **Schedules** to see recent results, run now, skip a date, pause, edit or remove a routine. **Run now** leaves the next regular start in place. Pausing or removing a routine keeps existing tasks and worktrees. If a previous run is active or has unaccepted edits, review it before starting another. A run that needs no edits can still report check results.

**While you’re away.** Keep Cheesesauce open, even if minimized. Closing the last window stops scheduling. When you return, Home and Activity show missed starts. Choose **Run once now** or **Skip** for the group. Cheesesauce never replays a backlog automatically. Recurring schedules stay at the chosen local time through daylight saving changes. A skipped time is marked missed and a repeated time fires only once.

## Archive finished tasks and free disk space

Choose **Archive task** in a finished review, then **Archive and keep files**. The task leaves Home, Activity and the active Tasks list. Your worktree and staging area stay as they are. Archiving a run keeps its routine enabled and preserves any outstanding review requirement.

Use **Tasks → Archived** within a project or **Find work → Archived** across projects. Saved reviews work offline with the same workspace account. Switch revisions to see the saved diff, discussion, feedback and check output. Unsent comments stay on this desktop. Use **Unarchive** to resume work with the existing folder.

Open **Storage** from Overview or Tasks for a project, or from account settings for all projects. A scan estimates private file sizes, excluding shared Git objects, shared caches and linked files. Earlier feature worktrees are listed for comparison and kept. Missing or unverified folders have an unknown size.

1. Review the suggestions. Change each action to leave the folder alone, archive with files kept, or free space. For staged, unstaged, untracked or ignored files, use **Open folder** and resolve the edits yourself. Scan again when ready.
2. Choose **Review selection** to see the exact paths and estimated savings. Stop external builds or editors writing to those folders. **Approve cleanup** rechecks each selected task and uses Git to remove only eligible worktrees. Changed items are skipped. Local branches, commits and saved reviews remain. No remote service is changed.
3. From an archived review, choose **Restore worktree** to recreate the files at the recorded commit. If the branch moved or the path is occupied, choose a new local branch and folder. Check the restored revision and rerun configured checks before accepting it again.

## Test changes together

Open **Test together** from **Task activity** or a task’s local review. Choose 2–12 completed tasks from the same checkout, base commit and agent account. Local commits are optional. You can include your own changes by first using **Review local diff**. The selection order determines which change appears first in a conflict.

1. **Preview changes** compares the actual files against the shared base. The file list shows which tasks contributed to each change, including identical edits and clean overlaps. Previewing runs no checks and sends nothing to an agent.
2. For each conflict, inspect the base and both versions. Pick a side or edit the result. For conflicting edits to an existing text file, both side choices retain edits that merged cleanly. **Ask agent** shares the path, the three file versions and your guidance with the first task’s model. Inspect the explanation and choose **Use suggestion** to copy the proposal into your editor. Edit it further or reject it. **Approve resolution** applies to that conflict only. To recover a draft, reopen Test together from Task activity and preview the same ordered revisions. Approvals must be confirmed again.
3. Choose **Review checks**. Edit the suggested commands, add integration checks and review any offline setup. **Create & run checks** creates a separate local branch and worktree and uses the existing sandbox and queue. Leave the command list empty to create an untested review. Individual task results never count as combined checks.
4. In the new review, expand **source tasks** to revisit an input, find shared files or jump to a resolution. Leave inline feedback and request a revision as usual. **Compare and rebuild** creates another independent task so you can compare results for different selections. If an input changes on disk, refresh its local review first. Stale inputs block delivery.
5. Keep the result local or separately approve a commit, push and draft PR for the combined branch. Check the target branch and issue references in the previews. Source tasks, branches and existing PRs remain independent.

This first version supports up to 60 changed paths, up to 4 MB per UTF-8 file, 256 KB per manual conflict resolution, 4 MB of total input text and 12 commands. It excludes nested combinations, detected renames, mode changes, binary files, symlinks, submodules and restricted paths. Conflict drafts and combined reviews are stored locally. Inspect the full file contents before asking the agent for help. Credential filters cannot identify every secret.

## Work through my pull requests

Open **Home → My PRs** to see open and draft GitHub PRs you authored, including PRs created from the terminal or on GitHub. Use **Open my PR** to paste a GitHub.com PR URL. You can read, investigate and reply without a checkout or a local task. If a PR is linked to an active task, its shortcut appears alongside the task.

- Select a failed check to see the results for the current commit. **Checks** distinguishes required and optional checks when GitHub supplies that information. **Show failed step log** fetches an excerpt on demand for recognized GitHub Actions jobs. Check excerpts for private information before sharing. **Overview** shows merge conflicts, review decisions and blockers reported by GitHub.
- Select **unanswered** to open the review threads beside the diff. An unresolved inline thread counts as unanswered when the most recent comment came from someone else. Your reply moves it to waiting. Outdated threads stay accessible, and resolved threads stay out of the count. General PR discussion and review summaries are in **Discussion**.
- Write a reply directly or choose **Draft with agent**. Review the thread and optional source line, add guidance and choose **Send to agent**. Your private draft, unrelated threads and logs are excluded. Inspect the suggestion before copying it into the editor. Reply drafts are saved locally for that PR, thread and account.
- Choose **Preview reply** to check the destination, identity and exact message. Only **Post reply** sends it. A new commit, edited comment or resolved conversation invalidates the preview. Refresh and read the latest thread before confirming again. Posting leaves the thread open. If a response is lost, **Check submission** looks for a matching reply. Further replies on this PR are blocked while the result is uncertain.

Home checks up to 45 recently updated PRs outside archived repositories, with up to 100 check results and 40 review threads per PR. Opening a PR requests up to 100 threads and the latest 50 comments in each. Check GitHub directly for incomplete results. Cheesesauce disables replies to incomplete threads.

### Fix a failing check or reviewer request

1. Choose **Plan a fix** on your PR. Select up to 30 failed checks and complete, open threads. Log excerpts are opt-in. Select a trusted checkout with the same GitHub.com repository as its fetch and push origin. If the app already has a matching accepted revision, you can reuse its worktree and history.
2. Choose **Preview context**. Check the agent, commit, findings and any log excerpts for sensitive data. **Draft plan** lets the agent inspect eligible files at the published commit. If that commit is missing, the desktop fetches it through GitHub CLI without checking out the branch or changing your index. Your local edits stay out of the task.
3. Review the plan, editable paths and test commands. Approve local work, then inspect the new diff against the published commit. The report includes the agent’s response to each finding and the local test output. A failed check or an incomplete response still needs your attention.
4. **Accept locally**, review and approve the commit, then separately review and approve the push. Verify the GitHub account, repository, existing PR branch and expected commit. The app allows only fast-forward updates and checks the expected remote commit again during the push. If the branch changed, open the PR and choose **Compare new commits**. If the push result is uncertain, use **Review push** again to check the remote before retrying.
5. The task shows CI for the verified push, with a timestamp and **Refresh CI**. While the review is visible, checks refresh every 30 seconds when waiting or running and every two minutes after results arrive. Home refreshes My PRs on return. **Review checks & replies** opens the full PR. Choose **Compare published fix**, return to **Full comparison**, and check any proposed “Fixed in” reply before posting. A reply leaves the thread open.

The workflow updates an existing same-repository PR. Fork PRs remain available for reading and replies. The fix workflow never creates another PR, rebases your changes, reruns remote jobs or merges the PR. Selected findings and the local review history are saved with the task on this desktop.

## Review a teammate’s pull request

On Home, choose **Review PR** on a GitHub request. You can read the PR without a checkout. Cheesesauce uses your GitHub CLI identity to fetch the comparison, check runs and discussion. It verifies the repository ID, account, base and head. Refresh the review if those change. Drafts and private notes stay on this desktop, grouped by account and pull request. Opening a review makes no agent request.

The same reader works for local task revisions and GitHub comparisons.

- Switch between **Symbols** and **Files**. The outline estimates declarations from the patch and gives other edits a line number. Generated files and large comparisons collapse with a reason. **Whole file** fills gaps from the saved revision. The review never reads your current working files to fill gaps.
- Press **J** for the next unread change, **C** to start a comment or **Ctrl/Cmd+F** to search both sides. Click a line number and Shift-click another to select a range. Marking something read is separate from approval.
- Select a name to see text matches. Choose **Explore full source** to preview the files, revision side and installed server. After you confirm, use **D** for a definition, **R** for a reference, and **Backspace** to go back. Pin an excerpt to compare it with another. A matching test is a lead, not proof of coverage.

### Investigate a PR and run checks

Choose **Review changes** for a broad pass or click a line number and choose **Ask about selection**. Use **Ask with excerpt** on an open caller or pinned snippet to include it. Add the description, discussion or GitHub checks only when relevant. **Preview evidence** shows what the agent will receive, including any omissions. Only **Send to agent** starts the read-only request.

Open **Review history** for earlier answers and local results. A finding with a verified citation can open the corresponding source. Findings on eligible lines can become editable private notes or comment drafts. You can also dismiss a finding or start an issue. A new comparison makes earlier findings historical.

**Run checks** works independently. Enter up to six commands you trust. The preview lists the exact commands, head commit and available files. Filter by path to add or remove files, then update the preview. **Approve and run** makes a fresh offline copy of up to 120 eligible text files totaling at most 12 MB. This can execute the author’s code. Project dependencies are not installed. Commands share the copy and stop on the first failure. Only the last 16,000 characters of each command’s output are kept. Paste selected output into a question to share it. The desktop keeps up to six investigations and five check reports per review locally.

### Submit a review and return after a push

Choose **Finish review**, then **Comment**, **Approve** or **Request changes**. Write a summary and select up to 50 saved inline comments. The selection starts empty. Private notes, earlier drafts and unsaved edits stay out of the review. Choose **Preview review** to check your GitHub identity, PR, commit, decision and exact feedback. Only **Submit to GitHub** posts the review. An existing pending review on GitHub must be finished or discarded there first.

Cheesesauce rechecks the comparison and line locations before posting. If the author pushes a change, refresh and preview again. A confirmed review links to GitHub and records the commit you reviewed. If GitHub’s response is lost, use **Check submission**. Cheesesauce looks for an exact match and blocks further submissions while the result is uncertain. It never resends automatically.

To record a starting point without posting, choose **Mark reviewed locally**. Home rechecks up to 12 recently opened PRs and flags new commits, even after a review request disappears. **Since my last review** shows a read-only comparison from the last submitted or locally marked commit. Return to the full PR to draft and send feedback. If a force push breaks the comparison, use the full PR and inspect your earlier feedback there.

Open **Drafts** to review the original quote for a moved comment. Inspect a suggested match or choose a new line, then edit and save before including it in a new review. Canceling keeps the original draft.

### Optional local code navigation

The desktop searches its executable path or an absolute directory set in `CHEESESAUCE_LSP_DIR`. Use a trusted installation outside the code under review. For Node-based servers this can be an npm prefix containing the packages in `node_modules`. You need Node on the desktop’s path. Cheesesauce never installs tools on demand.

| Files | Local tools |
| --- | --- |
| TypeScript and JavaScript | `typescript` 5.9 with the language service. Linux and macOS also need `typescript-language-server` in the same npm prefix. Windows uses the TypeScript language service directly in one process. |
| Python | `pyright` |
| Go | `gopls` and the Go toolchain on Linux and macOS. Windows includes a single-process `go/types` server for definitions, references and hover within the snapshot. It does not load external dependencies or evaluate build constraints. |
| Rust | `rust-analyzer` |

Each approved language and side runs offline against a temporary source copy. The reader uses simplified project settings, excluding project plugins, build scripts and dependency installation. Expect missing results for external packages, generated code, complex modules and aliases. The preview includes up to 80 remote or 300 local files, with 256 KB per file and 8 MB of text total. Inactive servers stop after two minutes. If a server or isolation is unavailable, use text matches. The diff reader caps each GitHub list at 1,000 entries and the patch at 8 MB. Check notices for missing coverage.

Run `node --import tsx --test tests/language.integration.ts` after installing the tools and building the desktop. Set `TEST_LANGUAGE` to one language to check it separately. These tests require real servers. Regular tests use disposable Git repositories and simulated hosts.

## Manage GitHub and Linear issues

Choose **Issues** in the sidebar. Inside a saved project, select a linked tracker or **Browse trackers**. Use the project name at the top of the inbox to switch trackers, repositories or teams. You can also change the destination at the top of a new draft.

### GitHub

Install the [GitHub CLI](https://cli.github.com/) separately. If you already use it with GitHub.com, open **Issues** and choose a repository. Otherwise run `gh auth login --hostname github.com` first. You can also enter an owner/repository pair or repository URL. No local checkout is required. The GitHub identity is independent of your ChatGPT account. Check the username, repository and visibility in the review panel.

### Linear

Select **Linear**, enter a [personal API key](https://linear.app/developers/graphql#personal-api-keys) in the password field, then choose a team. Grant only the team access and issue permissions you need. Enter the key only in the connection dialog. The desktop checks the account and encrypts the key with OS-backed storage when available. Otherwise it keeps the key in memory until quit. **Forget key** removes the local connection. Revoke keys separately in Linear. Reconnect to the same workspace, account and team to see earlier drafts.

Search by words, a key such as `ENG-42`, or a Linear issue URL. The inbox displays the team’s workflow status. Completed, canceled and duplicate issues count as closed. **Close issue** chooses a completed state. **Reopen** uses the team’s default backlog or unstarted state when possible, then falls back to the first matching state in workflow order. Other edits preserve the existing status. An issue can have one assignee. Ambiguous member or label names block the write.

### Shared inbox

| To do this | Start here |
| --- | --- |
| Capture a follow-up | Select text in a conversation or issue and press **Ctrl+I** or **⌘I**. Edit the draft yourself or ask the agent to fill it in. Your unsent chat stays in place. |
| Find an issue | Press **Ctrl+Shift+I** or **⌘⇧I**. Search by words, issue key or URL in the selected repository or team. Filter by status or assignment. |
| Work from chat | Type `/issue Add a retry button to failed uploads` or `/issues #42 Draft a reply asking for reproduction steps`. Enter opens the relevant view with your request ready to send. |
| Triage several issues | Choose **Triage issues** to start with up to ten recently updated open issues, or check up to 30 in the inbox. Ask the agent to group duplicates, suggest labels or draft replies. |
| Review work | Open **Drafts**, select changes and review the exact fields. In the Issues panel, **Publish … to GitHub** or **Publish … to Linear** sends the approved changes. Find successful changes and locally linked issues in **Activity**. |

You can create issues, revise titles and descriptions, change labels and assignees, comment, close and reopen. Automatic duplicate suggestions compare against loaded issues locally. Use the duplicate check to search the selected tracker using words from the title. **Link instead** records a local reference and leaves the tracker unchanged.

When you ask the issue assistant for help, it receives the instruction, relevant draft, selected issues, loaded discussion for a focused issue, any attached excerpt, available labels and assignees, and any previous issue summary. Review private details before asking and again before publishing. GitHub CLI handles GitHub authentication. The agent only produces local proposals.

**Save draft** keeps work across restarts. A paused editor is temporary. Before publishing, the app checks the account, destination, visibility and existing issue version. A stale edit needs fresh review. Each change has its own result. If delivery is uncertain, inspect the tracker and link the result or confirm the earlier attempt failed before retrying. A remote change between the preflight check and the write is still possible.

## Start a local task

Choose **More ways to start → Local task** or the plus beside **Tasks**. Enter a title and optional requirements, select a trusted local Git checkout and base branch, then choose **Draft plan**. This needs a connected agent and Git. It works without a Git remote, GitHub CLI, or Linear key. The task stays on this device, and planning sends the task description and relevant committed code to the selected agent. Continue with the same approval and review steps below.

To associate it with an issue later, open that issue and choose **Link task**. Select **Link** next to the task. **Linked tasks** lets you return to it or remove the link. The app verifies the issue and saves a local reference. Linking preserves the discussion, plan, approval and review, and sends no tracker update.

## Take an issue to local review

1. Open **Issues**, choose an issue and click **Plan issue**. Select a trusted local Git checkout and a local base branch. Verify the destination, especially when the origin differs from the issue repository. Planning uses the displayed commit. Uncommitted edits in your original checkout stay separate.
2. Add guidance and choose **Draft plan**. The agent receives the issue snapshot, file names, relevant committed text and plan discussion. It can request more files or ask a question. Only use repositories you can share with the selected provider. File-name filters exclude common credential paths but cannot identify every embedded secret.
3. Discuss the plan or edit the plan text, file paths and commands directly. Use **Save plan** to keep edits across restarts. **Review & run** shows the version, starting commit, setup choices, repair limit, check commands, scope and file list. Check every command before choosing **Approve & implement**.
4. Cheesesauce creates a branch and a separate Git worktree under its application data directory. The agent proposes text edits. The desktop validates the paths and applies edits to approved files, then runs the approved checks in order. Checks run project code and may write throughout the worktree. Each command uses a fresh temporary home, disabled network access and a five-minute timeout. If the sandbox probe fails, the app pauses before editing. Resolve the problem and resume, or end the run to inspect the worktree.
5. Open **Tasks** in the sidebar to return to a run. **Stop** preserves partial work. A completed, failed or stopped implementation goes to **Awaiting review**. Click the check count to see the output, plan, worktree path and activity. **Open folder** opens the task worktree. Refresh the diff after external edits to check for stale results. Nothing is committed, pushed or posted to the issue by this workflow.

Install Git and the project’s test tools on the desktop. A fresh worktree excludes ignored files such as `node_modules` and local environment files. Choose checks that can run offline with the available tooling or enable the npm restore described below. Commands use the system shell on Linux and macOS and `cmd.exe` on Windows. A task supports 60 editable paths and 12 checks. For UTF-8 source files up to 4 MB, the agent can find paths, search for literal text and request line ranges. Cheesesauce sends excerpts of large files within the 450 KB request budget and matches edits against the entire pinned file locally. If implementation failed before making changes, choose **Retry implementation**, optionally add guidance, then choose **Confirm retry** to reuse the approved plan and worktree. The diff preview has a 32 MB limit.

## Guide a coding run

Choose **Review & run** on a saved plan. By default the desktop skips dependency setup and stops for review after one pass. Opt into additional work on the desktop for this run only. A plan sent to the phone authorizes only the standard single pass.

### Restore locked dependencies

For a checkout without saved project settings that has a committed root `package.json` and npm lockfile, choose **Dependencies → Restore from npm cache**. The desktop probes the sandbox and Node/npm versions, then builds a temporary cache from matching, SHA-512-verified tarballs. It runs the displayed `npm ci` command offline with lifecycle scripts disabled in a new staging directory. It moves the result into the isolated task worktree and excludes it from the app’s review snapshot. It never copies your original checkout’s dependency folder, edits ignore rules or replaces an existing installation.

If a package is missing, choose **Review dependencies** on the paused task. Approve the missing files once or supply them locally. **Retry setup** continues a root npm restore. **Resume** retries a blocked project check. The desktop verifies the worktree before continuing, preserves current results and does not replay the agent’s edits. You can end the run and review your changes at any time.

The standalone npm option requires an unchanged manifest and lockfile. Use saved project settings for the other managers or for a task that changes dependency pins.

### Repair and steer

- Under **On failed checks**, choose **Stop for review**, **Allow 1 repair** or **Allow 2 repairs**. Each repair may send the agent the current source, your guidance and up to 3,000 characters per failed check. Common credential patterns are redacted, but a log may still contain secrets. Leave automatic repair off for sensitive workloads.
- Send guidance while the agent works. If a proposed edit is still pending, the desktop discards it and asks for a new edit with the updated instruction. Guidance received during a check waits for the next agent step. It cannot expand the file list, change commands or grant more attempts. Use **Apply queued guidance** from review if the run ended before the instruction was used.
- **Pause** waits for a step boundary. A paused run survives restart. **Resume** rechecks the worktree and isolation. **Stop** interrupts the current operation and preserves partial edits. If the app exits during an active operation, the task returns to review without replaying the command.
- The agent gets the failed revision and reruns failed checks first, followed by the remaining approved suite. The desktop stops for review on success, a repeated failure, no progress, an exhausted budget, a changed worktree or a scope violation. Automatic repairs reject edits to common test paths and package metadata. Review the final diff and tests yourself.
- Click the check count in review to see the setup log, per-attempt changes, guidance and results. **Rerun checks** executes the suite without an agent edit. **Ask for a fix** approves one more scoped edit and test pass. Both clear prior acceptance. Commit, push, PR creation and tracker updates remain separate decisions.

### Recover a stopped task

Open the task from **Home**, **Activity** or its feature. The review shows where the run stopped, how many files changed and which checks finished. Open the suggested action, such as **Review progress** or **Investigate failure**. You can also open **Task recovery** from an ordinary local task review.

- **Keep your edits.** On **Progress**, inspect the current diff and check output. Add optional guidance and choose **Continue with current edits** for one editing pass against the current files, followed by the approved checks. **Run checks only** avoids an agent edit. Both clear local acceptance. If no edits were made, **Retry implementation** is also available directly from the interrupted review.
- **Resolve setup first.** A paused setup keeps its existing **Review dependencies** and **Resume** controls. Approve downloads separately. To leave a paused run and discuss the partial work, choose **End & review**. For a standalone task with a supported npm lockfile, recovery can offer an offline restore before editing. Saved projects reuse the settings shown for their checks.
- **Discuss the blocker.** Choose **Ask agent**, enter a question and optionally select up to eight files from the plan. **Preview context** shows the plan, recent discussion, run events, bounded diagnostics and up to the first 120 lines per selected file. Check the preview for sensitive content before sending. The agent can explain the failure or propose a plan change. The discussion is stored locally with the attempt. **Use as guidance** copies an answer into the next pass for editing. **Draft local follow-up** opens an editable local task without starting work.
- **Amend the plan.** Review added and removed paths, changes to instructions and the order of offline checks. Expand **Review and edit full plan** to make corrections. **Approve changes & continue** applies the amendment to this task and runs one local pass. **Decline** keeps the existing files and plan. If the files change before approval, refresh the diff and request a fresh proposal.
- **Try another approach.** From **Checkpoints**, compare a saved revision with the current files. **Create separate worktree** makes an isolated copy with the current plan. The original stays selected. Choose **Compare attempt → Use this attempt** to switch, then continue or rerun checks. Switching keeps both folders, clears acceptance and runs no agent or checks. Each attempt has its own feedback and results. Earlier attempts are visible in **Storage** and protected from batch cleanup.
- **Resume a batch.** Choose **Accept locally** on the result you want. If a feature batch has a dependent task waiting on an amended prerequisite, open the feature, select the dependent and expand **Review changed prerequisites**. Confirm the accepted inputs and the dependent’s scope with **Approve inputs & queue task**. Independent tasks keep their existing approvals. For a changed feature breakdown or a conflict, use the feature’s existing replanning or conflict resolution controls.

Recovery is available on the desktop for local coding tasks before delivery, including tasks from issues and Ideas. Scheduled routines, combined reviews and PR fixes keep their dedicated controls. Checkpoints contain Git-tracked and eligible non-ignored files. They exclude ignored dependencies and do not reproduce the index’s staged selection. Cheesesauce retains new agent snapshots through local Git references scoped to the worktree. Older snapshots may be unavailable if Git has already pruned them. Recovery never publishes changes.

### Windows isolation

Windows checks use a fresh [AppContainer](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer) identity per process, with no network capabilities. A bundled helper grants access to the task directory and disposable home, protects the worktree’s Git metadata and ends child processes when the check exits. Installed tools must be accessible to AppContainers. The runner stages Node from PATH and copies npm for commands that invoke it directly. Node preserves symlink paths when resolving modules and entry points so it can load scripts without reading the drive root. Cheesesauce stops if isolation fails.

## Review and request changes

Open a task awaiting review, or choose **More ways to start → Local diff review** to start from your own changes. For an existing diff, select a trusted Git repository, a comparison branch and optional test commands. The app copies the current tracked and non-ignored untracked files into a new worktree and creates a local branch. The original checkout and staging area stay intact. Revisions to that copy can edit eligible files in the imported diff. Check the file list and commands in the confirmation dialog.

1. Click a line number to write feedback. Shift-click another number on the same side of the same hunk to extend the selection. **Add comment** saves a local draft. Use the file or thread counts to jump around. A typed comment survives switching views during this session. Add it to keep it across restarts.
2. **AI review** starts a separate read-only agent request with eligible diff lines, the plan and check status. It accepts up to 400 KB of serialized context. Verify suggestions before acting on them. Findings start unchecked. The app keeps findings with invalid locations out of the diff.
3. Use **Send** on each thread to choose what the agent receives. Your new comments start checked. **Send feedback** previews the selected threads, editable paths and commands. **Revise & rerun checks** authorizes one pass in the same worktree. It sends the selected conversation and original excerpts with relevant source and task context. Unselected threads stay local.
4. The agent proposes edits and replies. The desktop applies permitted changes, reruns the approved checks and stops for another review. If a pass stops before the checks run, they are marked skipped. Use **All changes** to compare with the base or **Since R1** and subsequent comparisons to inspect just the latest pass. Use the revision menu to inspect older diffs and results.
5. Reply, resolve or reopen threads yourself. If the original text no longer matches unambiguously, the thread keeps its earlier location and quote. **File issue** opens a private follow-up draft. You can also use **Ctrl+I** or **⌘I** on selected text. Neither action expands the approved plan.
6. **Accept locally** records the exact tree you inspected. Refreshing after an external edit invalidates that acceptance. The service rechecks disk before accepting or starting a revision. No commit, push or tracker update is part of local acceptance.

Review history, saved comments, agent replies and check logs are stored locally without encryption. Only review repositories you are comfortable sharing with your provider. File-name filters cannot detect secrets inside source or test commands. The [review service](src/review/service.ts) owns thread state and the [diff parser](src/review/diff.ts) locates comments across revisions.

## Deliver a reviewed change

After **Accept locally**, choose **Review commit**. The same panel prepares a fresh push preview after committing and a draft PR preview after publishing a new branch. Each write requires its own approval. Choose **Stop here** to continue later from the review or Home. If the next preview fails, the previous confirmed step stays complete. **Refresh preview** checks the current state again.

1. **Review commit** shows the task worktree, Git identity, parent, reviewed tree, local check status and exact patch since the last commit. Edit the subject and optional body. **Approve commit** records that tree on the task branch. The original checkout and its index stay untouched. Set your Git user name and email first. Use a no-reply email for public work if desired.
2. **Review push** checks the GitHub CLI account, repository visibility, published base branch and remote task branch. **Approve push** sends the listed commits over HTTPS. This can trigger CI. The app sends one branch without force or tags. It rejects unexpected remote history and unpublished base commits.
3. **Draft PR** previews the title, description, source branch, destination and commit. **Open draft PR** creates the pull request. Use the PR number to open it in your browser. A subsequent approved push updates the same PR. For a task started from GitHub or Linear, **Draft issue update** opens an editable comment with the PR link. Review and publish it separately through the original issue account and destination.
4. **CI & feedback** fetches GitHub check results, annotations, commit statuses, review summaries, inline comments and PR discussion. It requests bounded [failed step logs](https://cli.github.com/manual/gh_run_view) for identifiable GitHub Actions jobs. If a source fails or exceeds 1,000 results, the panel identifies the gap and keeps the available feedback. Use **Refresh** to check for new results. Old or resolved comments may still be listed. Review excerpts for private details before selecting up to 30 items. The desktop verifies the selected items again before sharing them with the agent.
5. **Review selected** shows the exact feedback, allowed files and commands. **Revise & rerun checks** authorizes one local pass. The agent gets the selected items with the existing task context. Check the replies and diff, then accept, commit and push again if satisfied. Remote CI runs according to the repository’s workflow configuration. This local revision does not authorize replies, thread resolution, merges or remote reruns. Feature merges require [separate approval](#merge-a-features-prs-in-order).

Local commits work without a code host. Publishing supports a single GitHub.com `origin` with a same-repository PR targeting the task’s named base branch. Use `gh auth login --hostname github.com` with an account that can push, open pull requests and read checks. Delivery uses the saved CLI account and ignores token environment overrides. GitHub may restrict workflow changes or Actions logs separately. Fork PRs, custom Git hooks and signed commits are outside this workflow. Git operations disable checkout hooks. Delivery uses a temporary bare repository to keep local push configuration from changing the approved destination.

Inspect the entire patch before approval. Checks for restricted filenames, binary files and common credential patterns are incomplete safeguards. Only use trusted repositories. Commits and pushes can expose author information, private source and embedded credentials. GitHub may change between a preflight read and a write. If a write is interrupted, refresh the preview. The app reconciles confirmed commits, published heads and existing PRs before proceeding. If GitHub cannot confirm a draft request, automatic resubmission stays blocked. Check GitHub directly.

## Track a merge or report a regression

Open the task review and choose **Track PR**. Once checked, the button shows the latest saved status. Reopen it to refresh results older than a minute or choose **Refresh status**. The sidebar and phone display that saved snapshot. Closing the panel stops its release lookups. Home and the feature workspace can still refresh readiness. Active merge batches continue tracking GitHub while the desktop runs.

The panel tracks draft, ready, closed and merged PRs by number, even after branch deletion. It shows the merge commit, who merged it and when. It checks up to 12 published GitHub release tags since the merge, newest stable releases first, then prereleases. A match requires the tag to point to the merge or one of its descendants. An incomplete lookup is marked unverified. A release here describes the PR, and does not establish that a particular deployment is live or includes further local edits.

Choose **Report regression** in that panel or directly in a local review. Edit the description and select a local base containing the fix. The app warns if the merge cannot be verified on that branch. Update your checkout separately if needed, then click the repository row to refresh. **Draft plan** creates a linked local task in the same repository and starts read-only planning. You can navigate both ways through **Related tasks** or the status button. The follow-up has its own approval and can be linked to GitHub or Linear later. Reporting a regression does not publish an issue.

## Control the desktop from a phone

1. Connect both devices to the same trusted private network. In **Phone control**, choose the desktop’s Wi-Fi or Ethernet IPv4 address and select **Generate QR code**. The loopback option is only for testing on the desktop.
2. Scan the private, single-use code within three minutes. The browser connects directly to a temporary HTTPS server. Verify the address and SHA-256 certificate fingerprint against the desktop before trusting the self-signed certificate. Cancel if your browser cannot show the fingerprint, blocks the connection or the values differ. Never forward the port to the internet.
3. Check the six digits on both screens and choose **Allow phone** on the desktop. Keep that browser tab open. Reloading requires a new pairing. Choose **Revoke access** to disconnect at any time. Access also ends after an hour, when switching agent accounts or when the desktop window closes.
4. View task titles, check counts, saved delivery status and running activity. **Stop run** requires confirmation and targets only the displayed run. Stopping preserves edits already made.
5. In **Phone control**, check the saved projects under **Share for this pairing**. The phone can now open reports for those projects. Uncheck a project to remove report access and clear its open report and unsent guidance on the next refresh. A new pairing or a changed project version requires a new selection.
6. Optionally choose **Review & run** on a saved desktop plan and **Send plan to phone**. Check the plan text, file names, commands and project details before sharing them. The phone can approve or decline that single local pass for five minutes. Closing the dialog leaves the request active. Withdraw it there or in **Phone control**. Changes to the saved plan invalidate the request. Commit, push, tracker writes and PR approvals stay on the desktop.

### Review and guide approved work

Open **Needs you** for pauses, missed starts, failed checks and changes awaiting desktop review. **Running** includes the queue. **Recent** includes completed checks with no changes. **Upcoming** shows future starts in their scheduled time zones. Tap a count again to show the whole list. Open a shared run to see its agent summary, changed file names, approved scope and recorded check results. Failure excerpts are limited to four lines and 480 characters. Redaction is best effort. Share only projects whose summaries, file names, commands and diagnostics you trust on that device. Reading a report leaves the review pending on the desktop.

- **Request pause** waits for a safe checkpoint. **Send guidance** queues up to 500 characters for the next agent step. A paused run stays paused. A checks-only run cannot receive guidance. If no agent step remains, queued guidance goes unused.
- Check the next step, files, checks and remaining repairs before choosing **Resume run**. Resolve any new approvals, dependency downloads or overlapping work on the desktop. Guidance cannot expand the approved scope.
- For a missed start, review the dates and confirm **Run once now** or **Skip**. A group of missed routine dates creates at most one catch-up task. Either decision preserves the next regular start. Skipping a one-time start returns the task to its plan.
- If the phone loses contact, it clears the report and disables controls. It checks for a receipt on reconnect without resending the action. If the outcome is unclear, check the desktop before trying again.

Phone control is off by default. Only one device is paired at a time. The mobile page uses an in-memory session and receives no chat contents, file contents, command output or provider credentials from the status feed. Task titles and explicitly shared plans can contain sensitive information. The phone has no shell or general desktop command endpoint. The desktop must stay awake and reachable. Guest Wi-Fi isolation, VPNs and firewalls may prevent a connection.

## Run from source

Use Node.js 24 and npm on Linux, macOS, or Windows. Building or testing for Windows requires Go 1.21 or later for the bundled navigation server. Native Windows builds also require Clang with the Visual Studio C++ build tools and Windows SDK. Cross-packaging for Windows from Linux requires Zig. Keep optional dependencies enabled so npm installs the correct native Codex runtime.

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

The packaged issue workflow uses simulated GitHub and Linear services. The [phone test](tests/phone-flow.mjs) uses a phone-sized, sandboxed browser with a temporary certificate pinned to the loopback server. The [pairing tests](tests/phone.test.ts) exercise consent, expiry, replay protection and stale approvals. For a separate read-only check with your GitHub CLI account, run `node --import tsx scripts/check-github.ts OWNER/REPOSITORY` against a repository with issues.

The [component gallery](src/design/Gallery.tsx) renders the same [controls](src/design/Controls.tsx) and [agent inputs](src/design/Agent.tsx) as the application. Use [shared tokens](src/design/tokens.css) for desktop and phone styles. The [gallery workflow](tests/design-flow.mjs) exercises disabled actions, dialog dismissal, task progress, keyboard input and a compact window. The packaged tests also check accessible names, focus return, text contrast, reduced motion, forced colors and a zoomed desktop.

The [visual checks](tests/visual.mjs) compare the gallery, composer and review regions with small RGB tile summaries in [tests/visual](tests/visual). They allow for differences in font rendering. Inspect the corresponding PNG in `release/` when a comparison fails. After an intentional design change, rebuild the package, set `CHEESESAUCE_UPDATE_VISUALS=1` for one local smoke run, review the affected captures and baseline changes, then run the smoke suite normally. CI always compares against the checked-in baselines.

## Storage and trust boundaries

The Electron main process owns account credentials, the SQLite journal, file selection, and child processes. The sandboxed UI uses the narrow bridge in [preload](src/preload.ts). OAuth uses the system browser, a loopback callback with state and PKCE, and signed identity verification. The app requests the account’s model list and starts a fresh Codex process for each turn. It resumes the saved thread and refreshes expiring tokens in the main process.

Electron’s per-user application data directory contains `desktop.sqlite` and a private `codex` directory. Credentials are encrypted through the OS keychain when available. Without secure storage, tokens remain in memory and you will need to sign in again after quitting. Conversation history, account labels, and the Codex record of submitted text are local data and are not encrypted by Cheesesauce. Signing out disconnects the account and keeps local history.

Repository sessions retain the checkout path, commit, selected file contents, cited excerpts and work proposals locally without encryption. A missing checkout blocks new code questions but saved excerpts remain readable. The source link on a task or issue draft stays on this desktop.

Workspace navigation, local acknowledgements, search filters and unfinished text are stored in the same unencrypted database, separated by agent provider and account. Avoid pasting secrets into drafts.

The local SQLite database also retains the chosen issue destination, saved drafts, issue snapshots, source excerpts and publication results without encryption. Drafts and activity are grouped by tracker, account and project.

Delivery records retain commit messages and IDs, destination, PR, merge and release metadata, selected CI or review excerpts and agent replies locally without encryption. Unselected feedback stays in the preview.

Task records include the local description or issue snapshot, any links, local paths, discussion, plan, steering instructions, setup logs, repair attempts, check output and diff. These records are local and unencrypted. Git worktrees remain on disk after sign-out and share Git metadata with the original checkout. Preserve any desired changes before removing a worktree. Restart recovery checks active worktrees and reconciles interrupted cleanup without retrying removal. It never automatically reruns interrupted commands.

The [task service](src/tasks/service.ts) owns the approval boundary. [Agent requests](src/tasks/agent.ts) use the existing provider interface, while [Git operations](src/tasks/git.ts) and the [isolated check runner](src/tasks/checks.ts) are separate from model inference. The [run controller](src/tasks/run.ts) handles checkpoints, retry allowances and test evidence. The [toolchain adapter](src/tasks/toolchains.ts) prepares dependencies separately from agent inference. The check runner uses the [AppContainer helper](native/windows-check.c) on Windows and the sandbox executable bundled with Codex on macOS and Linux. [Task tests](tests/tasks.test.ts) use disposable repositories and a simulated agent. [The desktop test](tests/task-flow.mjs) exercises the packaged UI and native runtime against a loopback model fixture.

## Adding a code host

For incoming reviews, implement [ReviewHost](src/reading/host.ts). Return a pinned comparison, verify access and supply snapshots for each side. The [shared reader](src/reading/Guide.tsx) works with local and hosted changes. Host authentication and paging live in the [GitHub review adapter](src/reading/github.ts).

For delivery, implement [CodeHost](src/delivery/host.ts) and connect it to the [delivery service](src/delivery/service.ts). The [GitHub adapter](src/delivery/github.ts) handles the remote branch, PR, CI, conversation, merge and release APIs independently of the issue tracker. [Delivery tests](tests/delivery.test.ts) simulate those APIs. The [task tests](tests/tasks.test.ts) also use real commits and pushes to disposable local bare repositories.

## Adding an issue tracker

To participate in Home, implement the read-only [Source](src/workspace/discovery.ts) contract for viewer assignments and review requests. Return stable, account-scoped identifiers, versions and explicit coverage information.

Implement [Tracker](src/issues/tracker.ts) and register an instance alongside [GitHub](src/issues/github.ts) and [Linear](src/issues/linear.ts) in [main](src/main.ts). Map the provider’s projects, identities, issue keys, status, versions, pagination and write results into the [shared types](src/issues/types.ts). A project can represent a GitHub repository or a Linear team. Keep URL validation, authentication, and definitive rejection handling in the adapter.

[IssueDesk](src/issues/desk.ts) owns local drafts, approvals, conflict checks and delivery recovery. The [issue assistant](src/issues/agent.ts) uses the same agent interface as chat. [Issue tests](tests/issues.test.ts) exercise the common workflow with opaque keys and a simulated tracker. [Linear adapter tests](tests/linear.test.ts) exercise team scoping, pagination, authentication failures, workflow mapping and recovery with simulated GraphQL responses.

## Adding an agent

Implement [AgentProvider](src/provider.ts) and register it in [the desktop entry point](src/main.ts). Keep authentication, model discovery, native packaging, and protocol messages inside the adapter. Report supported capabilities honestly. The [session service](src/session.ts) owns user-visible history and cancellation. It stores an opaque continuation reference scoped to the provider and account. The renderer never needs a provider’s thread format.

[Provider tests](tests/sessions.test.ts) exercise a second, simulated backend. The [Claude Code adapter](src/claude/provider.ts) registers separately for coding and review. [CLI tests](tests/claude.test.ts) simulate connection checks, cancellation and account changes. See the [development plan](PLAN.md) for scope and acceptance criteria.
