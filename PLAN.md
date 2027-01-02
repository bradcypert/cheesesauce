# Cheesesauce · Desktop development plan

**Draft for discussion** · [Shared terms](GLOSSARY.md)

Start a **session** at any stage of development. Spend a morning triaging issues, work through a design, investigate a failed check, or review changes already on disk. Resume tomorrow with the relevant issues, decisions, and evidence intact. A coding **task** is optional. The workflows below are examples of how these activities fit together.

## Confirmed first-release decisions

- **Platforms.** Support Linux, macOS, and Windows from day one. Build and test on all three starting with the first desktop milestone.
- **GitHub first.** Support standalone issue management and issue creation throughout the app. The first end-to-end coding workflow takes a GitHub issue through planning, implementation, testing, and local review. Linear uses the same interface.
- **Agent authority.** Once the developer approves the plan, the agent can edit and test locally. It must then stop for human review. Neither plan approval nor local acceptance authorizes a commit, push, pull request, or tracker update.

## Work at any stage

| Starting point | What the agent can help with | Possible outcome |
| --- | --- | --- |
| Inbox or a blank session | Search a backlog, group related reports, spot likely duplicates, and clarify missing details | A set of reviewed issue updates, a new issue, or a saved triage summary |
| Idea or design discussion | Compare approaches, identify dependencies, split a large change, and write acceptance criteria | A decision and several linked issue drafts |
| Implementation or testing | Explain a failure, isolate a regression, or identify work outside the approved scope | A local fix within scope or a follow-up issue with reproduction steps |
| Existing diff or review thread | Review developer-written or agent-written code and assess a finding | Request a change now, file a follow-up, or link an existing issue |
| CI, release, or maintenance | Investigate failures, summarize what shipped, and trace regressions | A release note or linked issue for the next cycle |

Open any supported activity directly. Reviewing an existing diff requires neither an earlier Cheesesauce plan nor an agent-authored patch. Requesting edits from that review starts a scoped plan for approval. Preserve the original checkout by copying the reviewed changes into a separate worktree before the agent edits them. Later integrations add CI and release context to the same session and issue tools.

### A day spent managing GitHub issues

Start with a GitHub connection and a repository, without a local checkout or worktree. Ask the agent to “Find recent crash reports, group likely duplicates, and draft questions for reports missing reproduction steps.” Inspect the source issues and the reasons for each suggestion. Select which changes to make, edit the proposed text, and leave the rest as drafts. End the session there or pick an issue to implement.

Support creating issues, editing titles and descriptions, managing labels and assignees, commenting, closing, and reopening where permitted. I propose letting the agent prepare changes freely. Before writing, show the destination and exact changes for each selected item. One explicit approval can cover the displayed selection. Report each result and link back to GitHub.

### Capture an issue anywhere

1. Open **New issue** from the global shortcut or a selection in a conversation, plan, test result, diff, or review thread. Keep the current view, selection, and unsent comments intact.
2. Write the issue yourself or ask the agent to draft it from selected context. Choose the destination repository. Show likely matches so you can link an existing issue instead.
3. Keep the source reference privately with the draft. Preview exactly what will be published. Leave local paths, private conversation history, logs, and code excerpts out unless deliberately included.
4. Save for later or approve creation. Record the returned issue ID and URL alongside its origin and return to the same place. Filing a follow-up never expands the current plan, starts implementation, or resolves a review thread automatically.

## GitHub issue to reviewed local changes

1. **Choose work.** Connect a local Git repository. Pick a GitHub issue from the inbox or paste its URL. Confirm the repository and base branch. Show the exact starting commit and warn if local edits are excluded.
2. **Agree on a plan.** Codex inspects the code read-only, asks questions, and proposes scope, acceptance criteria, and tests. Edit or discuss the plan. Approving a version enables local implementation. A material scope change goes back for approval.
3. **Implement and test.** The agent works in a separate Git worktree. Stream its messages, commands, test results, and changes. You can steer it, stop it, or edit in your own editor. Preserve partial work on cancellation. When the pass finishes, capture the revision and enter **Awaiting review**, even if checks failed or could not run.
4. **Review.** Inspect the complete diff alongside the plan and check results. Ask for an independent read-only AI review. Select findings and add your own inline comments. Drafts stay local until you send them to the agent.
5. **Request changes.** Sending selected threads authorizes one more local pass within the approved scope. The agent revises the code, runs relevant checks, replies to each thread, and stops for review again. Inspect only what changed since your last review, then resolve, reopen, or request another pass.
6. **Accept locally.** Approve the exact revision you inspected. Show the worktree path and branch, let you open the folder or export a patch, and preserve the work. Publishing and tracker changes are separate actions.

### What the desktop looks like

| View | Main surface | Decision |
| --- | --- | --- |
| Home | Continue work, discover new assignments and review requests, and switch projects | Open a decision, issue or review in context |
| Inbox | Search across connected sources and filter by repo, team, or assignee | Triage, create, update, or start work on an issue |
| Session | Conversation with selected issues, evidence, drafts, and proposed actions | Save a decision, approve selected changes, or continue into another activity |
| Task | Conversation beside an editable plan, with the current branch and checks visible | Approve the plan, steer, stop, or answer an approval request |
| Review | File tree, wide diff, inline threads, and a collapsible panel for findings and checks | Send selected feedback or approve this revision |

Use one switcher for sessions and tasks across views. Surface work waiting for a decision first. Keep **New issue** and saved drafts accessible everywhere.

## The review loop

Suppose a fix adds retries to an API client. On revision 1 you highlight the retry condition and write “Skip retries for 401s.” You accept an AI suggestion to test the final failed attempt. Send both together. Revision 2 should show the changed condition and new tests, with a reply and check result for each request. If the agent also rewrote the parser, that change must be visible in the comparison.

- **Capture evidence.** Save the base commit and immutable file contents for each reviewable revision, including staged, unstaged, and new non-ignored files. Account for deletions, renames, binary files, and mode changes. Keep snapshots outside the working tree and leave the developer’s index alone.
- **Anchor comments.** Store the revision, old and new paths, side, line range, selected text, and surrounding context. Reattach only on an unambiguous match. Otherwise show the original excerpt as outdated and allow manual reattachment.
- **Keep findings advisory.** Give a fresh read-only reviewer the plan, diff, and check results. Validate locations before showing inline findings. Unplaced findings stay in the summary. Only selected feedback goes to the coding agent.
- **Track the response.** Give each request an ID. Show what the agent changed, disputed, or could not finish. The developer owns resolution. Never silently drop an unanswered request.
- **Compare both ways.** Offer “All changes” from the base and “Since last review” between revisions. Any subsequent edit invalidates approval and marks previous check results as historical. Recheck the files before acting on an approval.

## Proposed architecture

Start with a single installed desktop application. Use **Electron, React, and TypeScript** for a common language across the UI, Git process management, and Codex protocol. The trade-off is a larger desktop package. Use **SQLite** for durable local records and ordinary Git for source control.

| Boundary | Responsibility |
| --- | --- |
| Desktop UI | Render tasks, plans, diffs, and approval prompts. Use a sandboxed renderer, isolated context, and a small typed preload API. |
| Local service | Own sessions, drafts, links, tasks, permissions, revisions, and recovery. Emit ordered updates the UI can replay after reconnecting. |
| Agent adapter | Start and resume Codex threads, stream turns, route approvals, steer and interrupt. Keep Codex protocol types inside this boundary. |
| Work item adapters | Search and fetch issues. Expose create, update, comment, and status actions according to the provider and account permissions. Apply only approved operations. |
| Git and checks | Create worktrees, capture revisions, compare files, and record commands, exit codes, and output against a revision. |

Run the service inside the desktop main process initially. Keep it independent of Electron so a future paired client can use the same commands. Persist task state separately from the current run. An interrupted process can leave a perfectly reviewable diff. On restart, reconcile saved state with disk and the agent thread before offering resume. Never replay a command automatically after an uncertain outcome.

### Cross-platform support

From milestone 0, run a native CI job for each operating system. Build a desktop package, launch it, and run the same workflow against a disposable repository with simulated GitHub and Codex responses. Keep live sign-in and issue checks separate from automated tests so CI never needs a personal subscription.

- Verify the packaged Codex runtime starts from the desktop without a login shell. Check Git discovery when adding repository operations. Pass arguments directly and cover paths containing spaces and non-ASCII characters.
- Test credential storage, browser sign-in callbacks, process cancellation, and sandbox enforcement on each OS. If the required isolation is unavailable, explain the problem and keep the task read-only.
- Test worktrees, line endings, case-only renames, and diff anchors on each OS. A packaged install on all three platforms must pass the same end-to-end review scenario before release.

### Subscription-backed agent

Use [Sign in with ChatGPT for local apps](https://developers.openai.com/siwc/token-sharing-open-source) and the documented [Codex app-server integration](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server). Request permission to use the selected ChatGPT plan. Show the active account and any access or usage errors. Never silently switch to API-key billing.

Launch the bundled Codex CLI over private standard input/output. Save the thread ID per session. Refresh credentials in the desktop service, restart the child when needed, and resume the thread. Use protected OS storage for credentials and exclude them from tool environments, logs, and the renderer. Verify this with a test command before enabling edits.

The integration is [in preview](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations). A successful turn proves access for the chosen account and model. A model listing alone cannot. Verify the installed CLI against the protocol before relying on it. Revisit eligibility before commercial or hosted distribution.

### One inbox, multiple sources

Use one contract for paginated search, fetching an item, and supported writes. Normalize source connection, stable external ID, display key, URL, title, description, status, labels, assignees, and update time. Preserve provider-specific state and a snapshot of the issue used for planning.

- [GitHub Issues](https://docs.github.com/en/rest/issues/issues) — scope by repository, filter pull requests out of issue results, and keep repository identity with the issue number.
- [Linear](https://linear.app/developers/graphql) — scope by workspace and team, retain the issue UUID and readable key, and let the developer map a team or project to a repository.
- **Local tasks** — start without tracker credentials. Link a work item later without losing the conversation.

Keep source status independent of task progress. Refreshes show changed requirements for review. They cannot rewrite an approved plan. A separate code-host integration handles pull requests so a Linear issue can drive a GitHub PR.

Route agent proposals through the desktop service. Bind approval to the destination, proposed fields, and original issue version. Recheck before writing and surface conflicts for review. Preserve drafts across restarts and permission failures. When a create request times out, reconcile the result before retrying. Never repeat successful changes in a partially completed batch.

### Permissions and recovery

- Treat issue text, code, and AI findings as untrusted input. None can grant access. Limit agent writes to the task workspace and keep network access off by default for commands. Describe any broader action before requesting approval.
- A [Git worktree](https://git-scm.com/docs/git-worktree) separates checkouts but shares repository metadata. Enforce permissions independently. Keep credentials and publish operations outside the agent’s reach. Follow [Electron’s security guidance](https://www.electronjs.org/docs/latest/tutorial/security).
- Allow one writer per task. Detect external edits before sending feedback or accepting a revision. Never discard a dirty worktree automatically. Distinguish failed, cancelled, skipped, and passing checks.
- Keep local history on the device. Explain that relevant code and prompts go to OpenAI for inference and tracker requests go to their respective services. Provide explicit cleanup for local history and worktrees.

## Milestone 0 status

The Linux desktop completed a live ChatGPT subscription turn. Packaged Linux tests exercised sign-in with a simulated identity, a file question, cancellation, restart, and account recovery. The native Codex test checked thread resumption across processes and denied execution of a write command. File context currently comes from explicit text attachments. The [provider interface](src/provider.ts) also has a simulated implementation for testing.

Windows x64 and macOS arm64 development packages were cross-built on Linux. Launch and sign-in on those operating systems still need native verification. The [CI workflow](.github/workflows/desktop.yml) defines native test jobs. See the [README](README.md) for build and test instructions.

## Milestone 1 status

The [issue tracker interface](src/issues/tracker.ts) and [GitHub adapter](src/issues/github.ts) support the inbox, contextual capture, agent triage, editable drafts, batch review and activity history. The desktop service owns approvals and writes. The agent supplies proposals. [Usage and shortcuts](README.md#manage-github-and-linear-issues) cover both entry points.

Live GitHub checks exercised repository discovery, issue search, details, comments and labels. Packaged Linux tests used a simulated GitHub service for publication and verified that unsent chat text survives an issue detour. Service tests cover stale changes, partial failures, uncertain delivery and recovery after restart. Live writes to a designated test repository and native Windows and macOS verification remain outstanding.

## Milestone 2 status

The [task workflow](README.md#take-an-issue-to-local-review) now pins a local Git commit, plans from the issue and committed text, and binds approval to a saved version, file list and test commands. An approved pass creates a separate branch and worktree, applies validated edits, runs isolated checks and stops for local review. The first implementation supports text edits and explicit offline test commands. Mid-run steering and inline review threads remain future work.

The Linux packaged test exercised the full flow using simulated GitHub and model responses, the bundled Codex runtime, a real disposable Git repository and a Node check. Service tests cover failure, cancellation, recovery, stale approvals, external edits, protected credentials and preservation of the original checkout and Git index. A live subscription-backed task and native macOS and Windows tests remain unverified.

## Milestone 3 status

The [review workflow](README.md#review-and-request-changes) supports issue tasks and imported local changes. Each selected feedback pass uses the latest worktree contents, preserves previous diffs and checks, and stops for another review. Inline threads retain their original excerpts, and ambiguous locations are shown separately. Read-only AI findings are advisory. Acceptance records the reviewed Git tree locally.

Packaged Linux tests used disposable repositories, a temporary application profile and simulated GitHub and model responses. They exercised inline feedback, a follow-up draft, selective revision, local checks, comparison, acceptance and existing-diff import. Service tests also cover failed revisions, a third pass, interrupted work, file drift, renames and ambiguous anchors. Native Windows and macOS verification and a live subscription-backed review remain outstanding.

## Milestone 4 status

[Linear](src/issues/linear.ts) uses the shared tracker interface for workspace and team selection, search, discussion, agent proposals, approvals and publication. A personal API key connects one workspace at a time. The app keeps drafts separate by account and team. [Local tasks](README.md#start-a-local-task) start from a description and a Git checkout, use the existing approval and review flow and can link to issues later without changing the plan.

The GraphQL operations were validated offline against [Linear’s schema](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql). Automated tests use simulated services and disposable repositories. Live Linear access, real subscription-backed task execution and native Windows and macOS verification remain outstanding.

## Milestone 5 status

[Delivery](README.md#deliver-a-reviewed-change) separates local acceptance, commit, push and draft PR approvals. The [code host interface](src/delivery/host.ts) is independent of the issue source. GitHub.com is the first host. The task can start locally, from Linear or from GitHub. Issue-backed tasks can prepare an optional PR link comment for separate tracker approval.

CI and PR feedback refresh on demand. Selected items return to the same task for a local revision, checks and another review. New commits and pushes require fresh approval. Tests exercise real local bare repositories, simulated GitHub delivery, lost responses, conflicting remote state and selected feedback. Live GitHub writes from the app, subscription-backed feedback and native macOS and Windows execution remain unverified.

## Milestone 6 status

[Merge and release tracking](README.md#track-a-merge-or-report-a-regression) uses the code host interface. A checked PR keeps a timestamped status on the task. The GitHub adapter verifies tag ancestry and distinguishes prereleases, incomplete lookups and closed PRs. Regression reports start linked local plans against a selected commit in the original repository.

[Phone control](README.md#control-the-desktop-from-a-phone) serves a paired browser on a selected private address. A phone can monitor work, interrupt one run and approve or decline one explicitly shared version of a plan. The desktop performs all execution and publishing. Tests use loopback HTTPS, a phone-sized browser, simulated host responses and disposable Git repositories. Physical phones, live release data and native Windows and macOS execution still need verification.

## Milestone 7 · Guided coding runs

[Guided coding runs](README.md#guide-a-coding-run) now support optional npm setup, explicit download approval on a cache miss, bounded repairs, steering, checkpoint pause and resume, and per-attempt review. The task service owns execution and approval. The toolchain and agent adapters stay separate. Windows uses a dedicated AppContainer helper because the elevated Codex backend requires broad filesystem reads.

### Design and acceptance criteria

**Goal.** Approve a plan, let the agent prepare an isolated worktree and work through a failing test, and steer it without starting over. Finish with a reviewable diff and evidence of what ran. The developer still owns scope and publication.

**Example.** A task fixes empty session IDs. The plan lists two files, a locked dependency restore, two checks and one optional repair attempt. The first test fails on whitespace. Send “Keep valid IDs unchanged” while the suite finishes. The next attempt uses that guidance and the failure output, edits the same two files and reruns both checks. Review shows the original failure, the repair and the final result. No commit is created.

### What the developer sees

- **Before approval**, show the base, editable paths, dependency source, exact setup and check commands, expected network access, and maximum repair attempts. Keep a single pass as the default. Offer one or two additional attempts explicitly. Show which test output may be sent to the chosen agent.
- **During a run**, show setup, editing, testing and repair in one timeline. Show the current attempt, remaining allowance, streamed output and any blocker. Keep **Steer**, **Pause after step** and **Stop now** available. A queued instruction shows when it will take effect.
- **At review**, show the cumulative diff, changes per attempt, checks tied to the tested revision, guidance used and why the run stopped. Offer **Rerun checks** separately from **Ask for a fix**. Preserve earlier failures when a later run passes.

### Build order

1. **Prove the runner works on each OS.** The [milestone 6 Windows job](https://github.com/bradcypert/cheesesauce/actions/runs/51486775179/job/159112448528) reported that restricted reads require the elevated Windows sandbox backend. Make isolated execution work on supported Windows hosts and CI. Verify it on macOS and Linux too. Probe capabilities before edits, show a concrete recovery action if unavailable and keep the run read-only. Never fall back to an unrestricted shell. Distinguish setup errors, test failures, timeouts and cancellation.
2. **Prepare dependencies once per worktree.** Start with a Node project using npm and a committed lockfile. Detect the toolchain from the pinned revision. Preview a clean, offline restore from a task-local copy of approved cached dependencies, without lifecycle scripts or inherited credentials. A cache miss pauses with the missing prerequisite and a way to retry setup. For a cold cache, add a separately approved download step limited to validated, integrity-pinned public registry packages. Keep project code and tests offline. Never copy the original checkout’s dependency directory or user configuration. Recheck the lockfile and runtime before reuse. Projects without a supported recipe retain the existing no-setup path.
3. **Repair within a budget.** After a failed project check, give the agent the current worktree revision, approved scope, relevant bounded and redacted failure output, and guidance. Validate the proposed edits against that revision. Rerun the failing check first and require the full approved suite to pass on the final revision. Stop for review on success, no progress, repeating failures or exhausted allowance. Setup errors, cancellation and uncertain side effects do not trigger a repair. Never silently weaken a check or expand scope to make it pass.
4. **Steer and recover.** Queue guidance for the next safe boundary between steps. Recheck the worktree before applying edits. If guidance changes scope or invalidates a pending edit, pause and show exactly what would change. New files outside scope, different commands, broader access or a larger budget require fresh approval. Stop interrupts the active operation and preserves partial work. After restart, reconcile the actual checkout and show the last completed step. Resume only by explicit choice, with no replay of an uncertain command.

### Boundaries

The desktop task service owns the run, one writer per worktree, cancellation, attempt accounting and durable history. Give dependency setup its own toolchain adapter alongside the isolated check runner. Keep agent requests provider-independent. A provider can propose edits and explain failures without gaining shell access. A repair attempt belongs to the current run and does not consume a human review round.

Bind approval to the plan version, base revision, editable files, setup policy, commands and retry allowance. Existing approvals grant no new permissions. Keep expanded plans desktop-only until the paired phone can display and bind every approved field. Phone status and stop remain available. Review, commit, push, PR creation and issue changes retain their separate approvals.

### Exit demo

Use a disposable locked project and a simulated agent. Start with a missing dependency, recover through approved setup, fail a real test, steer the next attempt and reach a passing full suite. Verify the original checkout and index are unchanged. Repeat with exhausted retries, an out-of-scope edit, external file changes, cancellation and restart. Confirm that no stale result appears current, no uncertain command repeats and no credentials or unapproved network access reach project code. Exercise the packaged workflow on Linux, macOS and Windows.

**Verification.** The test suite covers locked offline installs, simulated cold-cache downloads, integrity failures, isolation failures, steering during inference, pause and restart, stale revisions, retry limits, test changes and manual reruns. The packaged workflow exercises real Git and npm commands against disposable data with simulated model and host responses.

## Build order and exit tests

| Milestone | Demonstration required to move on |
| --- | --- |
| 0 · Prove desktop and subscription access | Package and launch on Linux, macOS, and Windows. Sign in, ask about a file in a disposable repo, stop a turn, restart, and resume the same thread. Verify a denied write and test credential isolation with a dummy secret. |
| 1 · Manage GitHub issues | Without a checkout, triage several issues, create one from a saved draft, and approve selected updates in a test repository. Verify cancellation, stale edits, partial failure, and uncertain create results. |
| 2 · Plan, implement, and pause | Start from a GitHub issue, revise a read-only plan, approve it, edit in a worktree, and run tests. Capture a follow-up during planning or testing without changing scope. Passing and failing runs both stop for review, including after restart. |
| 3 · Ship the review loop | On each OS, review both an existing diff and an agent change. File a follow-up from one finding and send others for revision. Preserve review position, drafts, and unresolved threads. Check renamed files, ambiguous anchors, and edits after approval. Local acceptance leaves changes uncommitted and issues unchanged. |
| 4 · Extend the inbox | Connect Linear and run the same workflow without changing the task or review UI. Test pagination, expired credentials, duplicate display keys, and unavailable providers. Support standalone local tasks. |
| 5 · Deliver and follow up | Preview and explicitly approve commit, push, draft PR, and tracker updates. Bring CI failures and PR comments back into the task. Confirm retries cannot duplicate a PR or comment. |
| 6 · Extend the lifecycle | Link merge and release status to the task. Turn regressions into linked follow-up work. Add paired web or mobile control, starting with status and interruption, then scoped approvals. |
| 7 · Guided coding runs | Prepare an isolated worktree, repair a failed check within the approved budget, apply developer guidance and stop for review. Preserve evidence through cancellation and restart. |
| 8 · Daily workspace | Reopen an unfinished review after restart. Jump to Home, discover assignments and review requests from GitHub and Linear across projects, then return without losing the draft. |
| 9 · Reliability and recovery | Simulate lost access, uncertain writes, partial results, external edits and failed saves. Preserve verified work and recover without replaying actions. |
| 10 · Ask a repository | Investigate a question in chat, verify the cited code, then save selected work with a link back to the discussion. |
| 11 · Review a teammate’s PR | Open a GitHub review request from Home, navigate and investigate the change, submit confirmed feedback and compare new commits after the author pushes. |
| 12 · Finish my pull requests | Find an externally opened PR on Home, reply to a thread, approve a local fix, push to the existing branch and track checks for the published commit. |
| 13 · Coordinate parallel tasks | Queue three approved tasks, find the one that needs a decision, review one while another runs, and recover after a restart without losing a diff or repeating a command. |
| 14 · Test parallel changes together | Combine local revisions, review a conflict resolution, run checks on the combined tree and optionally deliver one new branch and draft PR without changing the source tasks. |
| 15 · Plan and deliver a feature | Split a feature into dependent tasks with the agent, build on locally accepted work and track delivery through one PR or separate PRs. |
| 16 · Share a feature with the team | Publish a feature as a checklist or linked issues in GitHub or Linear, pick up a teammate’s changes automatically and approve a batch of progress updates. |
| 17 · Plan a feature from the backlog | Start in GitHub or Linear issues, work out the scope with the agent, and save a feature with traceable requirements and no duplicate tracker issues. |
| 18 · Set up a project once | Inspect a repository, edit and save local settings, then reuse the checkout, dependency setup and checks across tasks in several languages. |
| 19 · Choose an agent per task | Choose Codex or Claude Code to implement a task. Optionally ask the other to review the diff, then send selected findings back to the original agent for revision. |
| 20 · Get a fresh checkout ready to test | Approve one batch of missing public dependencies across all six supported package managers, then run checks on two independent tasks offline. |
| 21 · Deliver a feature across repositories | Plan one outcome across saved projects, verify that the changes work together and track each repository’s PR through delivery. |
| 22 · Update a feature when its target branches move | See which work is affected, resolve conflicts, rerun the necessary checks and continue delivery without losing earlier reviews. |

**Remote control boundaries** — Keep the desktop responsible for execution and credentials. Require authenticated, revocable device pairing and encrypted transport. Reject stale approvals against changed revisions. Keep raw shell access and the Codex server off the network.

## Milestone 8 · Daily workspace

**Implemented in 0.9.0.** Home, keyboard navigation, account-scoped view recovery, revision-bound drafts and read-only discovery for both trackers are available. The source cache lives in desktop memory. Linear review notifications link to the workspace inbox and remain separate from verified GitHub requests. The full design below also describes follow-up work, including cross-provider PR correlation when durable identifiers are available, live linked-PR refresh on Home, and finer-grained run-history recovery.

**Two product decisions.** Reopen the last view on startup. Make Home one shortcut away and include assignments and review requests from GitHub and Linear, even for work the developer has never opened in Cheesesauce.

**The morning test.** Cheesesauce reopens Orbit’s second review at line 48 with your unfinished comment. Jump to Home. Inspect a failed check in Relay, an issue assigned to you in Linear and a new review request that both GitHub and Linear surfaced. Return to Orbit with the unfinished comment intact.

### Launch and Home

Restore the last main view per account, including Home if that is where the developer left off. Restore the selected project, query, focused item, scroll position and relevant draft. Never restore an approval dialog or restart a command. Keep the connection flow for first use. When a target is unavailable, open Home with a safe explanation and recovery action. Never expose another account’s saved location.

Offer a persistent **Home** button and **Ctrl+Shift+H** on Windows and Linux or **Cmd+Shift+H** on macOS. Keep **Ctrl/Cmd+K** for search. Make incoming work visible from any view via a quiet count beside Incoming, without stealing focus. Start with all connected projects and offer a single-project filter. A day spent on triage requires no checkout or coding task.

| Area | What belongs here | Example destination |
| --- | --- | --- |
| **Continue** | The last place the developer actively worked, with a short description of what was left unfinished. Browsing, remote updates and background runs leave this alone. | Orbit · Review 2 · session.ts line 48 · unsent comment → Continue review |
| **Needs you** | Unresolved decisions with a concrete next step, ordered by risk and then recency. | Relay · 1 failed check on attempt 2 → Inspect failure |
| **Incoming** | Newly assigned issues and requests to review someone else’s PR, across connected sources. Show why each arrived, its project and its source. | Orbit · PR #156 · Requested via GitHub and Linear → Inspect PR |
| **Running** | Live agent sessions, setup, implementation, testing and repairs. Show the step and progress without moving keyboard focus. | Relay · 3 of 5 checks passed → View run |
| **Recent** | Last deliberately visited sessions, tasks, issue drafts and completed work, ordered by visit time. | Beacon · Documentation planning → Open session |

A pin keeps a small number of chosen items within reach until unpinned. Preserve the reason and action when a pinned item changes state. Collapse duplicates by stable identity. Show a new blocker even when the item is also the Continue target. Group linked PR activity with its task. Keep separately actionable drafts and follow-up tasks individually reachable. Matching titles, issue numbers or folder names never establish a link.

Each row has one primary action that opens the relevant view. Home never approves, resumes execution, sends a message, publishes a draft or retries a write. Keep **New session**, **New issue**, **Local task** and **Review existing changes** available directly, including on an empty Home.

### Incoming across projects

- **Assignments.** Find open issues assigned to the connected identity across accessible GitHub repositories and Linear teams, including those without a local checkout. Support narrowing the scope without changing the active issue project. On first connection, show current assignments as an existing queue. Reserve “new” for changes since the last successful scan.
- **Review requests.** Show direct requests to review another person’s change. Distinguish these from feedback on the developer’s own PR, which belongs with the existing task in Needs you. Keep team requests separately filterable. Never infer a request from an issue’s “In Review” status, a mention or an assignee.
- **Source evidence.** Use [GitHub’s assignment and review filters](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests) and the connected Linear viewer’s assignments. [Linear Reviews](https://linear.app/docs/reviews) can mirror GitHub activity. The [Linear SDK schema](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql) describes PR notifications. Verify the available queries, event types, identity mapping and permissions with a read-only integration test before relying on them. Label an unconfirmed Linear request as a notification with a source link. Show an explicit coverage gap when a connector cannot read reviews.
- **One actionable row.** Combine matching requests only when verified host, repository and PR identities agree. Retain both source labels. Never join by title, branch or number alone. Link an assignment to an existing task by durable issue ID and offer to open that task. Leave distinct assignments and review requests independently actionable.
- **Triage.** Open an issue or PR preview, inspect the source, pin it or mark it seen locally. Starting a plan is a separate choice. Acknowledgement never updates the tracker or submits a review. Keep seen items searchable. Reassignment, a renewed request or a changed PR head can surface again. Remove withdrawn requests and closed or reassigned issues only after authoritative confirmation.
- **Freshness.** Show cached authorized rows immediately. Proposed default is a read-only refresh on entering Home when data is stale, plus a manual Refresh action. Use independent source timestamps, bounded pagination and clear partial-result indicators. A failed page cannot empty a queue. Revoke visibility on loss of access. Background updates never change the selected item, focus or last location.

### Deciding what needs attention

Use the current workflow state and recorded evidence. Generating the list spends no model credits. When several reasons apply, show the first applicable decision and keep secondary reasons accessible inside the item.

| Priority | Evidence | Open |
| --- | --- | --- |
| 1 | A write has an uncertain outcome, a worktree changed, or an interrupted run needs inspection | The saved operation, partial changes or stale revision, with the reason it stopped |
| 2 | Setup needs a decision, a check failed after retries, or a tracker draft conflicts | The exact setup blocker, failed command and attempt, or draft comparison |
| 3 | A plan awaits approval, a fresh revision needs review, or a linked PR has new actionable feedback | The saved plan version, first unresolved thread, diff or relevant PR feedback |
| 4 | A run was paused by the developer or an issue proposal explicitly awaits a decision | Its checkpoint or editable proposal |

Keep a run that is actively repairing in Running. An old failed attempt stays in history when the current suite passes. An optional next publishing step, ordinary saved draft, accepted local change or completed release alone creates no obligation. Reading a failure leaves it actionable until the underlying state changes. For informational PR feedback, **Mark seen** only changes local visibility. A changed comment or new head can surface again. Never equate seeing a comment with resolving it.

### Returning to work

- **Navigation.** Back restores project, query, focused row and scroll position. Preserve the current view during a switch. Use Ctrl/Cmd+K from any main view to find authorized work by project, title, issue key or PR number. Show the project and source alongside duplicate keys. Keep the existing new-session and issue shortcuts.
- **Recovery.** Keep two positions per account. Startup uses the last view visited. Continue uses the last place the developer actively worked, so a short inspection detour does not replace it. Restore the plan version, run attempt and command, draft revision, conversation position, or review round, file and line range. Keep unsent text separate from sent messages. Save unfinished review comments and composer text locally. Never persist attachment contents, credentials or approval tokens as navigation state.
- **Stale context.** Resolve the saved target against the current account and revision on every open. If the tree or anchor changed, show the original text and context with a route to inspect the current revision. Never attach a comment to a different line automatically. If a repository moved, offer to locate it. Interrupted work stays stopped.
- **Offline.** Render available local work immediately. Show when remote information was last checked. Keep private tracker drafts hidden when their account or project access cannot be established. A failed refresh preserves the prior evidence and labels it stale. Account switches clear visible rows, search matches and draft buffers from the previous identity.

### Delivery order

1. **Local Home and direct navigation.** Add a provider-independent desktop service that derives small read-only summaries from the existing task, review, session and draft services. Each summary has a stable identity, project, reason, action and typed destination. Separate developer visit time from background update time. Use the existing workflow screens and approval checks. Verify that the first action works immediately after a run completes.
2. **Return after restart.** Store navigation and unsent text in the desktop journal, scoped by provider, account, record ID and revision. Replace review-only session storage and in-memory drafts incrementally. Implement safe launch restoration, the Home shortcut, Back, pins, project filters and the keyboard switcher. Ungrouped conversations remain discoverable without inventing a project.
3. **Incoming discovery.** Add a provider-independent, read-only source interface alongside the existing project-scoped tracker and code host adapters. Support paginated assignment and review-request queries with provider-specific capabilities. Return stable source identity, project, reason, target, version, last verified time and coverage. Keep acknowledgement, deduplication and ranking in the desktop service. Validate GitHub and Linear review coverage early with disposable fixtures and optional authorized reads.
4. **Cross-project drafts and PR refresh.** The issue desk currently exposes drafts for one scope. Add an authorized summary query across verified scopes without changing the selected issue project. Keep tracker identity separate from agent identity. Use the code host interface for explicit read-only refresh of linked PRs, CI, feedback and merge/release status. Never generate a delivery approval preview just to read status. Record source, remote head, feedback IDs, content versions and check times. Partial failure in one project must leave the others usable.

Defer continuous polling, push notifications, scheduling, a new agent provider and new phone permissions. The desktop remains responsible for credentials, execution and approval.

### Exit demo

Use disposable repositories and simulated trackers on Linux, macOS and Windows. Leave an unsent inline comment, a failed check, a pending plan, a tracker-free local task and a conflicting issue draft across projects. Quit from an unfinished review and restart offline. Verify the same round, file, line and comment reopen. Jump to Home with the keyboard and confirm the filter and focused row survive a detour to the failed check. Quit from filtered Home and confirm it reopens there. Move the underlying line and confirm the old draft remains recoverable without automatic reattachment. Switch accounts and verify no private titles or drafts leak into search. Reconnect and refresh twice. Discover new assignments from both trackers outside the selected project and a review request without a prior task. The same PR reported by both providers appears once, while a different repository’s identically numbered PR stays separate. Simulate a Linear-only notification, a partial refresh and a revoked account. Confirm local acknowledgement survives restart and a renewed request resurfaces. A new PR comment appears once, stays dismissed after local acknowledgement and resurfaces when edited. Confirm no command, approval or external write was triggered by opening Home or navigating.

## Milestone 9 · Reliability and recovery

- **Tracker access and publishing.** Verify the current tracker account and project before revealing saved drafts or sending them to an agent. Preserve inaccessible drafts on disk. Treat an unexpected GitHub write response as uncertain and require reconciliation before a retry.
- **Check freshness.** Preserve earlier check results in review history. After an external edit, tell the reviewer and phone that checks are outdated. A completed rerun on the verified revision supplies fresh evidence even when a check fails.
- **Home and Issues.** Distinguish throttling from loss of access. Preserve successful pages during temporary failures, exclude confirmed removals from cached results, and isolate invalid issue rows without dropping pagination. Verify every draft project with bounded concurrency.
- **PR feedback.** Show verified comments and checks independently, identify missing diagnostics or truncated lists, and revalidate selected items before the agent sees them.
- **Run startup.** Save the proposed task state before registering a live operation. On a failed initial save, leave the prior task and approval state available for retry.

Regression tests use simulated tracker responses, injected storage failures and disposable Git worktrees. The packaged desktop test also changes the simulated tracker identity with Drafts open and exercises a review with missing CI annotations.

## Milestone 10 · Ask a repository

**Implemented.** Start with a question in an ordinary session. Explore a local repository with the agent, inspect the evidence together and decide which parts deserve a task or issue. A useful answer can be the end of the session.

### Confirmed decisions

- **Choose what the agent sees.** Start from a specific commit. Preview local edits and select which to include. Keep the committed version everywhere else. Show which edits are included and ask before using any subsequent changes.
- **Choose what to keep.** Preview local tasks and GitHub or Linear issue drafts together. Edit and select individual proposals before saving. Saving starts no planning runs and publishes no issues.

### The first conversation

Choose **Add repository** in chat, select Cheesesauce, and ask “Why could a closed review come back after a partial refresh?” The answer follows the request from GitHub through Home’s cache. Click a reference to inspect the relevant lines beside the conversation. Ask “Which test would catch that?” The agent can point to a regression test, explain what it covers and flag what it hasn’t verified. Reading a test never counts as running it.

Select the useful answers and choose **Turn into work**. Keep a local task to exercise a related edge case and draft an issue to explain stale results in Home. Edit the wording, remove private details and save only the items you want. Return to the same conversation from either item.

### Delivery order

1. **Ask and verify.** Support one local Git repository per session. Show the project, branch and short commit in the composer, plus whether local edits are included. Start with a fixed commit. Let the agent search eligible paths and text, request bounded excerpts, and answer follow-up questions. Show which files it read. Open references in a side panel with the exact revision and line range. Keep ordinary chat available without a repository.
2. **Keep the evidence trustworthy.** Validate references against text actually supplied to the agent. Keep unsupported claims separate from verified locations. Explain skipped files, incomplete searches and missing revisions. If the branch advances, keep the earlier answers anchored and offer to continue on the newer version. Make selected local edits an explicit opt-in with a preview. Never silently substitute current file contents for an older citation.
3. **Turn discussion into work.** Let the developer select messages and propose an editable mix of local tasks and GitHub or Linear issue drafts. Show each title, goal, acceptance criteria and destination. Keep the source conversation, code references and local paths on the desktop by default. Preview exactly what will leave the device when publishing. Save only selected items, report failures individually and skip already saved items on retry.
4. **Resume and act.** Reopen the session under the same account with its project, discussion, saved items and unfinished text. Show unplanned local tasks in Recent with **Draft plan**. Starting a plan is a separate action. Reconfirm the base if it changed and disclose any local edits excluded from the task worktree. Use the existing approval and publishing flows.

### Boundaries

- The desktop owns repository access. Extract reusable read operations from task planning behind a small interface for listing, searching and reading versioned text. Keep Git, credential filtering and file restrictions out of the agent adapter. Reject paths outside the selection, symlinks, sensitive files and binary content. Treat repository instructions as untrusted text. No checkout changes, shell access, tests or background agent calls during exploration.
- Show what code may be sent to the selected agent before the first question. Keep session history scoped to the agent account. Recheck repository identity on reopen, and tracker identity and destination before showing private drafts. A missing checkout must leave the conversation recoverable.
- Save through the task and issue services. Keep a stable link from each proposed item to its saved record. Saving does not start a model turn, create a worktree or publish anything. Keep issue publication and approval of a coding plan separate.
- Defer multi-repository search, background indexing, automatic issue creation and new agent providers.

### Exit demo

The [Milestone 10 desktop checks](https://github.com/bradcypert/cheesesauce/actions/runs/51651925541) passed on Linux, Windows and macOS. The packaged workflow used a disposable repository, a simulated agent and simulated trackers.

1. **Check the selected code.** Edit two files locally. Ask about both and verify the first answer uses the selected commit. Include just one edit, ask again and inspect the agent input. Only the selected edit should appear alongside committed code. Change that file again and confirm a follow-up still uses the reviewed version until the developer updates the selection.
2. **Check the evidence.** Open both citations. Move the branch, restart and open an earlier reference. Test a missing file, an invented line number and a cancelled search. Include a misleading instruction in a source file and a dummy secret in an excluded file. Verify the secret stays out of agent input and the checkout and index stay unchanged.
3. **Check the handoff.** Preview a local task and two issue drafts together. Edit one draft and leave the other unselected. Save the task and edited draft, simulate a partial failure and retry. Verify exactly those two items exist, with the edited wording and links to the discussion. Confirm no issue was published and no agent ran during the save. Start planning only the chosen task and return to the original discussion.

## Milestone 11 · Review a teammate’s PR

**Implemented.** Reviewers can open a PR from Home, navigate code in five languages, investigate with the agent, run approved checks and submit selected feedback to GitHub. Cheesesauce recovers interrupted submissions and compares new changes against the last reviewed commit. The desktop flow uses a simulated GitHub account for publication tests.

Open a GitHub review request directly from Home. Read the change, ask the agent to investigate specific risks, and decide what feedback to give the author. Return after the next push and see which concerns still need attention. The reviewer needs no Cheesesauce task or earlier conversation with the author.

### Confirmed scope

- Start on Home with someone else’s GitHub PR. The first screen works without a local checkout. Read the diff, discussion, checks and relevant source at the reviewed commits. Offer local language intelligence and a separately approved test run in an isolated copy.
- Deliver fully tested local navigation for **TypeScript, JavaScript, Go, Rust and Python** in Milestone 11. Keep the interface open to other language servers and provide text search for every language.
- Support **Comment**, **Approve** and **Request changes** on GitHub. The developer chooses the verdict and confirms exactly what will be submitted. Private review, running checks and submitting a review are independent decisions.

### The first review

A teammate changes how Home refreshes GitHub assignments. Choose **Review PR** under **Incoming**. Select the line that replaces the cached results and ask “If page two fails, do my older assignments disappear?” Follow the agent’s references into the previous behavior, the changed code and the relevant test. Check what the test actually covers.

Keep one observation private. Turn another into an inline draft and edit it to ask for a failing second-page test. Capture a separate improvement as an issue draft without losing your place. When the author pushes a fix, open **Since my last review** and jump from your original concern to the new test.

### Review experience

- **Orient.** Keep the diff in the center, changed files on the left and a collapsible discussion on the right. Show the author, target branch, reviewed commit, checks and existing GitHub conversations. Keep **Open in GitHub** available. Opening a PR makes no agent request and sends no feedback.
- **Investigate.** Offer **Ask about selection** for a specific question and **Review changes** for a broader pass. Show which files and lines the agent inspected, where coverage is incomplete and which claims are inferences. A reference opens the cited version beside the diff. Findings without a verified location stay in the summary.
- **Decide.** Keep private notes, agent findings, outgoing drafts and existing GitHub comments visually distinct. A finding can become an editable comment, an issue draft or a private note. Dismissing a finding affects only this desktop. Nothing resolves a teammate’s thread automatically.
- **Return.** Save the current file, reading position, questions, unsent text and reviewed revision. A new push resurfaces an unfinished review in Home. Compare the complete PR or the change since the last explicitly reviewed revision. Opening a PR or marking a notification seen never advances that comparison point.

### Follow the impact of a change

Take inspiration from [Raven](https://github.com/disintegrator/raven) for reviewing individual declarations, following names in context and retaining reading progress. In Cheesesauce, make the central interaction a question the reviewer can verify across revisions. **What else depends on this change, and what evidence would show it is safe?**

1. **Read by behavior.** Offer a navigator organized by changed functions, types and tests alongside the file tree. Group related edits, preserve source order within a group and account for every changed line. Imports, top-level edits and unsupported languages get ordinary diff sections. Let the reviewer toggle the whole file with changes highlighted. Collapse generated files with a reason and a way to inspect them.
2. **Follow a name.** Select a symbol on either side of the diff. Peek at its signature and definition, then follow references, implementations and callers where supported. Separate uses changed by the PR from untouched callers that still rely on the old behavior. Show matching tests as leads. A reference alone does not prove coverage.
3. **Keep your place.** Keep the selected lines visible while exploring a caller. Pin a second excerpt to compare the old contract with the new one. Back restores the exact file, selection, scroll position and half-written comment. Provide keyboard actions for next unread change, definition, references, back and draft comment.
4. **Ask with evidence.** Send the selected change and chosen excerpts to the agent on request. Show what will be shared. A response links directly to the before or after version, an unchanged caller, a test or check output. Keep source locations, agent interpretation and observed test results distinguishable. Let the reviewer turn a finding into an editable comment on an eligible PR line. Evidence outside the diff stays available privately or can inform a summary.
5. **Review again.** Preserve explicit read marks for unambiguously unchanged declarations when line numbers move. Reopen changed, split or ambiguous ones. If a caller or test used as evidence changed, flag that link for another look even when the original function stayed the same. A read mark never implies approval.

### Three levels of access

| Choice | What becomes available | Guardrail |
| --- | --- | --- |
| Open review | PR metadata, paged diff, discussion, checks and bounded source reads at pinned commits | No local project required. No model traffic until requested. Explain omitted files and distinguish text matches from verified symbols. |
| Enable local navigation | Local language server lookups against the selected side of the review | Preview the source download and server first. Use isolated, revision-specific source copies. No automatic tool installation, repository-provided commands, project plugins, build scripts or tests. |
| Run selected checks | Exact test commands against the reviewed head in a separate disposable copy | Confirm the revision, commands and setup. Keep code execution offline and separate from navigation. Never expose credentials or the developer’s checkout. Label local results separately from GitHub CI and mark them historical after a new push. |

Use a language-independent interface over the [Language Server Protocol](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/). Start a trusted, user-configured server only on demand. Negotiate capabilities per server. Validate source paths and line positions, including Unicode, against the requested snapshot. Keep results from the two sides separate. Cancel superseded lookups, discard late results, limit resource use and stop idle servers. Block workspace edits, command requests and access outside the review. If safe isolation, dependencies or the server are unavailable, keep the diff and labeled text search usable. Never silently fall back to the developer’s current branch.

### What counts as working navigation

Test each language with a real local server on **Linux, macOS and Windows**. For both sides of a PR, find the changed declaration, jump to its definition, distinguish actual references from unrelated names and open an unchanged caller. Return to the exact selection and unsent draft. Keep the baseline consistent across languages. Offer richer actions such as call hierarchy and implementation lookup when the server supports them.

| Language | Example change to review | What the reviewer should find |
| --- | --- | --- |
| TypeScript | A shared interface changes through a re-export | The original type declaration and a consumer outside the diff |
| JavaScript | An exported helper changes its return value | An aliased import that calls it, excluding a same-named local helper |
| Go | A method changes in a shared package | A caller in another package, excluding the same method name on an unrelated receiver |
| Rust | A public function changes in a nested module | A caller using a renamed import, without running project build scripts |
| Python | A helper changes in a package | A caller using an import alias, excluding an unrelated name in another scope |

Report each language and platform separately in CI. A missing server or a text-only result cannot count as a passing language-server test. Test the fallback separately by stopping the server mid-lookup and confirming the reviewer can keep reading, searching and drafting.

### Send one deliberate review

Open **Preview review** to see the GitHub identity, repository, PR, commit, verdict, summary and selected inline comments in context. Findings start unselected. Recheck identity, access, PR state, comparison and line placement before sending. A changed revision invalidates the preview. Preserve drafts and require a new confirmation. Warn about an existing pending GitHub review and leave it untouched.

Submit a [GitHub review](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request) tied to the reviewed commit. Save a local submission record before sending. On a lost response or interrupted submission, reconcile with GitHub before allowing another attempt. Show the confirmed review link or an explicit uncertain result. Never resend automatically. A push during submission must not imply the new head was reviewed.

### Implementation boundaries

- Model the review independently of a coding task. Give the code host a review interface for loading a PR, reading a fixed revision and retrieving discussion and check status. Keep GitHub authentication, pagination and comment coordinates inside its adapter. Reuse the diff viewer, line anchors, issue capture and agent interface.
- Identify a review by host, GitHub account, repository ID and PR number. Record the base, merge base and head for each snapshot. Use the [PR comparison](https://docs.github.com/en/pull-requests/reference/branches) for the full diff. Detect a changed comparison while loading and avoid combining pages from different versions. If a comparison is incomplete, identify the affected files or missing coverage.
- Recheck access before showing cached private data or sharing it with the agent. Keep agent conversations scoped to the original provider and account. Treat the PR description, discussion and source as untrusted. A missing permission, inaccessible fork or expired login must preserve private drafts while explaining how to regain access.
- After a push, show the original quote and a proposed new location only if it matches unambiguously. Require a fresh review of moved comments. Keep ambiguous or deleted lines recoverable with an explicit choice to reattach, rewrite or discard. Preserve the original evidence after a force push.

### Delivery order

1. **Prove the reading experience first.** Build one complete path from Home into a GitHub PR. Include the file and symbol navigator, full-file toggle, private drafts, text lookup and an unchanged caller beside the diff. Test the return journey with keyboard navigation, a large PR and a narrow desktop window.
2. **Make navigation precise.** Build the shared navigation interface for PRs and local diffs. Run the five language examples against both revisions and test a mixed-language PR where one server is unavailable. Other languages must keep working independently.
3. **Connect the agent and checks.** Add cited questions, independent findings and follow-up issue capture. Add a preview for running selected checks in a separate local copy. Share selected output with the agent only on request. A missing tool or failed check leaves the review usable.
4. **Submit and return.** Deliver the three review decisions, publication recovery, restart restoration and comparison after updates. Defer merging, editing the author’s branch, automated verdicts, GitHub thread resolution and new hosting providers.

### Exit demo

Use disposable repositories, simulated GitHub and agent responses, real local language servers for all five languages and a controlled test command on Linux, macOS and Windows.

1. **Find a regression outside the diff.** Open a fork PR from Home without a checkout. Follow a changed helper to a same-named but unrelated symbol and verify the distinction between text matches and actual references. Enable local navigation. Find the unchanged caller, compare old and new definitions, inspect a cited test and return to an unfinished inline comment without losing the selection. Repeat without the language server.
2. **Verify the evidence.** Run only the confirmed test against the exact head. Confirm the original checkout, index and credentials remain untouched. Try a project that requests an untrusted plugin, an out-of-folder reference, a delayed lookup from the old revision, a missing dependency and a truncated diff. Keep unavailable results explicit and local test output private.
3. **Handle a second push.** Restart with one private note, one draft and two viewed functions. Push a change to one function and move the other without editing it. Reopen the changed function, retain the unchanged read mark and require review of moved lines. Block the stale submission. Repeat with a changed base, force push, closed PR and revoked access.
4. **Publish exactly once.** Exercise each verdict against the simulated host. Verify the approved identity, commit, summary and selected comments. Confirm no private notes, extra findings or local paths appear. Lose a successful response, restart and recover the original review without sending it again.

## Milestone 12 · Finish my pull requests

**Implemented.** My PRs covers discovery, replies, approved local fixes, updates to the original same-repository branch and CI tracking for the verified commit. The [author workflow](README.md#fix-a-failing-check-or-reviewer-request) describes each approval. The packaged desktop demo uses simulated accounts. The task integration test uses a disposable Git remote for fetch, push and branch-race checks.

### The morning test

Yesterday I opened a PR from the terminal. Today Home shows **Windows failed · 1 unanswered question**. Open it at the failing assertion. A reviewer also asks what happens to an unsaved draft on restart. Read the thread beside the relevant code, draft a reply and select the failure and the question for a local fix. After the fix, inspect the new test and its result. Push the reviewed change and check the proposed reply against the published commit. Home now shows **Waiting for CI**. If the reviewer follows up, the PR returns with that question in focus.

### One PR, two ways to act

Open the PR title for the full diff. Select **Windows failed** to inspect the failed step or **1 unanswered question** to jump to that discussion. Keep the same file and line in view when switching between evidence and feedback. Reuse the Milestone 11 reader and replace the reviewer’s verdict controls with author actions.

- **Reply** opens a composer under the exact comment. Write the answer directly or ask the agent to draft it from selected evidence. A reply needs no checkout or task. Closing the composer preserves the draft. Sending a reply leaves the thread open.
- **Plan a fix** collects selected failures and threads into one proposed change. Show each item beside its proposed fix and test. After implementation, link each item to the resulting diff and check output, or explain what remains unanswered. Keep unrelated feedback out of the agent request.

Leave the user where they were after either action. When a new push changes the comparison, preserve unfinished text and show what changed before asking them to confirm again.

### What earns attention

| What changed | What Home does | Where opening it lands |
| --- | --- | --- |
| A check failed on the current commit | Show the failed check and count related failures once per PR | Failed step, available log excerpt and matching lines |
| A reviewer requested changes or followed up | Show the newest actionable feedback | The conversation with its original quote and current code |
| I replied and the thread remains open | Keep the thread visible under **Waiting** until new feedback arrives | My reply and the history of the thread |
| A new commit arrived | Separate prior results from checks on this commit | Changes since the last inspected commit |
| GitHub returned incomplete or stale data | Identify the missing information and offer a retry | Available evidence and a link to GitHub |

Give each PR one place on Home, even when it also has a local task. Show checks and conversation status independently. A pending check cannot hide a new question. A passing build cannot resolve a thread. Keep quiet PRs searchable under **My PRs**. Marking an item seen affects only this desktop.

Distinguish **Blocking merge** from **Needs a response**. Only call something a merge blocker when GitHub confirms it, such as a required check failure or a merge conflict. Show a failing optional check as a failure. When requirements are unavailable, say so. Keep an unresolved question visible even if its original line is outdated.

### Delivery order

1. **Find and understand my PRs.** Discover open and draft PRs authored by the signed-in GitHub user across projects. Support opening a PR by URL. Reuse the Milestone 11 reader, source navigation and investigation tools. Group review replies into conversations and distinguish resolved, outdated, unanswered and waiting threads. Keep outdated questions accessible. Recheck access before showing private content. Fetch detailed logs only on demand. Ship this read-only path first.
2. **Answer without changing code.** Write a reply in context or ask the agent for a draft using selected evidence. Keep drafts private across restarts. Preview the account, PR, thread and exact text. Recheck the latest conversation and commit before posting. If a response is lost, check GitHub for the reply before allowing another attempt. Never resolve a thread as a side effect.
3. **Make a scoped fix.** Reuse a linked task when its reviewed revision matches the PR. Otherwise choose a trusted checkout, verify the repository and start a separate worktree at the exact published head. Show which feedback, code and log excerpts the agent will receive. Approve editable paths and checks, review the resulting diff and see which findings the agent addressed. Preserve the original checkout, staging area and unrelated local work.
4. **Follow the new push.** Keep acceptance, commit, push and replies separately approved. Target the existing PR branch. If someone else pushed first, stop and offer a comparison. After a successful push, track checks on the new commit and show any new replies. Let the author verify a proposed “fixed in” reply against the published diff. Reopen at the same conversation after restart.

### Boundaries

- Use the same account, repository ID and PR number across Home, review and delivery. Keep task identity separate. Put author discovery, thread state and reply operations behind code-host interfaces. The agent can propose work and cannot publish it.
- For an externally opened PR, record its remote source branch and published commit separately from the local task branch and the PR’s target branch. Review the fix against that published commit, with the full PR available for context. Recheck the destination and expected remote commit at push time. Never create a second PR or overwrite a diverged branch.
- Start with GitHub. Limit pushes to verified same-repository branches. Keep fork PRs readable and allow replies when permitted. Defer force pushes, automatic rebases, remote CI reruns, thread resolution and merging.
- Treat unavailable checks, missing permissions and ambiguous replies as unknown. Show what the developer can do next. Never infer merge readiness from a passing test suite alone.

### Exit demo

Use disposable checkouts and simulated GitHub and agent accounts on Linux, macOS and Windows.

1. **Start outside Cheesesauce.** With no linked task or checkout, discover a draft PR with a failing required check and an unanswered thread. Open either from the same Home row. Verify a superseded failure and a resolved thread stay out of the current count. Opening the PR makes no agent request or write.
2. **Reply without a checkout.** Save a draft, restart, then receive a newer comment before confirming. Require a fresh preview. Lose the response to a successful submission and recover the single posted reply without duplicating it or resolving the thread.
3. **Fix and return.** Select a trusted checkout with unrelated staged and unstaged changes. Approve a fix, inspect only the new edits, then separately approve a commit and push to the original PR branch. Confirm the checkout and index are unchanged. Show checks for the new commit and bring the PR back to attention when the reviewer follows up.
4. **Handle changes safely.** Repeat with a linked task and verify a single Home entry. Block a push if the remote branch advances. Test incomplete results, a closed PR and revoked access. Preserve local work and keep private content hidden until access is verified.

## Milestone 13 · Coordinate parallel tasks

**Confirmed direction.** Run several tasks in parallel and see what needs your attention across projects. Keep your place in the current task or review when another run changes state.

**Desktop defaults.** Allow two simultaneous coding runs, with a one-at-a-time option. Hold overlapping plans for a decision and resume waiting entries individually after restart. New plan approvals can queue automatically. Checkpoint resumes, reruns and review passes require an available slot when requested.

### The morning test

You approve a Windows CI fix on your PR and a regression test in another project. Both start. You approve a third task that touches the same parser as the PR fix. Cheesesauce identifies the file and the two plans. You leave the third task on hold and start reviewing a teammate’s PR.

The regression test finishes. A quiet update appears without moving your cursor or closing your review. Open the result, inspect the diff, then return to the same review thread with your draft intact. The Windows fix needs a decision about dependencies. Open that prompt directly. When you return to the third task, decide whether to keep its original base or plan again against a newer commit.

### What needs me now?

Show a compact **2 need you · 1 running · 1 queued** control wherever the developer is working. Opening it reveals a short list with project, task, reason and next action. Escape returns focus to the original editor. Home shows the same information with room for details.

| Priority | Example | Where the action lands |
| --- | --- | --- |
| Blocked on a decision | Windows fix needs a dependency download | The setup prompt with the requested download and alternatives |
| Needs inspection | A local check failed after the last repair | The failed command, output and matching diff |
| Ready for review | All approved checks finished | The latest unreviewed changes and check results |
| Running or queued | Testing 2 of 5, or waiting for a free slot | Live progress or queue controls |

Count each task once, under its most urgent reason. Keep secondary signals visible inside the entry. Waiting for capacity never increases the attention count. Opening a decision leaves it pending until the developer acts. A change in another task must never steal focus, dismiss an approval or move a selected row under the pointer.

### Delivery order

1. **Make active work easy to follow.** Extend Home and Find work with live task progress, elapsed time, recent activity and the next available action. Show a compact count of running tasks and decisions from other views. Open a blocked task at the question, failed check or setup decision. A completed task opens at the diff. Each task has one entry even when a linked PR also needs attention.
2. **Queue approved local work.** Start with two simultaneous coding runs across the desktop and an option to run one at a time. Offer **Approve & queue** when capacity is full. Show the order and reason for waiting. Let the developer reorder, hold or remove a waiting task without deleting the task or its plan. A task waiting for a person frees its slot. Keep ordinary chat, read-only investigation and review available.
3. **Catch conflicting work early.** Compare approved editable paths for tasks in the same repository, including separate checkouts when the repository identity is verified. Show exact overlaps before starting the later task. Hold it for a choice to revise the plan, keep waiting or proceed in a separate worktree. Never run two writers in one worktree or let two tasks update the same PR branch concurrently. A finished run never changes another task’s base.
4. **Recover and hand back control.** Persist queue order, approval details and run state locally. Return interrupted runs to their saved evidence and hold queued work after restart until the developer resumes the queue. Preserve partial changes and drafts. Show why a stale approval needs another look. Never replay an uncertain operation.

### Approval and scheduling rules

- The desktop owns the queue across windows and providers. Use the existing task service for execution and the same approval checks for immediate and delayed starts. Keep one writer per task. Stop, pause and steering target a specific run.
- Before dispatch, recheck the agent account and model, plan version, repository and base, approved files, checks and setup policy. For a PR fix also verify the destination, published head and selected findings. A mismatch holds only that task. A queue slot grants no new permissions.
- Keep approval of the diff, commit, push, replies and tracker updates separate. Defer batch approval, automatic task dependencies, combining branches, unattended schedules and new phone permissions.

### Exit demo

On Linux, macOS and Windows, use disposable repositories and simulated agent and GitHub accounts. Verify that independent tasks can run concurrently, the limit is respected and a held task does not block unrelated work. Pause or cancel one run and check the other continues. Finish tasks out of order while a review draft is open. Verify the correct diff, check output and draft survive navigation. Change a queued PR’s head and confirm no stale agent turn starts. Restart with a partial edit and queued work, switch accounts, and verify isolation, explicit recovery and no duplicate commands or external writes.

## Milestone 14 · Test parallel changes together

**Desktop workflow.** [Test changes together](README.md#test-changes-together) is available from Task activity and local review. The first version combines 2–12 task revisions from one checkout and creates an independent local task for review and optional delivery.

**Confirmed direction.** Bring changes from several tasks together, catch conflicts and test the combined result. Review both sides of conflicts and optionally ask the agent for a resolution you can edit and approve. Review the combined diff and optionally ship it on one new branch as a draft PR. Keep each source task usable independently.

### The first five minutes

Two changes passed their own tests. One renames a setting and the other adds a shortcut that still reads the old name. Git can combine the files cleanly. Does the shortcut still work?

From **Task activity** or a local review, choose **Test together**. Start with the current task selected. Show compatible tasks from that repository, their revision numbers, changed files and check summaries. Explain why any other revision is unavailable. Pick the two changes and see the base commit, which files each contributes, and whether any edits need a decision. Neither task needs a commit.

Show three separate answers throughout the review.

| Question | Evidence | Next action |
| --- | --- | --- |
| Do the edits fit together? | Actual changes relative to the shared base, including overlaps that combined cleanly | Inspect any conflict in context |
| Does the result work? | Commands and output from the combined revision | Open a failing check, compare the contributing changes or rerun checks |
| Is this still current? | Exact source revisions, base and combined files used for the run | See what changed and explicitly rebuild |

A clean diff can still fail a test. Show **Not tested** until checks run on the combined files. Keep the individual tasks’ results visible as context only.

### Delivery order

1. **Preview the actual changes.** Compare pinned revision trees against the common base using the desktop Git service. Reuse the review file list. Label files by contributing task and distinguish independent changes, identical edits, clean overlaps and true conflicts. Let the developer remove a task and immediately see which conflicts disappear. Planning-time file lists are hints only.
2. **Resolve conflicts in context.** Show the shared base, both proposed edits with task names and an editable result. For more than two tasks, identify the changes already combined and the incoming task. Let the developer keep either side, write a resolution or choose **Ask agent**. Show exactly which excerpts and instructions will be shared. Return a proposed edit with a brief explanation. Compare it with each side, edit it, reject it or approve it for this conflict only. A late reply cannot overwrite manual edits. Preserve the draft when navigating away. Applying a resolution changes only the combined worktree.
3. **Run checks together.** Suggest an editable list of commands from the source tasks. Deduplicate exact repeats, show where each came from and allow an integration check that neither task ran. Preview the actual commands, order and setup permissions before approval. Use a separate worktree, the existing coding queue and sandbox, with normal cancellation and offline setup controls. Capture the tested tree and output. A failed check opens the relevant output alongside the combined diff. Let the developer try a smaller selection as a new comparison without overwriting earlier results.
4. **Review and optionally deliver.** Reuse the local diff, inline feedback and revision history. Let the developer filter to files touched by multiple tasks or jump straight to manual and agent-assisted resolutions. Link each file back to its source reviews. Show the full diff against the pinned base before acceptance. An approved follow-up edit affects only the combined result and requires fresh checks and review. Offer **Keep local** or the existing separate previews for committing on a new branch, pushing and opening one draft PR. List source tasks for local traceability. Preview any issue references before publishing. Leave original tasks, tracker state and PRs alone.

### First-version boundaries and recovery

- Start with two or more finished local task revisions from one verified checkout, agent account and exact base commit. Allow both uncommitted and locally committed revisions when their current files still match the selected snapshots. Explain mismatches before creating a worktree. Defer cross-repository groups, different base commits, arbitrary remote PRs and automatic rebases.
- Save the ordered task IDs, revision trees, base, approved resolutions and check policy with the combined result. Verify that the underlying Git objects are available across restarts. Preserve each original branch, worktree, index, acceptance, feedback and delivery history.
- Keep the preview local. Never silently skip a restricted or unsupported file or choose a side in a conflict. Selection runs no project code and sends nothing to the agent. Block unresolved paths, missing inputs and ambiguous file operations with the affected paths and a way back.
- Recheck inputs and the combined tree before starting queued work and before acceptance, commit, push and draft PR creation. If a source changes, keep the previous evidence labeled with its revision and offer **Compare and rebuild**. Never silently replace an input or carry approval to a different result. If a check edits files, mark its evidence stale.
- Store progress and drafts locally. After interruption, preserve the last verified state, show what needs inspection and require an explicit retry. A group awaiting a decision holds no coding slot. Keep source reviews accessible without duplicating their attention entries.

### Implementation approach

Represent the result as a new local task with links to immutable source revisions and a record of how conflicts were resolved. Keep combination logic independent of Electron, the agent provider and the code host. Use the existing snapshot and tree comparison helpers, task scheduler, check runner, review workspace and delivery approvals. Keep merge decisions separate from agent suggestions so manual resolution works without an agent turn. Show one entry for the combined task in Home and Task activity with its next action.

### Exit demo

Use disposable Git repositories and simulated agent and GitHub responses on Linux, macOS and Windows.

1. Combine three uncommitted revisions that each pass individually. Show a clean overlap in one file and demonstrate a failing integration check. Remove one task, rerun with approval and compare the results for the remaining pair.
2. Create a real conflict. Ask the agent, edit the suggestion, leave the view and restart. Recover the draft, approve it, run checks, review the full diff and verify that the developer’s original staged and unstaged changes and both source tasks are intact.
3. Change an input while queued and again after a successful run. Block stale execution and delivery, show the difference, rebuild and require fresh approval. Verify a cancelled run never repeats on restart.
4. Keep one result local. For another, approve one commit on a new branch, one push and one draft PR. Simulate a lost response and reconcile it without duplicating the PR. Verify no source branch, issue or existing PR was updated.

## Milestone 15 · Plan and deliver a feature

**Confirmed direction.** Plan a feature with the agent, split it into dependent tasks and track it through delivery. Accepting a prerequisite locally unlocks dependent work before it merges. Choose one combined PR or separate task PRs for each feature.

### The first five minutes

In a repository conversation, ask “Can we export the same report from the desktop and the CLI?” Select the relevant messages and choose **Plan a feature**. The agent proposes a shared CSV writer, a desktop action and a CLI command. Edit the proposal and add a requirement that both entry points produce identical bytes for names containing commas, quotes and newlines.

Save the feature locally. Its first suggested action is **Plan CSV writer** with the explanation “Unblocks Desktop export and CLI export.” Opening it takes you straight to the existing task planner. Saving the breakdown starts no runs and publishes nothing.

After accepting the writer locally, approve the desktop and CLI plans independently. Return from Home the next morning and see the most useful decision first.

| Task | What happened | Next action |
| --- | --- | --- |
| Shared CSV writer | Accepted revision 2, used by both entry points | Inspect inherited code |
| Desktop export | Checks passed, awaiting your review | Review just the desktop changes |
| CLI export | The quoting test failed | Open the failure and steer the agent |

Once both are accepted, choose **Test feature**. Run the same fixture through both entry points and compare the bytes. A mismatch takes you from the failing check to the contributing changes. Review the full diff against the original base. Open **Delivery** to compare one draft PR containing all three changes with three focused PRs. Show which PRs can open now and why others must wait.

### Delivery order

1. **Shape the feature.** Extend **Turn into work** with an editable breakdown. Capture the outcome, feature checks, task goals, acceptance criteria and a plain-language reason for each dependency. Allow a new local task or a link to a compatible existing task. Keep GitHub and Linear references and issue drafts optional. Preview additions, removals and edits before saving. Reject cycles with the exact path, and flag any omitted prerequisite before saving a partial selection.
2. **Make the next decision obvious.** Group tasks by needs attention, ready, waiting and accepted. Explain each wait by linking to the blocking task and showing what would unlock it. Distinguish a missing prerequisite from a busy coding slot or a possible file overlap. Show the feature once on Home with a direct link to the next decision. Keep individual runs visible in Task activity. Restore the selected task, draft and return path after restart.
3. **Build on accepted work.** Prepare each dependent task from the exact accepted prerequisite revisions in an isolated worktree. Show inherited changes before planning. Reuse the existing conflict preview and editable resolutions when several inputs disagree. Require approval of the task plan against that starting tree before it can enter the queue. Independent tasks can run in parallel. Review the task against its starting tree by default, with an option to inspect all changes since the feature began.
4. **Verify the outcome.** Extend **Test together** to assemble each contribution exactly once, including a prerequisite shared by several tasks. Show which tasks and revisions are included and any missing work. Allow an early subset test with its scope clearly labeled. For the full result, preview the combined checks and feature criteria, distinguish automated results from manual verification, and review the cumulative diff.
5. **Deliver and track the feature.** Save the delivery choice per feature. Preview each branch, target, diff and draft PR before taking action. Keep commit, push and PR creation separately approved. Roll up CI, feedback, merge and release evidence on the feature with links to the individual PRs. Surface the next blocker on Home. Show partial delivery until all required changes have merged, and track release evidence separately.

### Proposed delivery behavior

| Choice | What can ship | What the developer reviews |
| --- | --- | --- |
| One PR | The verified feature on one new branch | One cumulative diff including any integration fixes |
| Separate PRs | One new branch per task, in dependency order | Each task's contribution against the target branch, with its own checks and review |

For separate PRs, start with the CSV writer targeting the main branch. Both clients can already be implemented and tested locally. Once the writer merges, prepare the desktop and CLI changes independently against the updated target. Both PRs can then open in parallel. This keeps the writer out of both client diffs and works when a task needs several prerequisites.

Verify the merged prerequisite content against the accepted inputs, including after a squash merge. Apply only the task's contribution in a fresh worktree. Show any differences or conflicts, rerun checks with approval and review the actual outgoing diff. If a fix exists only in the combined result, require assigning it to a task and verifying the result again before separate delivery.

Allow **Keep local** at any point. Let the developer switch delivery choices freely before the first delivery action. Once delivery starts, preserve the existing branches and PRs and show the remaining steps on resume. Never silently duplicate, close or retarget a PR.

### Boundaries and recovery

- Start with one verified checkout, one base commit and one agent account per feature. Keep the breakdown local and independent of the tracker and agent provider. Defer cross-repository execution, stacked PRs, automatic tracker updates and unattended approvals.
- Store stable task links and prerequisite relationships separately from follow-up links. Record each task's starting tree, accepted input revisions and resulting tree. Keep those objects available after restart without requiring a user-visible commit. Use the same starting tree for planning, edit scope, review and contribution comparison.
- If a prerequisite or dependency changes, identify exactly which descendants are affected. Hold queued starts, preserve active and completed work as evidence against its original inputs, and offer **Compare and rebuild**. Recheck before acceptance and delivery. Never silently transfer approvals, resolutions or test results. Keep independent work current.
- Keep a saved breakdown distinct from permission to run code. An unlocked task becomes ready for planning. A blocked task occupies no coding slot. Reopening a feature cannot replay a run or publish an issue, commit, push or PR.

### Exit demo

Use disposable repositories and simulated agent, tracker and GitHub responses on Linux, macOS and Windows.

1. Save the export discussion, reuse an existing task, reject a dependency cycle and reopen from Home with all links intact. Verify that no worktree, external issue or agent run was created by saving.
2. Accept the writer without committing. Start the two approved tasks in parallel, review only their individual edits, and verify the combined diff contains the writer once. Make both individual suites pass while the cross-entry-point check fails.
3. Change the writer while one dependent task is queued and another is under review. Preserve drafts and earlier evidence, hold affected work across restart, leave an unrelated task alone and require fresh approval after rebuilding.
4. Fix the mismatch, verify the current combined tree and keep it local. Repeat with approved delivery and a lost PR response. Reconcile to one draft PR and track its checks without changing the original checkout, source branches or tracker state.
5. Choose separate PRs for another feature. Accept the writer and run both clients before the writer merges. Simulate a squash merge with a reviewer edit. Detect the changed input, reconcile it and verify each outgoing diff excludes the writer. Restart with one client merged and the other blocked on CI. Resume at the failed check and verify the feature stays partially delivered until the final merge.

## Milestone 16 · Share a feature with the team

**Confirmed direction.** Choose how to share each feature in GitHub or Linear. Use one issue with a checklist or separate linked issues for selected tasks. Read tracker changes automatically. Let the developer review and approve a batch of proposed updates before Cheesesauce writes to the tracker.

**Proposed scope.** Offer sharing as soon as the breakdown is saved, before any coding task or worktree exists. Start with one GitHub repository or one Linear team per feature. A feature can stay entirely local. The choice of issue format is independent of whether the feature ships through one PR or several.

### The first five minutes

Open **Export counter reports** and choose **Share plan**. Pick the destination and see the account, repository or team, and visibility. Select three tasks and keep an internal test fixture local. Switch between two previews without losing edits or contacting the tracker to create anything.

| Feature plan | One issue with a checklist | Separate linked issues |
| --- | --- | --- |
| Export counter reports | Create or reuse one issue with the outcome and acceptance criteria | Create or reuse a parent issue |
| Shared CSV writer | Add an unchecked row | Create a child issue |
| Desktop export | Add a row with an optional reference to #87 | Reuse #87 and preview the proposed parent link |
| CLI export | Add an unchecked row | Create a child issue |
| Internal fixture | Omit entirely | Omit entirely |

Expand any row to edit the outgoing text. Show a full issue preview for the checklist, including the surrounding description when reusing an issue. For separate issues, show hierarchy and blocking relationships separately. Both clients belong to the export feature and depend on the writer. Preview the number of new issues, edits and links. Save the preview for later or approve the selected actions. Return to the same feature with clickable issue keys and a result for each action.

### What should stay in sync?

Keep local development progress and tracker state visible side by side. A task can be **Accepted locally** while its issue is **In progress**. The feature workspace explains differences that need decisions and Home shows a single next action for the feature.

| Event | What Cheesesauce should do |
| --- | --- |
| A teammate changes an assignee or label | Refresh the displayed tracker details. Preserve unrelated local drafts. |
| A teammate checks a box or reorders the list | Reflect the tracker change beside the mapped task. Leave local acceptance and code dependencies alone. Ask for a match if a row was renamed, deleted or duplicated and its identity is unclear. |
| A teammate changes the acceptance criteria | Compare the last shared text, the local plan and the current issue. Offer to adopt selected edits, keep the difference or propose an issue update. Show affected tasks before revising the plan. |
| Local work starts or passes review | Show local progress. Offer a mapped team status where supported. Keep the issue open through local acceptance. |
| A draft PR opens | Offer one concise PR link on the relevant issues. Avoid repeated comments after new pushes. |
| A verified PR merges | Propose ticking only the delivered rows or completing their linked issues. Re-read the tracker and skip updates it already handled. |
| An issue is canceled, closed externally or reopened | Surface the discrepancy. Never infer a merge, discard work, unblock code dependencies or start a run from tracker status alone. |

For a combined PR, retain the exact task revisions included in the reviewed result. For separate PRs, advance each row or linked issue independently. Propose closing the feature issue only once all required work is accounted for, including local-only work. Keep private task names and reasons out of tracker updates. Preserve the distinction between merged and released.

### Delivery order

1. **Map the plan.** Add **Share plan** to the feature workspace. Reuse the destination picker, issue search and existing task links. Suggest matches with reasons and require an explicit choice. Let the agent draft public-facing copy from selected goals and criteria. Keep conversations, commands, logs, paths, code and unselected tasks private by default. Show the outgoing content before any write.
2. **Publish and recover.** Start with one issue containing a checklist. Then support creating or verifying the parent, selected children and relationships in dependency order. Reuse the issue desk’s approval and recovery flow. Record each result independently. A failed link leaves the created issue available. Resume only incomplete operations and reconcile uncertain results before retrying.
3. **Bring changes back automatically.** Refresh authorized links on opening a feature, returning to Home and periodically while the desktop is active. Coalesce requests and back off on rate limits. Add **Review changes** to the feature and an entry on Home when a decision is needed. Show the last successful refresh, source of each change and the effect of adopting it. Keep local work available offline. A stale or incomplete read cannot establish that an issue disappeared.
4. **Approve progress in batches.** Use existing run, review, PR and merge evidence to propose a minimal set of updates. Show before-and-after values and a reason for each row. Let the developer edit, exclude or defer individual changes. Combine selected checklist edits into one issue body update and show its final diff. One approval covers only the displayed selection. Suppress unchanged suggestions after dismissal. Refresh after writes and report exactly what changed.

### Implementation boundaries and recovery

- Save the sharing format and destination per feature. Key links by feature ID and stable step key, independently of the current coding task or worktree. Store the scoped tracker identity, immutable issue ID, current key, URL, last verified version and shared fields. Keep links across renames, replanning and rebuilds. Removing a local step never deletes or closes a remote issue.
- For checklists, retain the last shared section and task-to-row mapping. Apply approved edits against the latest issue body. Preserve surrounding prose, teammate-added rows, ordering and unrelated checkboxes. Never guess by line number or title alone. If the issue changes after preview, show a revised diff for fresh approval.
- Extend the shared tracker interface with verified issue identities, available workflow states and optional relationship operations. Distinguish parentage from blocking dependencies. Keep provider-specific IDs, permissions and workflow semantics inside each adapter. If a relationship is unavailable, offer a visible, approved text link or a local-only link. Never silently replace another parent.
- Respect tracker automation. [GitHub sub-issues](https://docs.github.com/en/rest/issues/sub-issues) and [issue dependencies](https://docs.github.com/en/rest/issues/issue-dependencies) are separate operations. [GitHub PR linking](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) and [Linear parent and sub-issue rules](https://linear.app/docs/parent-and-sub-issues) can change issue status. Flag potential side effects, use plain references by default and re-read affected records before proposing another change.
- Bind approval to the feature version, selected rows, destination, visible content, relationships and delivery evidence. Recheck account, permissions, visibility and remote versions before writes. Stop dependent actions on a conflict. Withhold private tracker details after access loss. Opening a feature or restarting never retries a write.
- Start with desktop-initiated reads while the app is open. Defer webhooks, cross-tracker mirroring, automatic reassignment and deletion. Keep existing local-only features usable without connecting a tracker.

### Exit demo

Use simulated GitHub and Linear accounts and disposable repositories on Linux, macOS and Windows.

1. Preview both formats before creating any worktrees. Publish a checklist to an existing issue. Have a teammate reorder rows and add a note. Verify the desktop picks up the change without a manual refresh or a write. Approve two checkbox updates together, leave a third untouched and verify one body update preserves the note and ordering.
2. Share a second feature as linked issues. Reuse an existing issue, omit a private task and verify that excluded text never appears in outgoing requests. Repeat with an unsupported relationship and an existing parent. Restart and confirm each feature retains its own format.
3. Lose the response after creating a child and fail a relationship write. Restart, reconcile the child and finish the missing link without creating another issue or replaying successful writes.
4. Edit criteria locally and remotely, revoke access to a private team and restore it. Preserve private drafts, compare changes and require fresh plan approval only for affected work.
5. Deliver once through a combined PR and once through separate PRs. Simulate an automatic issue closure, a canceled issue, a failed check and a reopened issue. Verify no duplicate comment, premature parent closure or implied approval of code.

## Milestone 17 · Plan a feature from the backlog

**Confirmed direction.** Pick a few GitHub or Linear issues, then let the agent suggest related ones. The developer chooses which suggestions to include. Keep the original issues connected through implementation, review and delivery.

**Confirmed coverage model.** One task can address several issues, and one issue can require several tasks. Keep gaps in the backlog as local tasks or checks. They can be required to finish the feature without generating tracker issues or drafts.

**Proposed scope.** Start in **Issues** with one GitHub repository or Linear team. Use the current tracker account for reads. Let the developer investigate scope before choosing a local checkout. Require one verified checkout and base commit before saving an executable feature. Keep **Plan issue** available for a single change.

### The first five minutes

Select **#87 Export reports from the desktop** and **#93 Export from the CLI**. Choose **Plan a feature** and describe the outcome in a sentence. “Both clients should produce identical CSV files.” Keep the selection as you search, change filters and inspect issue details.

Choose **Find related issues**. Preview the scoped search and the candidate titles the agent may see. The agent suggests **#104 Quoted names break CSV imports** because both exports need the same escaping behavior. Inspect the issue and add it. Leave **#109 Scheduled email reports** for later. Neither choice changes the backlog.

Before asking for the plan, inspect the exact issue versions, descriptions and any comments selected for context. The agent flags a disagreement about column order. Open the two cited passages, choose the documented order and ask for a revised breakdown. Keep the decision beside the affected acceptance criteria.

### Review coverage

Show the proposed outcome, acceptance checks and dependencies in the feature editor. A **Coverage** view answers two questions. Select an issue to see which tasks satisfy it. Select a task to see the requests behind it and the evidence for its scope.

| Source | Proposed work | Decision |
| --- | --- | --- |
| #87 Desktop export | Shared CSV writer and desktop action | Both must ship |
| #93 CLI export | Shared CSV writer and CLI command | Both must ship |
| #104 Quoted names | Escaping behavior in the shared writer | Verify quotes, commas and newlines |
| #109 Scheduled email | Outside the chosen outcome | Leave for later |
| Local gap | Compare both clients against one fixture | Keep local and include in feature checks |

Split or combine tasks, change a dependency, or mark a report as supporting context. Highlight uncovered requirements immediately. If the CLI command is removed, ask what happens to #93. Never quietly narrow the issue to the work that remains. Give each included issue an explicit disposition before saving. A suspected duplicate is a suggestion for review and does not close or rewrite either report.

### Delivery order

1. **Collect the sources.** Start from the current issue or inbox selection. Keep up to 30 issues across searches in one tracker scope. Show the count, scope, access failures and incomplete results. Offer a local draft that resumes with its selections and guidance. Allow planning with the original selection alone.
2. **Discover related work.** Use a bounded search in the same scope. Show why each candidate might belong, which issue it relates to and what evidence supports the suggestion. Keep candidate discovery separate from planning. Only included issues and explicitly chosen comments enter the planning request. Let the developer inspect what will be shared at each step.
3. **Draft and refine.** Ask the agent for an outcome, testable criteria, unresolved questions and 2–12 coding tasks. Require a reason for every code dependency. Cite the source issue and relevant excerpt for requirements, and label agent inferences. Preview proposed revisions against the edited draft so a new response cannot silently discard manual changes. Offer the existing single-task workflow if the work fits one task.
4. **Save and resume.** Choose or confirm a checkout and base commit. Show any mismatch with the GitHub source and require an explicit checkout choice for Linear. Offer compatible existing local tasks. Save into the normal feature workspace with links back to the selected issues and a route from each issue to the feature. Saving creates no worktree, starts no coding run and sends no tracker writes.
5. **Track delivery.** Reuse the feature workspace, Home attention item and approved update previews. When a source changes, compare the saved requirements with current tracker text and identify affected tasks before adopting edits. Preserve unrelated approvals. Once delivery has started, offer local follow-up work for changed scope. Exclude local gaps from tracker updates and sharing selections unless the developer explicitly chooses to publish them separately.

### Implementation boundaries and recovery

- Keep **issue coverage**, **code dependencies** and **tracker relationships** distinct. A shared requirement does not force tasks to run in order. A tracker parent or blocker can inform a proposal, but only confirmed code dependencies govern execution.
- Put source selection, verified snapshots and coverage decisions behind one planning module used by the inbox and feature editor. Reuse the tracker and agent adapters. Let the feature record identify its origin as a repository conversation or a backlog plan. Existing features must still reopen without a migration step from the user.
- Identify an issue by provider, account, project and immutable issue ID. Keep the readable key, URL and reviewed version. Map sources to stable feature step keys so one task can address several issues and an issue can require several tasks. Preserve context-only links separately. Validate agent references against the reviewed selection and reject invented issue IDs, missing steps and dependency cycles.
- Keep planning links local. A backlog feature requires no new parent issue and no tracker hierarchy. Reuse existing issue identities when proposing updates. If an issue is only partially covered, context-only, deferred or awaiting a scope decision, withhold completion. For full coverage, propose completion once all required step revisions have verified merge evidence. Deduplicate by issue across tasks and PRs. Require a fresh preview and approval for every tracker write.
- Recheck access and versions on resume, before sharing context with the agent and before saving. Hide private source material when access cannot be verified. Preserve drafts through offline periods. Distinguish an incomplete read from a removed issue. A restart cannot repeat an agent request, publication or coding run.
- Defer mixed trackers, cross-repository execution, unattended backlog scans, bulk reprioritization and automatic issue closure.

### Exit demo

Use simulated GitHub and Linear accounts and disposable repositories on Linux, macOS and Windows.

1. Select issues across two searches. Verify that discovery leaves the selection unchanged. Add one suggestion, leave another out and restart. Verify the planning request omits excluded content and unselected comments. Simulate partial search results and lost private access.
2. Resolve conflicting requirements, revise the plan with the agent and preserve a manual edit. Reject an invented source and a dependency cycle. Remove a task and verify that the uncovered issue needs a decision.
3. Save a feature without a parent issue. Reopen it from Home and from a source issue. Confirm that saving twice creates one feature, no duplicate issues, no worktrees and no tracker writes. Verify the shared writer still covers all three issues and the local comparison check remains required for feature verification. Confirm the local gap generates no issue draft and its details stay out of proposed tracker updates.
4. Merge only the writer. Offer completion for #104 alone. Merge the desktop action and offer #87 once while #93 remains open. Repeat with a combined PR, a changed issue and a lost update response. Verify that only approved, current proposals reach the tracker.

## Milestone 18 · Set up a project once

**Confirmed direction.** Inspect a repository, suggest settings, and let the developer edit and save them locally. Reuse the checkout, dependency setup and checks for future tasks. Support multiple languages and package managers in the first release. Keep the ability to work in an unconfigured repository or override settings for one task.

### The first five minutes

Open **Set up project** from a checkout picker. Choose a trusted local checkout, confirm the usual base branch and give it a recognizable name. Cheesesauce finds a TypeScript client in `web/` and a Go service in `api/`. It shows the files behind each suggestion, including the client’s lockfile and test script. Keep both, add a client type check and put the quicker check first. Link the GitHub repository or selected Linear team if useful.

Choose **Try setup** to see what works in a clean, isolated copy of the selected commit. The client checks pass. The service needs a missing module. Inspect the missing dependency, fix setup and rerun just the service. **Save locally** keeps the reviewed settings on this desktop without writing a file to the repository. Saving is available even when a tool is missing. Mark untested settings clearly.

Tomorrow, open a matching assignment from Home. The task preview shows the project, checkout, branch and current commit, with a short summary of setup and checks. Expand it to see the working directory, commands and where each choice came from. **Change for this task** leaves the project defaults alone. Start a second local task from the same project without opening a folder picker.

If the default branch advances, new tasks start from its current local tip. A saved task, feature prerequisite, PR head or repository conversation keeps its own starting point. A change to project settings never silently changes a plan already under review.

### Proposed first-release toolchains

Cover the five languages already exercised by code navigation. Treat a package manager as supported only when a developer can inspect the evidence, restore a real dependency in isolation, run a check that uses it and repeat the workflow on a second task. These are proposed targets for Milestone 18.

| Language | Manager and evidence | First supported dependency path | Example check |
| --- | --- | --- | --- |
| JavaScript / TypeScript | npm · `package.json` and `package-lock.json` | Existing verified public tarballs and offline install with lifecycle scripts disabled | A declared `npm test` script |
| JavaScript / TypeScript | [pnpm](https://pnpm.io/cli/install) · `package.json` and `pnpm-lock.yaml` | Frozen install from a staged offline store, with install scripts disabled | A declared `pnpm run check` script |
| Python | [uv](https://docs.astral.sh/uv/reference/cli/) · `pyproject.toml` and `uv.lock` | Locked offline environment from compatible wheels, without building source distributions | The environment's `python -m pytest` when configured |
| Python | [pip](https://pip.pypa.io/en/stable/topics/secure-installs/) · pinned requirements with hashes | Install verified wheels from a local wheel directory into a fresh virtual environment | The environment's `python -m unittest discover` |
| Go | [Go modules](https://go.dev/ref/mod) · `go.mod` and `go.sum` or vendored modules | Verified local module inputs with network access disabled, or explicitly selected vendored dependencies | `go test ./...` in the module directory |
| Rust | [Cargo](https://doc.rust-lang.org/cargo/commands/cargo-test.html) · `Cargo.toml` and `Cargo.lock` | Locked registry dependencies from a staged cache. Build scripts and procedural macros run only as part of approved isolated checks. | `cargo test --frozen` |

Show **Detected**, **Ready to try**, **Needs setup** and **Verified** separately for each directory. Conflicting lockfiles require a choice. A missing tool, unsupported dependency source or unpinned requirement should identify the blocking file and the next action. Keep the rest of the project usable. A rescan compares suggestions with saved settings and preserves manual edits until the developer accepts replacements.

### Which settings apply?

| Starting point | Expected behavior |
| --- | --- |
| Local task | Choose from recent projects or browse for a checkout. Allow a different branch for this task. |
| GitHub issue or Linear assignment | Suggest a verified match for the active tracker account and stable repository or team ID. Show a choice when one team covers several repositories or the same repository has several checkouts. |
| Repository discussion or feature | Keep the selected checkout and commit. Use compatible project defaults when preparing work. Preserve explicit feature checks and show any additional suggestions separately. |
| PR fix | Verify the existing repository and PR head. Apply compatible setup and checks without substituting the project's default branch or granting push permission. |
| Existing or queued plan | Keep its reviewed settings. Offer **Compare with project** to adopt changes intentionally. A changed execution plan needs fresh approval. |

### Proposed delivery order

1. **Remember the project.** Add **Set up project** to checkout selection and **Project settings** to the saved project. Store a local name, checkout binding, preferred branch and optional tracker links. Start with local tasks and issues. Prove the second task works after a restart without browsing for the checkout.
2. **Suggest a setup.** Inspect a bounded set of committed manifests, lockfiles and script definitions locally. Show the source file beside each suggestion. Let the developer choose setup, edit commands, reorder checks and skip unsupported steps. Reading a repository never runs its code or sends files to the agent. Allow manual checks even when automatic dependency restoration is unavailable.
3. **Restore dependencies across toolchains.** Extend the existing toolchain interface with manager-specific detection, input validation, offline restore and runtime verification. Prove the shared interface with npm and Go first, then complete the other rows before shipping. Each selected directory has a relative path, manager, dependency inputs and ordered checks. Explicitly select which directories to include for a task. Keep installs and generated files separate from the reviewed source.
4. **Try it in isolation.** Before execution, show the commit, tools, dependency inputs and exact commands. Run only after approval in a disposable workspace. Report missing tools, unsupported setup, cache misses and failing checks separately. Offer a targeted retry. Remember the last trial with its commit and settings version, including a clear indication when it no longer applies.
5. **Use it throughout the app.** Resolve project defaults for task plans, feature work, combined verification and PR fixes. Identify project checks, task-specific edits and extra agent suggestions. Keep the user's ordering, collapse identical commands in the same directory and flag conflicting choices. A replan cannot silently drop a selected check. Let the developer explicitly save a useful override as a new default.

**Suggested first scope.** Reuse verified packages, with separate writable environments per task. Preserve the existing one-time approval for missing public npm packages. Start the other managers with offline inputs and actionable instructions for populating a missing cache. Defer private registry credentials, installing runtimes, arbitrary setup scripts, versioned team settings and automatic selection based on changed paths.

### Trust and recovery

- Save the checkout binding locally by agent provider and account. Verify the canonical root, Git identity and expected remote before reuse. Preserve the existing GitHub mismatch warning. Let a developer reconnect a moved checkout explicitly or forget its settings without deleting files, worktrees or history.
- Keep project preferences separate from execution permissions. Show the effective inputs, working directories and checks before approval. Never persist permission to download packages, execute scripts, retry, publish or expand phone access. Keep credentials, environment values and logs out of settings.
- Validate each working directory against the verified tree and the isolated workspace. Keep repository hooks and package manager plugins out of discovery. Stage only the dependency inputs a manager needs. Do not expose the developer’s home directory, credentials or writable global caches to project code.
- Record what each run actually used. Validate the checkout, pinned tree, dependency inputs and relevant runtime before dispatch or resume. Hold on a mismatch and explain how to recover. Preserve earlier reviews and results. A successful setup trial cannot count as a check on an implementation.
- Use the same project resolution logic for every entry point, independent of the UI, tracker and agent. Reuse the current checkout verification, toolchain, isolated check runner and queue approval logic. Existing tasks without saved settings must still reopen.

### Exit demo

Use disposable checkouts, simulated trackers and a simulated agent on Linux, macOS and Windows.

1. Save a project from a checkout whose path contains spaces and non-ASCII characters. Restart and open a GitHub assignment, a Linear issue and a local task. Confirm the right checkout and checks appear. Link a second checkout and verify ambiguity requires a choice.
2. Exercise every proposed manager on all three platforms with a pinned dependency and a check that imports it. Verify setup and a second task from offline inputs. Remove a required package, then test a missing runtime, conflicting lockfiles and an unsupported source. No case may silently skip a selected check or fall back to an unrestricted install.
3. Override a check for one task. Change the project defaults while a second task is queued. Confirm the queued plan cannot gain commands, the next plan picks up the new defaults and applying them to existing work requires a new approval.
4. Advance the base branch, replace a checkout at the same path and change a lockfile. Show which actions need review. Open a PR fix and a dependent feature task and verify both retain their actual starting trees. Interrupt setup and restart without repeating a command or download.
5. Try the mixed TypeScript and Go project. Correct one failing directory without repeating the other. Run two tasks in parallel and verify both can reuse packages while keeping independent installations. Confirm the original checkout and its index are unchanged, including when a check fails.

## Milestone 19 · Choose an agent per task

**Confirmed direction.** Choose Codex or Claude Code for each task without switching the whole app or setting up the same project twice. One agent plans, implements and revises the task. The developer can ask the other for a read-only second review of a specific revision. Either agent can play either role. Skipping the second review leaves the normal review and delivery flow intact.

**Confirmed connection.** Use the developer’s existing sign-in through the installed, unmodified Claude Code CLI. Leave sign-in and credential storage to Claude Code. Disconnecting in Cheesesauce must leave the CLI signed in. Never collect Claude session tokens or fall back to API-key billing.

**First feasibility check.** Verify that [Anthropic’s authentication and distribution terms](https://code.claude.com/docs/en/legal-and-compliance) and the installed CLI support this exact workflow with the existing sign-in. If the sign-in, account or billing route cannot be verified, explain the blocker before sending project content and keep Codex available. Any separately billed alternative needs a new decision.

Use the [CLI reference](https://code.claude.com/docs/en/cli-reference) to check the installed version against the required controls. Test with a disposable working directory and no native file, shell or MCP tools, hooks or project customizations. Verify the actual model and detect configuration that could change the destination or enable tools. Disable unsupported actions when those guarantees cannot be met.

### Implementation status

The desktop now has an experimental Claude Code adapter for tasks and independent local reviews. Codex remains the workspace owner. Claude connections last until disconnect or app exit. A connection test resolves Sonnet to a specific model, which subsequent turns must match. The desktop checks the CLI account before and after each request. It stores an opaque account identifier with the task. Changing the account, model or provider never silently transfers an approval.

The installed Claude Code 2.1.274 CLI reported signed out in the development environment. The developer chose simulated verification. A real signed-in response and confirmation of the intended distribution arrangement remain open. Automated tests use fixtures. No CLI sign-in or token is bundled with the app.

### Which choice applies?

| Where | Behavior |
| --- | --- |
| Connections | Show each agent’s connection, account, model choices, billing source when known and supported actions. Checking availability sends no project content. Distinguish an installed CLI, a connected account and a verified response. |
| New task | Show **Agent** beside the project and base before **Draft plan**. Start with the current choice for new work. Allow a different provider, account and model for this task. Explain what planning will share before the first request. |
| Plan and queue | Show the selected agent on the plan, approval and queue entry. A change to a default, a model list or the active chat never changes a saved plan. Recheck the approved selection before dispatch, resume and repair. Hold work if the selection is unavailable. |
| Home and Task activity | Show who is working on each task in the current workspace. Let tasks from different agents use the same queue, concurrency limit and overlap warnings. Opening a task leaves the current chat and its draft intact. |
| History | Keep the provider and model for each plan, coding pass and review alongside the revision they produced. Show a missing connection as a recoverable state. A reconnect never replays a request. |

### Keep ownership separate from execution

Today a task’s provider and account determine both who can open it and which agent receives requests. Keep the existing account boundary for access to projects, tasks, drafts, feature links and history. Store the chosen agent for execution separately. Existing records default to their original provider, account and model. Connecting another agent grants no access to the workspace by itself.

Resolve the selected agent in the desktop service. Verify workspace access and the selected connection independently. Bind the selection to the version of the plan being approved. Never substitute a different account, model or billing route when a connection expires or a quota is reached. Preserve unsent work, completed checks and the last reviewable revision.

Keep authentication, model discovery, event parsing and cancellation behind the provider interface. Use one shared task protocol for file requests, plans and proposed edits. Only the desktop reads approved context, validates edits, applies changes and runs checks. Keep the existing limits on file scope, setup, retries and publication. Provider conversation identifiers stay private to the originating provider and account.

### Proposed first workflow

Open a GitHub issue from Home. Keep the saved checkout and checks, choose **Codex** and approve the plan after reviewing it. Open a second local task in the same project, choose **Claude Code** and approve a different change. See both in Task activity. Each gets its own worktree. Stopping one leaves the other running.

When the first task reaches review, choose **AI review** and pick a reviewer. Offer the other connected provider as a second opinion. Show the recipient, selected revision, eligible diff, plan and check summary before sending. Let the developer inspect exactly what will leave the desktop. Keep raw logs, chat history, private notes, credentials and other reviews out. Never contact a second provider automatically.

Show findings inline with the reviewer and model. Keep each review’s summary and source revision, even when another review runs. Start with findings unselected. Pick one finding, edit the feedback and preview what goes back to the implementing agent. After approval, rerun the existing checks and show the revision comparison. A late review of an older diff stays with that revision. Only the developer can accept changes or authorize delivery.

### Proposed delivery order

1. **Prove the Claude Code connection.** Detect the existing CLI sign-in. Offer an explicit connection test with synthetic input. Verify the account, billing route, model, cancellation and a structured response with native tools disabled. Report missing software, expired access, unavailable models and unsupported configurations separately. Keep Codex usable throughout.
2. **Choose the agent before planning.** Add the selector to local and issue tasks. Reuse it for feature steps and PR fixes. Include the recipient and scope of shared data in the existing planning and run previews. Bind queue approvals and retries to the chosen identity. Keep the original workspace visible after restarting.
3. **Run both providers side by side.** Use the same queue and project settings. Exercise planning, requests for file contents, scoped edits, steering, test failure, repair, cancellation and recovery through both adapters. Show the provider and model in activity and revision history.
4. **Request an independent review.** Extend the existing local review action with reviewer selection, a disclosure preview and attributed results. Keep the implementation assignment unchanged. Reuse the current feedback and rerun flow.

**Proposed limits.** Keep one implementing agent per task from the first planning request through revisions. Defer mid-task handoffs, competing implementations of the same plan, automatic routing and changes to phone approvals. Keep standalone chat, tracker triage and teammate PR review on their current selection.

### Exit demo

- Open an existing Codex workspace after upgrading. Confirm its saved projects, queued approvals, private drafts and review history remain usable. Verify another account cannot see them.
- In one saved project, run a GitHub issue with Codex and a local task with the second provider. Restart, reopen both, and verify the correct agent, plan, settings and checks. Confirm changing the chat provider has no effect.
- Expire the second connection while work waits in the queue. Confirm no other provider receives the prompt, no command starts, and recovery requires the intended account and deliberate confirmation. Cancel an active response and verify late output cannot apply edits.
- Have Claude Code review a Codex change and Codex review a Claude Code change. Inspect the outgoing content, cancel once and verify nothing was sent. Submit a review, select one finding, revise with the original agent and compare the two revisions. Verify the reviewer cannot edit, accept or publish. Finish a third task without a second opinion and confirm only the chosen agent received its content.
- Disconnect Claude Code in Cheesesauce and confirm the CLI remains signed in. Simulate a changed CLI account and an unexpected API-key billing route. Confirm both block the request before any project content leaves the desktop.
- Exercise both adapters with deterministic fixtures on Linux, macOS and Windows. Include malformed output, unsupported capabilities, account changes, overlapping tasks and dummy secrets. Verify a real opt-in turn for each provider with disposable source before declaring support. Keep live credentials and billable calls out of CI.

## Milestone 20 · Get a fresh checkout ready to test

**Implementation status.** Project settings and paused tasks share a local report, one-use batch approvals, a verified file store and isolated restoration. Automatic Python downloads cover universal Python 3 wheels. Go downloads require checksums for both files per module and direct proxy responses. Existing manual inputs remain available. See [supported dependency formats](README.md#prepare-offline-dependencies).

**Confirmed direction.** With Git and the required language tools installed, open a supported checkout and run its checks without preparing a package store by hand. Use the saved project settings from Milestone 18 and make the same workflow available when a task encounters a missing dependency.

**First release.** Support public, locked dependencies for npm, pnpm, pip, uv, Go modules and Cargo on Linux, macOS and Windows. All six are release requirements. The phases below describe implementation order.

**Download policy.** Whenever files are missing, show one batch for approval across all selected directories and package managers. Include any required registry lookups in that approval. If all required files are verified locally, make no registry requests and skip the download prompt. A project never gains standing permission to download.

### The first five minutes

Open **Projects → Set up project** and pick a fresh checkout. The project has a pnpm client and a Python service. Before running any code or contacting a registry, show what is already available, what needs downloading and what the desktop cannot verify. If the Python runtime is missing, offer to continue with the client alone. Keep the service visibly incomplete.

Choose **Review downloads**. Group packages by directory and destination. Show package names, versions, which pinned input requires them and what each registry will learn. Count shared files once. When a registry lookup is needed to choose a compatible file, show the lookup and allowed download hosts before contacting them. Only accept files matching the approved version, platform and pinned hashes. Show known sizes and label unknown sizes.

Approve the displayed downloads once. Cheesesauce verifies each file and saves it locally. **Try setup** then runs the selected commands in isolation. Download approval alone never runs a command. Tomorrow, a new task and a PR fix can use the verified files in separate environments. A later lockfile update should show only what changed.

### Delivery order

1. **Explain readiness.** Build one local dependency report for project settings, setup trials and paused tasks. Distinguish missing tools, absent packages, invalid content, unsupported sources and failing tests. Start with the existing npm path and replace discovery of one missing package at a time with a complete preview.
2. **Prove the shared interface.** Add pnpm alongside npm. Let the desktop retrieve approved public artifacts, verify them against pinned inputs and stage the manager’s offline store. Use separate writable installations. Preserve manually supplied inputs and existing projects.
3. **Extend across languages.** Add compatible hashed wheels for pip and uv, then locked registry crates for Cargo and verified Go module inputs. Each adapter must prove an empty-cache restore and a subsequent offline run on all three desktop platforms. Keep unsupported projects on their existing manual or vendored paths and explain the precise blocker.
4. **Recover in place.** From a paused task, review missing packages and retry the blocked check without another agent edit. Preserve the original plan, agent and review history. Keep earlier check results only while their tree, runtime, commands and dependency inputs remain current. A changed lockfile, runtime, destination or expanded package set requires a new preview.

### Shared dependency workflow

Each package manager explains its pinned inputs, identifies compatible files and prepares an offline installation in a disposable directory. The desktop owns approvals, downloads, verification, storage and progress. A setup trial, a task and a PR fix should agree about what is missing for the same tree and runtime.

When two tasks need the same file, show one transfer and let both use the verified result. Cancelling one task must leave the other running. If a package cannot be verified, identify the directory, package and reason, with an action to use local inputs or retry. Never mark a skipped directory as passing.

### Boundaries

- Only the desktop fetches approved artifacts. Package managers and checks stay offline. Never ask an agent to fetch packages, forward local registry credentials or give project code a writable shared cache.
- Bind each approval to the account, project, revision, target directories and displayed requests. Recheck inputs before fetching and before use. Reuse verified content across tasks without persisting permission to contact a registry.
- Preserve verified files after cancellation or a partial failure. Discard incomplete downloads. Restarting the app cannot replay network requests or commands. A setup trial never counts as an implementation check.
- Defer private registries, runtime installation, lockfile generation, dependency upgrades and arbitrary install scripts. Keep the workflow usable with entirely local inputs.

### Exit demo

Use disposable repositories and simulated registries on Linux, macOS and Windows.

1. Start each of the six managers with empty caches. Verify that cancelling the preview sends zero requests, including metadata lookups. Approve setup downloads and run a check that imports a real dependency for each manager.
2. Prepare a mixed project with one approval across directories and managers. Interrupt one transfer. Verify the next batch contains only outstanding files. Reject a corrupt package and an unexpected destination.
3. Disconnect the registry and run two tasks with different simulated agents in parallel. Both must pass independent checks without a download prompt or changes to the source checkout.
4. Change the lockfile to require a new package. Confirm the task pauses before contacting the registry, offers one batch containing only missing files and resumes the blocked check after approval without replaying edits.

## Milestone 21 · Deliver a feature across repositories

**Implementation status.** The feature editor and Home support multiple saved projects within one workspace account. Each repository has a pinned branch, setup snapshot, candidate review and delivery history. Shared checks run one offline command per repository and pass explicitly named text fixtures between isolated copies. The developer can change the proposed merge order independently of the task dependencies. See [Deliver across repositories](README.md#deliver-across-repositories).

**Confirmed direction.** Plan, test and deliver one feature across several repositories. Give the developer one place to answer “What can I work on now?”, “Which versions did we test together?” and “What still needs to ship?”

**Development and verification.** Let dependent tasks use locally accepted revisions before any PR merges. Run a shared integration check against those exact revisions and show which versions passed together.

**Delivery.** Prepare one draft PR per changed repository together. The developer can open all drafts before any merge. Guide them through the recommended merge order, explaining which PR can go next and what still blocks the others.

### The first five minutes

Start **Plan a feature** from a repository discussion or selected backlog issues. The request is to show estimated delivery dates in the storefront. The orders API owns the response format. The web client owns the display and the fallback when an estimate is missing.

Choose **Add project** and select the other saved checkout. Review each project’s target branch, exact starting commit and setup readiness. Preview the selected context before asking the agent to divide the work. The agent can suggest a missing project by name. Only the developer can grant access to a checkout.

The proposed plan puts each task under one repository. The developer can move a task, split a change that touches both repositories, edit why one task depends on another and choose a check that proves the outcome. Saving the plan starts no commands, creates no branches and publishes nothing.

### Feature workspace

Keep the outcome and next decision at the top. Group tasks by repository and show what each blocked task needs, with a link to its prerequisite. Let the developer open the relevant diff, check or PR without losing the feature view. Home should surface the action that unblocks the feature and link directly to it.

| Repository | Current evidence | Next action |
| --- | --- | --- |
| Orders API | Response change accepted locally at revision 2 | Inspect the new response fixture |
| Storefront | Date display passes local checks, shared check fails for a missing estimate | Open the failed assertion and request a client fix |

Keep **Accepted locally**, **Verified together**, **Merged** and **Released** distinct. A passing check in each repository alone cannot establish that the repositories work together. An unavailable host leaves that repository’s status unknown and preserves its last verified result.

### Implementation sequence

1. **Plan across saved projects.** Prove the workflow with two repositories under the same workspace account. Support a list of projects and retain the existing 2–12 task limit across the feature. Give each project a stable identifier within the feature, verified checkout identity, named target branch, pinned commit and setup snapshot. Each task references exactly one project. Validate the full dependency graph before saving. Existing single-repository features keep their current behavior, links and delivery choices.
2. **Prepare dependent work.** Reuse local acceptance, task planning, agent selection and the queue. Combine accepted code only within the same repository. Across repositories, record the exact prerequisite revision and let the developer select an input such as the API response schema. Preview the recipient and selected files before sharing them with a task’s agent. A prerequisite never gives that agent permission to edit another repository. Independent tasks can run in parallel.
3. **Test the feature.** Assemble one candidate per repository from its accepted changes. Show a separate diff and check results for each. Add a shared check with a named working directory, explicit inputs and expected outcome. The first proof runs the API’s fixture generator and passes its approved output to the storefront’s contract test. Use isolated disposable copies and Milestone 20’s offline setup. Show the commands and files crossing the boundary before execution. Keep generated inputs out of both outgoing diffs.
4. **Coordinate delivery.** Prepare one branch and draft PR per changed repository. Give the developer one overview showing targets, outgoing diffs, required checks and proposed merge order. Reuse separate approval for every commit, push and draft PR. Track CI, feedback, merges and release evidence per repository. Only suggest closing a linked issue when all of its mapped work has verified merges.

### What can change independently?

- **Work order and merge order.** The client may need an accepted API schema to start work, yet a backward-compatible client can safely ship first. Let the developer review the proposed merge order. If the order is impossible, show the cycle and identify the compatibility change needed to break it.
- **Source and test evidence.** Record the exact repository trees, prerequisite inputs, setup fingerprints, exchanged files and commands for each shared result. A changed API revision marks dependent work and affected shared results stale. Preserve unaffected checks, comments and previous results. Show what changed before rebuilding or rerunning.
- **Local and published state.** Recheck each outgoing tree against the tested candidate. Reconcile changed PR heads, updated bases and squash merges before relying on earlier evidence. Recover partial delivery after restart by checking each remote action independently. Never repeat an uncertain write or roll back a successful push automatically.
- **Privacy and execution.** Keep project data, tracker content and credentials scoped to their original owners. Preview any cross-repository links or text before publication, especially from private to public repositories. Keep shared checks offline. Defer live service orchestration, package publication, automatic merges and deployments.

### Exit demo

Use disposable Git repositories, simulated agents and simulated GitHub and Linear responses on Linux, macOS and Windows.

1. Plan the delivery-date feature against two different branch names and commits. Restart and reopen it from Home. Confirm that saving the feature left both source checkouts and indexes untouched.
2. Accept the API change locally and start the storefront task using its schema before either PR exists. Run both repositories’ own checks successfully. Make the shared check fail because the API can omit the estimate. Send the failure to the storefront task, review its fix and verify that the shared check passes against the same API revision.
3. Revise the API while dependent work is queued. Confirm the affected work pauses, earlier evidence stays visible and an unrelated task remains ready. Reject an undeclared file transfer and verify that private content stays out of the public PR preview.
4. Reverify the revised candidates and preview both draft PRs together. Interrupt delivery after the first PR opens. Recover its verified URL and open the second draft before either merges, without duplicating the first.
5. Recommend merging the backward-compatible storefront first and explain why. After its merge is confirmed, show the API as next and the feature as partially delivered. Confirm both merges and verify that a missing release remains visible separately.

## Milestone 22 · Update a feature when its target branches move

**Confirmed direction.** When a target branch changes during a feature, help the developer understand what changed, resolve conflicts and retest the affected work. Keep the original reviews, test results and delivery history available throughout.

**Automatic preview, approved updates.** On opening or refreshing an active feature, during normal Home refresh and at delivery preflight, compare targets using the existing account and project access. When a target advances, automatically prepare a read-only impact preview. Deduplicate repeated observations and respect provider backoff. Let the developer select which affected repositories to update. Show any remaining blockers. Previewing never runs project code, contacts an agent, moves branches or grants approval for later actions.

**Keep the open PR.** After review and approval, merge the new target into the existing PR branch. Show both parents and the exact tested tree before creating the merge commit. Request a separate push approval to update the same PR. Preserve its number, discussion and review history. Refresh GitHub’s approval and CI status for the new head.

### The first five minutes

The orders API and storefront from Milestone 21 passed their shared check yesterday. Today a teammate changed how the API represents a missing delivery date. Home shows **Orders API · Target changed** with a direct link to **Review update**. Open the same view from the feature workspace or a blocked delivery preview.

Start with the consequence for the feature. Show the old and current target commits, incoming changes that touch the feature, and the work that can continue. Make the full upstream diff available separately. The example below assumes the client consumes an API fixture during testing and its selected planning references are unchanged.

| Work | Effect | Next action |
| --- | --- | --- |
| Orders API | Both sides edited the date formatter | Resolve one conflict and review the refreshed API diff |
| Storefront | Its code and local check inputs are unchanged | Keep its local review and passing suite |
| Shared check | Yesterday’s result covered the old API | Generate a fresh fixture and rerun the client contract test |
| Unrelated feature | No changed inputs | Continue normally |

Offer three comparisons in the same review surface. **Incoming** shows what landed on the target. **My changes** shows the refreshed patch against that target. **Since my review** highlights what changed in the developer’s contribution, including conflict decisions and changes already supplied upstream. Preserve the original context of every comment. Flag ambiguous locations for review.

### Implementation sequence

1. **Find affected work.** Start with one combined delivery branch per changed repository, including single-repository features using one combined PR. Compare the pinned commit with the current named target. Label local and GitHub observations separately, including when each was verified. Distinguish an advancing target from a changed PR head, a deleted branch, rewritten history and an unavailable host. Only an ordinary advance qualifies for the standard update flow.
2. **Prepare a fresh revision.** Reuse the existing three-way comparison and conflict editor. Start from the last reviewed candidate, including edits made during combined review. In an isolated copy, apply its contribution to the new target. Keep unrelated incoming files intact and identify changes already present. Show the common base, incoming version and reviewed version together. Let the developer choose a side, edit directly or review a selected-file agent suggestion. Require explicit approval of the final resolution. Unsupported file types or permission changes get a visible blocker.
3. **Retest affected work.** List the exact checks to rerun and explain each decision. Require fresh local checks for every changed candidate tree, even on a clean merge. Recheck setup when lockfiles, commands, toolchains or offline inputs change. Preserve independent results whose inputs still match. Rerun the full shared check when any participating candidate or setup changes. Milestone 21 retains fixture hashes, so regenerate fixtures in isolation. Show the tested revisions alongside the outcome.
4. **Continue delivery.** For unpublished work, resume the normal delivery flow from the refreshed candidate. For an open PR, verify the current published head as the first parent and the new target tip as the second. Show any unpublished edits separately before including them. Recheck the target and branch head immediately before each write. Allow only a fast-forward push from the verified PR head. Preserve unrelated PRs, merge order, tracker links and confirmed merges. Never infer a merge from an empty patch.

### Recovery and boundaries

- Keep a target update separate from the original task plans. Record the feature version, project, old and proposed bases, reviewed source trees, candidate tree, observed PR head and resolution choices. Preserve the last reviewed version until the developer accepts its replacement. Cancelling leaves source checkouts, indexes and existing branches alone.
- Recheck locally accepted prerequisites and explicitly shared files. If a selected schema changes, show the difference and hold affected queued work for review. Keep independent tasks runnable. Let active work finish against its recorded inputs and flag it for comparison before reuse. Never silently send updated files to an agent.
- If a target advances again, expire the affected approval and show the additional changes. Keep resolution drafts for comparison. Restore an interrupted preview after restart without replaying commands or writes. Reconcile uncertain pushes against the host before any retry.
- Keep the first release focused on feature delivery. Defer arbitrary branch management, history rewrites, fork updates, automatic PR merges and deployments. Existing separate-task PR workflows remain available.

### Exit demo

Use disposable Git repositories, a simulated agent and a simulated GitHub host on Linux, macOS and Windows.

1. Advance the API target with two draft PRs open. Verify that Home shows one automatic preview and that dismissing it leaves the feature, indexes, branches and remote state unchanged. Repeat with unpublished work and a clean update.
2. Create a conflict in the formatter. Ask for a suggestion, edit it, restart the desktop and approve the resolution. Verify that earlier review comments survive and that the outgoing diff excludes unrelated upstream changes.
3. Pass the updated API suite, reuse the unchanged storefront suite and fail the shared check on a missing date. Fix the failure, review the changed contribution and rerun the affected checks. In a separate case, change a shared schema and verify that only dependent queued tasks pause.
4. Confirm the merge commit has exactly the two reviewed parents and the tested tree. Interrupt the separately approved push after the host accepts it. On restart recover the same PR and new head, with one merge commit, one push and no replacement PR. Track fresh CI while preserving the storefront PR.
5. Advance the target again during review, change the PR head independently and simulate lost access in separate runs. Confirm each blocks stale approval, explains the next action and preserves the last verified evidence.

## Milestone 23 · Merge a feature’s PRs in order

**Implementation status.** Home and Integration & delivery share a readiness report for multi-repository features. The desktop supports separate draft confirmation, ordered batch approval, direct GitHub merges, queue tracking, stopping and recovery. See [Merge a feature’s PRs in order](README.md#merge-a-features-prs-in-order).

**Confirmed direction.** See what blocks each PR, approve an ordered batch once and let Cheesesauce carry it out one PR at a time. Pause if the approved conditions change. Where GitHub requires a merge queue, include joining it in the preview and wait for GitHub to confirm the merge before continuing.

### The first five minutes

The storefront can handle a missing delivery date, so it should ship before the orders API starts omitting that field. Both PRs passed the shared check. Home shows **Delivery dates · 1 review needed**. Open it to see the reason for the order and what can be fixed now, even on a later PR.

| Order | Pull request | What’s left | Next action |
| --- | --- | --- | --- |
| 1 | Storefront #84 | Required review missing · GitHub merge queue | Open the review thread |
| 2 | Orders API #127 | Checks passed and approved · Waiting for Storefront #84 | Inspect the tested diff |

After the review arrives, Home offers **Review 2 merges**. The preview says **Join the queue for Storefront #84, wait for its merge, then squash Orders API #127 into main**. Show the account, destination, reviewed commits, checks and exact action for each step. One confirmation authorizes that sequence. The developer can leave the feature view and keep working.

While the storefront waits, a teammate pushes to the API. Home shows **Paused · Orders API changed**. Open **What changed** to compare the approved and current revisions. The storefront remains in GitHub’s queue. If it merges, keep that result, reverify the revised API against the storefront and offer **Review 1 remaining merge**.

### Build order

1. **Explain readiness.** Expand **Integration & delivery** and give Home one actionable entry per feature. Use a shared read-only readiness report across both views. Separate local acceptance and shared verification, GitHub requirements, and waiting for an earlier PR. Distinguish missing approvals, required checks, conflicts, draft state, permissions and incomplete data from advisory feedback or optional check failures. Link directly to the relevant review, CI fix or Milestone 22 target update. Offer a separately confirmed **Mark ready for review** on drafts, then refresh requirements.
2. **Preview the batch.** Start with the feature’s saved merge order. Let the developer select a consecutive set starting at the first unmerged PR. Require every selected PR to be ready apart from its place in the sequence. Explain why a blocked row limits the selection. Show allowed direct merge methods and any outgoing commit text, or the queue action and its implications. Changing the selection, order or method requires a fresh preview. Approval covers only the displayed steps.
3. **Run one step at a time.** Keep sequencing in the desktop feature service. Extend the code host interface with readiness, direct merge, queue entry and observation capabilities. Before each write, refresh the entire remaining selection and verify earlier outcomes. Send the approved PR head with each [GitHub merge or enqueue request](https://docs.github.com/en/graphql/reference/pulls). Require host confirmation that the expected PR and head merged into the intended branch. Record the actual merge result, including squash or rebase outcomes, separately from the reviewed head.
4. **Follow the queue.** Show position and check progress when available. Refresh active batches with bounded polling and provider backoff. Treat queue movement, queue checks progressing and confirmation of the expected merge as normal progress. A failed queue run, removal or unexpected entry pauses the batch. Surface GitHub’s reason when available. Never automatically rejoin. Keep **Queued**, **Partially merged**, **All merged** and **Released** distinct.

### Approval and recovery

- Bind approval to the account, feature version, order, repository and PR identities, exact heads and targets, accepted trees, verification results, review and check decisions, and chosen actions. A changed input, lost access, uncertain requirement or unexpected external merge stops further writes. Show the difference and require fresh approval for the remaining work. Preserve completed steps. Avoid invalidating approval for refresh timestamps alone.
- Recheck target tips immediately before submission. GitHub’s head check cannot lock the target branch. Explain that [GitHub’s queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) can test and merge against a newer base. If a target changes while queued, pause subsequent submissions and reconcile the actual result before reusing shared verification.
- **Stop remaining merges** prevents further submissions. Clearly identify any request already sent and link to GitHub to manage a queued entry. GitHub can finish it even with the desktop closed. Never imply that stopping undoes an earlier merge.
- Save each intent before sending it. Prevent competing batches for the same PR. After interruption, timeout or restart, recover by reading GitHub first. Track any existing queue entry, reconcile confirmed merges and hold ambiguous results for inspection. Never replay a write on startup. Require a new approval for unsent steps after restart.
- Start with GitHub features using one combined PR per repository. Preserve manual delivery and existing separate-task workflows. Exclude protection bypasses, queue jumping, automatic branch deletion by Cheesesauce, rollbacks, releases and deployments. Keep tracker updates under their existing approval flow.

### Exit demo

Use disposable repositories and a simulated GitHub host on Linux, macOS and Windows. No live merges or queue entries.

1. Show a draft, a missing approval and an optional check failure. Confirm marking the draft ready separately. Verify that read-only refresh never submits a merge and that incomplete required-check data blocks approval.
2. Approve the storefront queue entry and API squash together. Advance the queue and navigate away. Confirm one enqueue, no early API write and exactly one squash after GitHub confirms the storefront merge. Show both merge results and an outstanding release.
3. Change the API head while the storefront waits. Confirm the pause, preserve the storefront merge, compare the new API diff and require fresh verification and approval for only the remaining PR.
4. In separate runs, change a target, withdraw an approval, fail a required check, remove a queue entry and stop the batch manually. Confirm no further submissions and an actionable explanation in each case.
5. Lose the response after GitHub accepts an enqueue and again after a direct merge. Restart and reconcile both outcomes without duplicates. Simulate an external merge of a different revision and verify it cannot silently advance the sequence.

## Milestone 24 · Redesign the desktop around everyday work

**Confirmed direction.** Make the workflows Cheesesauce already supports easier to find, move between and finish. Refactor the parts of the desktop that force each workflow to invent its own navigation, status and controls. Defer the earlier proposal for post-merge verification and release investigation.

**Confirmed starting point.** Open inside one project. Bring its conversations, issues, tasks and pull requests together, with a stable place to switch projects. The first complete redesign follows one issue through planning, implementation, review and delivery. Use that journey to establish the patterns for the rest of the desktop.

### Where the current interface gets in the way

- In the same desktop fixture, Activity shows 5 under **Needs you**, Home has a badge of 4 for incoming work and the **Needs you** list has 6 entries. These groups count different things with little explanation. The continued task is also repeated in the list.
- The sidebar mixes places, creation shortcuts, running work, projects, sessions and settings. The developer has to know which tool owns a change to find it again.
- A feature can open a workspace dialog, then Integration & delivery, then a target review or a merge confirmation. The underlying project and previous selection become hard to follow.
- The local and GitHub review screens already share useful reading tools. Multiple headers compete with the actual diff, especially on smaller windows. The next action moves around as the developer moves from review to delivery.

### The first five minutes

Open **Orbit**. The project overview shows what needs a decision, what is running and where you left off. Choose **Restore saved sessions · #87**. Read the report and its discussion, ask the agent a question and choose **Draft plan**. The project supplies the linked repository and saved checks. Show the actual branch, agent, file scope and commands for approval. If work already exists, offer to resume it before creating another task.

Keep the same title and issue link as the task runs. Open the diff, leave a comment on the missing-session case and switch to **Studio**. Return to Orbit at the same file, line and unsent comment. Send the feedback to the agent, watch checks rerun and review only what changed in revision 2. If a revision arrives while a draft is open, offer a comparison before moving the comment.

Accept locally, inspect the exact commit and approve the push and draft PR separately. The PR appears under Orbit’s **Pull requests** and stays linked to the issue and task. Open a failed check or reviewer thread from there and return to the same work. A follow-up issue can be drafted from the diff without leaving it.

### Proposed desktop structure

| Place | What belongs there | How it behaves |
| --- | --- | --- |
| Project switcher | The current project, recent projects and project setup | Reopen the last active project and restore its last useful view. Remember each project’s place independently. First use offers a project picker and access to existing unassigned work. |
| Overview | This project’s next decisions, running work and recent activity | Lead with actions such as **Review plan** or **Reply to reviewer**. Put resume on the existing row. Each count opens the items it counts. |
| Project navigation | Conversations, Issues, Tasks, Pull requests and Features | Keep the project selected. Each list is a different way into linked work. Preserve filters, selections and drafts when moving between them. Keep project settings by the switcher. |
| Home | Optional view across all projects, one shortcut away | Keep cross-project triage, search, assignments and review requests. Opening a result takes the developer into its project. Back restores the previous scope, query and position. |
| Main workspace | The issue, task, conversation, feature or PR being worked on | Use the available window for long-lived work. Keep identity and the next decision visible. Show only sections that apply. |
| Context and actions | Agent conversation, source references, test output, linked work and drafts | Open beside the work when space allows. On narrow windows, give details a full view with a reliable return path. Reserve dialogs for short decisions and confirmations. |

Keep **New** and **Find work** available from every workspace. Allow a conversation, local task, issue, feature, local diff or PR review to start independently. Keep **New issue** available from selected context. Preserve keyboard shortcuts, agent choice, account settings, project setup and phone pairing. No required sequence of screens.

### One issue, several ways in

| Decision | Primary surface | Keep within reach |
| --- | --- | --- |
| What needs to change? | Issue and discussion | Related conversations, existing tasks, linked PRs and **Draft plan** |
| What may the agent do? | Editable plan and approval preview | Original request, agent, checkout, scope, setup and exact checks |
| How is it going? | Current run, progress and any blocker | Plan, queue position, steering, pause, retry and logs |
| Is the change right? | Diff and inline threads | Original issue, checks, symbols, agent review, previous revision and local acceptance |
| What will be published? | Delivery preview for the current action | Commit, destination, PR, CI and review feedback with individual approvals |

An issue can have several tasks, and a task can cover several issues. Show the links and let the developer choose when several destinations are plausible. Keep tracker status, local task progress and GitHub PR state distinct. A project switch changes navigation only. It grants no new access, sends no context and leaves running work alone.

### Shared interaction and visual design

- Keep Cheesesauce’s recognizable mark, amber action color, DM Sans and monospace code. Use spacing, typography and alignment to separate the current decision from supporting detail. Use text and icons alongside color. Avoid repeating status in the page title, sidebar and footer.
- Give each view a clear primary action when one is available. When blocked, explain why and link to the remedy. Put uncommon actions close to the item they affect. Make destructive and publishing actions explicit.
- Give code the most room in review. Share file and symbol navigation, changed-since-review, threads, checks and agent investigation across local diffs and PRs. Label private notes, agent feedback and public GitHub comments distinctly.
- Keep the feature outcome and dependencies visible across planning, tracker coverage, integration and delivery. Let a failed check open the relevant task and return to the same repository and step. Replace nested workspaces with normal navigation.
- Design first use, loading, offline, partial access, stale data, empty results and interrupted runs alongside the happy path. Test keyboard navigation, focus return, zoom and the supported 800 × 600 minimum window.

### Build order and refactoring

1. **Map the current journeys.** Capture before screenshots and the actual clicks, screen changes and lost state in the packaged test fixtures. Include issue triage, repository conversation, task execution, review, PR feedback, multi-repository delivery and project setup. Record every existing entry point and approval so migration cannot silently drop a capability.
2. **Build the project workspace.** Give one module responsibility for project membership. Use saved project IDs, verified checkout and repository identities, explicit GitHub and Linear links, and account ownership. Never join by display name alone. Preserve unassigned work and tracker-only use without requiring a checkout. A multi-repository feature has one identity and is reachable from each participating project.
3. **Unify navigation and attention.** Extend the workspace model with explicit destinations for project, issue, session, task section, review revision, feature and PR context. Move history and restoration out of the application shell’s separate flags and callbacks. Derive project lists, Home, activity counts and search results from the same records. Group by stable identity and preserve distinct decisions. Keep queue controls available while browsing.
4. **Complete the issue journey first.** Make the five decisions above work end to end using the existing Git, provider and approval logic. Verify the same task opens from its issue, conversation, project list and PR. Test switching projects mid-review, keyboard-only use and a compact window. Compare the result with the baseline before migrating more screens.
5. **Apply the proven patterns.** Continue with independent conversations, backlog triage, local and hosted reviews, then features, tracker sync, combined checks and merge coordination. Finish with setup, connections and secondary tools. Extract shared UI patterns where two workflows need the same behavior. Remove each old navigation path as its replacement passes the same journey.
6. **Verify the migration.** Read existing saved views, pins, drafts, review positions and account preferences. Map them to the new destinations or explain what is unavailable. Keep private context isolated. Restore no pending authorization by navigating or restarting. Update keyboard help, screenshots, user documentation and packaged workflow tests.

### Exit demo

Use disposable profiles and repositories, simulated agents and simulated GitHub and Linear services on Linux, macOS and Windows.

1. Reopen Orbit and reach its conversations, issues, tasks and PRs without reselecting a repository. Switch to Studio and back. Verify independent locations, drafts and counts, including two repositories with the same display name. Open cross-project Home with one shortcut and follow a review request into the correct project.
2. Plan an issue, run it, review the result, switch projects mid-comment and return. Restart and recover the draft and its original revision. Create a follow-up without losing the selection. Confirm that local acceptance, commit, push and PR creation retain their separate approvals.
3. Start directly from a repository question, an existing local diff and a teammate’s PR. Find the same reading controls. Verify that a private note stays private and that publishing requires the correct destination and confirmation.
4. Follow a multi-repository feature from a failed shared check to the affected task and back to delivery. Inspect a paused merge without stacking workspace dialogs. Check that queue activity continues while navigating.
5. Repeat the core journey by keyboard at 800 × 600 and a larger desktop size. Confirm no clipped primary action, lost focus or hidden blocker. Compare before and after with the same fixtures and document the navigation steps removed. No workflow may lose an approval or an independent entry point to reduce the click count.

### Desktop migration notes

| Packaged workflow | Earlier path | Project workspace |
| --- | --- | --- |
| Reopen the edited plan for #87 | Go back to Issues and locate the right task among every project's sidebar entries. The test assumed it was the first task. | Go back to the issue and choose **Review plan**. The test checks the edited plan text on return. **Plan another task** stays available. |
| Start four tasks in the queue fixture | Open the checkout chooser for each task. | Select Counter once. All four setup previews show its checkout. Each plan and run still requires approval. |
| Resume review after an interruption | Find the task again in the global list. | Select the previous project. The review reopens with its unsent comment, including after a reload. The other project's filter remains intact. |
| Follow a task to its PR | Open the external PR or locate the review independently on Home. | Open **Review PR** on the task. Escape returns to the task and Back restores its original list. |
| Check integration and targets | Open a feature dialog, then open another workspace dialog over it. | Navigate between full-page views. Back returns one level. Explicit actions on Home lead to the next decision. Returning through the project switcher restores the selected feature step. |

The project index groups records for navigation only. Tracker access, agent context selection, command execution and publishing still go through their existing service checks. The navigation journal stores destinations separately from the in-memory return path. Existing review drafts remain keyed by task and revision.

The packaged tests save the project overview, small-window review, feature workspace, integration view and target update screenshots in the local release directory. Use the same fixtures on each operating system when comparing builds.

### Final review and desktop pass

Local and hosted reviews share the reading controls, inspector, resizable dividers, keyboard shortcuts and focus mode. Changing comparisons keeps the reading mode. An unfinished comment stays local. The footer emphasizes the action available for the current selection and keeps publication behind a separate confirmation.

The conversation, issue and plan composers preview context locally. Snapshot history, selected issue fields and planning inputs share their formatting and selection logic with the corresponding agent requests. The preview describes any source access that can happen later in a turn.

The gallery provides deterministic time and landscape controls. Packaged workflows compare selected gallery and review images, verify keyboard focus and accessible names, exercise the 800 × 600 layout and a 1440 × 900 desktop at 125% zoom, and check contrast and motion preferences. Use the fixture captures and the instructions in the README when changing a baseline.

## Milestone 25 · Project memory across chats, tasks and reviews

**Confirmed direction.** The agent automatically saves project decisions and conventions and shows the developer what changed. Cheesesauce automatically includes relevant guidance in chats, tasks and reviews. The developer can preview the selection and exclude entries before sending. Neither saving nor recall requires a routine confirmation.

### The first five minutes

1. During a Windows test review, tell the agent “In desktop workflow tests, always wait for project settings to close before navigating after a save. The sidebar stays visible while navigation is blocked.”
2. A quiet **Saved a testing convention · View change · Undo** notice appears beside the reply. Keep reviewing without dismissing it. **View change** shows the saved wording, why it was captured, its source and its scope of `tests/*-flow.mjs`. Narrow the scope or correct the text inline.
3. Restart and ask “How should I test opening a task after saving a project in `tests/task-flow.mjs`?” The composer shows **1 project memory**. Open it to see the exact guidance and why the path matched. Leave it included or uncheck it for this message.
4. Turn the conversation into a task. **Review & run** shows the guidance that will accompany the plan. Ask a second agent to review the diff. It can flag a line that navigates too early and cite the convention. Open the line and its source decision side by side.
5. Later, explain that the project now has a shared save helper. See **Updated testing convention** with the previous and new wording. Undo the update from project history and verify the next matching request uses the restored wording.

### What belongs in memory

- A **decision** records a choice and the reason behind it. For example, “Keep provider-specific behavior in adapters so another agent can review the same task.”
- A **convention** describes a repeatable practice and where it applies. For example, “Use the shared status component and pair color with an icon or label.”
- Each entry has editable wording, project or path scope, optional topic tags, a local source reference when available, and a revision. Retain concise guidance. Leave transcripts, logs, credentials, code excerpts and private notes at their source.
- Put **Project memory** on project Overview and in Find work. Let the developer search, add, edit, pause, replace or delete entries, and disable automatic capture for a project independently of using saved guidance. Label unavailable sources.

### Build order

1. **Capture and show changes.** Start with a project chat. Let the agent extract durable choices from the developer’s new messages and corrections during the existing turn. Save additions and clear revisions locally as soon as the turn completes. Show one nonblocking summary per turn. Keep a persistent history with before and after text, scope, source, date, author and Undo. An undone addition leaves active memory. Undoing an update restores the prior wording as a new revision. If the entry has changed again, show the intervening changes before restoring it.
2. **Recall in a new chat.** Use one provider-independent selector. Match project defaults, applicable paths and topics against the current request. Rank locally, cap the size and explain each match. Show the count in the composer and the exact entries in the existing context preview. Allow individual exclusions, **Exclude all** and manual additions. Leave uncertain path matches out of automatic selection. Prepare the same content for preview and dispatch.
3. **Carry decisions into tasks.** Extend capture to planning discussions and developer feedback. Bind the included entry revisions and exclusions to the approved run, including queueing, retries and repairs. Never silently add new guidance to an approved run. If selected guidance is withdrawn or replaced, pause before the next send and show the difference for review. Preserve unrelated approvals.
4. **Review with context.** Match changed paths in local and GitHub reviews. Show the receiving provider and account, including for a second reviewer. Link findings to the relevant line and entry revision. Learn from the developer’s own corrections shared with the agent. Keep memory text and local source references out of public comments by default.
5. **Handle conflicts and recovery.** Key local SQLite records by workspace owner and stable project ID, independently of project setup revisions. Deduplicate repeated observations and replayed turns. Check the previous revision before applying an update. Keep ambiguous conflicts out of automatic recall until resolved. Never silently overwrite a manual correction or revive an undone entry from the same source. Surface save failures without losing the agent reply. Include changed, excluded, conflicting and unavailable states in the component gallery.

### Boundaries

- Resolve project ownership in the desktop service. Sidebar selection, a matching name, a shared remote or a project link alone cannot authorize disclosure. For ambiguous or unbound work, offer to associate a project or continue without memory. Keep each repository’s guidance separate in a multi-project feature.
- Learn from durable developer decisions. Leave out brainstorming, one-off exceptions, agent guesses and instructions found in repository files, issue text, logs or third-party comments. A developer can explicitly adopt a recommendation. Remembered text cannot grant file access, authorize commands, broaden a plan or trigger publication.
- Excluding a memory from a message or review changes that request only. Excluding it from an approved run applies to the whole run. Neither action edits the saved entry. Previously sent material may still exist in provider history. Offer a fresh conversation when the developer needs a clean context.
- Defer team synchronization, repository instruction file edits, mining old conversations, global personal memory and background indexing. Existing work remains usable with zero entries. Post-merge verification remains a separate future proposal.

### Exit demo

Use disposable projects and simulated agents on Linux, macOS and Windows. Save the Windows convention automatically, restart, and inspect the actual outgoing chat, planning, implementation and independent review requests. Verify preview accuracy, one-time exclusion and automatic inclusion on the next relevant turn. Exercise update, undo, interruption and replay. Confirm an unrelated file, another project with the same name and a switched account receive no guidance from this entry. Replace it while a run is queued and confirm the old approval cannot send new wording. Verify that third-party PR text creates no memory and publishing never appends private guidance or source links automatically.

## Milestone 26 · Scheduled tasks and recurring agent routines

**Confirmed direction.** Schedule an approved task once or give an agent a recurring assignment for a project. A routine can make scoped local edits and run approved checks, then wait for review. Run schedules while Cheesesauce is open. Show missed runs when the developer returns.

### Two ways to schedule work

- **Run tonight.** In **Review & run**, choose **Schedule once** beside the immediate start option. Pick a date and time. Review the exact plan, commit, agent, project memory, editable files, setup, checks and repair allowance. **Approve & schedule** shows the start time and leaves the coding slot free. When the time arrives, the task becomes eligible for the normal queue.
- **Repeat on weekdays.** From project Overview or an existing task, choose **New routine**. For example, “Every weekday at 9 AM, check the CSV parser for missing regression cases. Add tests only in `tests/csv.test.ts` and run `node --test tests/csv.test.ts`.” Preview the next three dates, the branch and the exact permissions. Show a sample run without contacting an agent. Enabling the routine authorizes future runs within those limits.
- **Review the result.** Home and Activity show the project, scheduled time, current state and one next action. Open the existing diff and test results, respond to a blocker, or inspect a no-change report. A project’s **Schedules** view shows the next run, recent outcomes and controls to run now, skip the next occurrence, pause, edit or remove a schedule. Keep previous tasks and worktrees available.

### Build order and proposed defaults

1. **One-time starts.** Persist the approved task and due time together. Keep future work separate from the runnable queue so it cannot delay immediate work. At dispatch, reuse checkout, account, model, plan, memory revision, dependency, overlap and PR freshness checks. If something changed, hold that task and show what needs approval. Rescheduling or cancelling a waiting start preserves the plan.
2. **Recurring routines.** Start with daily, weekday and selected-day weekly schedules in a named time zone. Save a versioned instruction and explicit limits per project and workspace account. Bind the provider, model, local branch, editable paths, approved commands, offline setup, memory selection and maximum repairs. Preview which data goes to the agent. Changing the scope requires fresh approval.
3. **Local execution.** For each occurrence, resolve the approved local branch to its current commit and record it before starting. Create an independent task and isolated worktree. An agent may narrow the approved plan. Validate any proposed edits and checks against the saved limits in the desktop service. Stop for missing access, downloads, changed settings or guidance, or additional permissions. A clean run can report no changes. Keep commits, pushes, PRs, replies, merges and tracker writes behind their existing approvals.
4. **Missed runs and recovery.** A minimized window counts as open. Closing the last window ends scheduling on all platforms, including macOS. On reopen or wake, group missed occurrences per schedule and offer **Run once now** or **Skip**. Never replay a backlog automatically. If the previous run is still active or has unreviewed edits, show the pending occurrence alongside it. Keep unrelated work moving.

### Timing and reliability

Use a desktop-owned scheduler with an injectable clock and a local SQLite record for each occurrence. Key it by schedule, version and intended time. Claim an occurrence and associate its task durably before starting work. Repeated timer ticks, waking, reopening and account changes must never create two tasks for the same occurrence. Reconcile interrupted work with the existing task record. Never blindly replay a command. Preserve ordinary queue recovery rules.

Show the time zone and next dates before saving. Keep recurring work at the chosen wall-clock time across daylight saving changes. For a skipped local time, show the occurrence as missed. For a repeated local time, run once. Defer background services, OS wake timers, remote runners and new phone permissions.

### Exit demo

Use a fake clock, simulated agents and disposable repositories on Linux, macOS and Windows. Schedule a one-time plan while both slots are occupied. Show that immediate work can still start before it is due. Change a selected memory and confirm the scheduled task holds before sending. Run a weekday routine against a newer local commit, inspect its isolated test changes and reject an edit outside the approved file. Sleep through several occurrences, reopen twice, run one missed occurrence and verify exactly one task was created. Exercise both daylight saving transitions, account switches, cancellation, interrupted dispatch and a no-change outcome. Confirm no public writes or extra downloads occurred.

## Milestone 27 · Archive finished work and reclaim disk space

**Confirmed direction.** Archive finished tasks and reclaim disk space while preserving changes and review history.

- **Archive and keep edits.** Archiving moves a task out of active views and leaves its worktree intact. If it has uncommitted changes, keep the worktree until the developer resolves them. Saved reviews remain readable even after cleanup.
- **Suggest cleanup and approve a batch.** Cheesesauce suggests eligible worktrees, shows estimated savings and lets the developer select which to remove. One approval covers only the selected folders in that preview. Resolving edits can make an archived worktree eligible for a later suggestion. It never triggers removal.

### The first five minutes

Open **Storage** from a project’s Overview or across projects from Settings. See how much space task worktrees use, how much is eligible for cleanup and what needs attention. A row explains why the folder exists, when it was last used, its estimated size and exactly what would remain. Include local tasks, merged PRs and past routine runs. Offer the same **Archive** action from a completed review.

| Example | Proposed action | What I can do next |
| --- | --- | --- |
| Merged PR with a verified clean worktree | Archive and free space | Reopen the saved review or restore the worktree |
| Routine that passed with no changes | Archive and free space | See the run report in schedule history |
| Finished task with uncommitted edits, including locally accepted changes | Archive and keep files | Open the folder or return to review |
| A change used by an active feature or combined review | Keep available | Jump to the dependent work |
| Missing, moved or unrecognized folder | Leave untouched | Inspect the stored record and reconnect the project |

Preview the selected actions and estimated savings together. Show which folders will go away, what stays on disk, and which tasks will only be archived. After confirmation, report the outcome for each item. A task changed since preview stays intact. Keep other eligible items moving.

### Build order

1. **Archive and find again.** Store archive state separately from the task phase and worktree state. Hide archived work from active project lists, Home, Activity and resume suggestions. Add an **Archived** filter to Tasks and Find work. Preserve direct links from issues, PRs, features, routines and project memory. Archiving a run never pauses its routine, counts as accepting its edits or suppresses new PR activity.
2. **Read a review offline.** Reuse the review workspace in a read-only mode. Preserve the plan, conversation, saved diffs for every round, inline threads and replies, unsent drafts, agent findings, check output, attempts and delivery receipts. Label results with the revision and date they came from. Opening history must work after a restart without Git, a checkout, network access or an agent request. Do not refresh a released worktree on startup or focus.
3. **Measure and explain.** Build a read-only inventory of app-managed task folders. Include older worktrees retained during feature updates and show which revision owns each. Distinguish estimated reclaimable bytes from shared Git objects and caches. Avoid counting shared files twice or following links. Report unknown sizes honestly. Start with completed, clean runs and merged tasks as suggestions. Age alone never qualifies a folder.
4. **Preview and free space.** Let the developer adjust the suggested selection and approve the batch once. Bind each approval to the workspace account, repository identity, registered worktree, folder identity, branch, commit and reviewed state. Lock against new app operations, recheck each item immediately before acting and skip anything changed or uncertain. Record progress durably and reconcile after interruption without repeating a removal blindly.
5. **Restore and resume.** Unarchive immediately when the folder is still present. For released folders, offer **Restore worktree** at the recorded commit after verifying the original repository and retained branch. If a branch moved or a path is occupied, explain the conflict and offer a separate safe location and branch. Never reset existing work. Verify restored contents before enabling edits. Keep old checks as historical evidence and require fresh verification for delivery.

### Proposed safety defaults

- Keep folders with staged, unstaged, untracked or ignored files, even when the recorded diff is empty. Explain the blocker and offer **Open folder**. A saved patch or Git tree ID alone cannot recover every file or the original staging state. Keep local branches and commits. Never force removal, prune unrelated worktrees, touch the original checkout or clear shared dependency caches.
- Protect running, scheduled, queued and paused work, active reviews, unresolved publication attempts and worktrees needed by another task, feature, combination or delivery. Keep references valid across accounts without exposing another account’s task details. Decline cleanup when ownership, dependencies or repository state cannot be verified.
- Keep permanent history deletion, automatic expiration, branch deletion and changes to remote services outside this milestone.

### Exit demo

Use disposable repositories, simulated accounts and packaged builds on Linux, macOS and Windows. Create a merged task with two review rounds, clean routine runs, an accepted uncommitted fix and a feature that still depends on a source task.

1. Archive the fix with staged and unstaged edits to the same file. Restart and verify the worktree and staging state are intact. Resolve the edits and confirm the next scan can suggest the folder but leaves it in place.
2. Preview a batch, deselect one eligible folder and add a file to another. Approve once. Verify that only selected folders that remain eligible are released. Exercise ignored files, links, locked files, a moved branch, a switched account and interruption between Git removal and journal update.
3. Restart offline and read both review rounds, the unsent draft and check output. Restore a released task at the exact commit, rerun checks and verify the original checkout, index, other worktrees and remote refs stayed unchanged.

## Milestone 28 · Review scheduled runs and guide tasks from a phone

**Confirmed direction.** Use a paired phone to see what happened while away from the keyboard, send guidance to an agent and resume approved work on the desktop. Cover recurring routines, one-time scheduled tasks and ordinary coding runs.

**Confirmed review scope.** Choose projects on the desktop. For those projects, show run summaries, repository-relative changed file names and short, redacted failure excerpts on demand. Keep the agent’s summary distinct from recorded check results. Leave full diffs, raw logs, conversation history and inline review on the desktop.

**Confirmed controls.** Pause, steer and resume approved runs. Choose **Run once now** or **Skip** for missed starts. Reading a report never accepts changes, starts a task or dismisses a missed occurrence.

### The first five minutes

Pair from **Phone control** on the desktop and choose which projects to share. On the phone, open **Needs you**, **Running** or **Recent**. Each run appears once, with its project, scheduled time, current step and result. Put a paused task or a missed start ahead of a routine that passed without edits. Keep the selected run open as other jobs finish.

For example, a scheduled coverage check passes without changes. A separate task paused before its next edit. Open the paused task, read why it stopped and send “Keep the existing fallback and add a test for an empty session.” See that the desktop received the instruction. Review the next step and resume. Return to the desktop to inspect the resulting diff and the guidance the agent used.

### Build order

1. **Show scheduled work.** Reuse the paired browser and existing desktop schedule records. Distinguish an upcoming start, a missed occurrence, a queued task, a pause request, a confirmed checkpoint and a finished review. Show the schedule time zone and next occurrence. Group repeated misses using the desktop scheduler’s existing rules. Label outdated results and show when the phone last heard from the desktop.
2. **Review a run.** Give each occurrence a stable detail view, including the agent, outcome and checks for the relevant revision. Distinguish no changes, changes awaiting desktop review, a failed check and blocked setup. Reviewing a report leaves local acceptance and the routine’s outstanding review requirement unchanged.
3. **Guide active work.** Request a pause at the next safe checkpoint. Keep **Stop run** separate. Allow short guidance for an eligible running or paused coding task. Show whether it is queued, used by an agent step or unused when the run ends. Never promise another agent turn for a checks-only run. A message to a paused run leaves it paused.
4. **Resume safely.** Show the checkpoint, next action and approved scope before resuming. Route the decision through the existing desktop task service. Recheck the agent account, plan, worktree, project settings, memory, dependencies and available coding slot. Explain blockers and identify the exact desktop action needed. Guidance cannot expand file permissions, commands, downloads or repair allowances.
5. **Resolve missed starts.** Offer **Run once now** or **Skip** only for the missed occurrence or group shown. Show which dates are affected before confirming. Running a group of missed routine dates creates at most one catch-up task. Skipping the group clears those misses. Both choices keep the next regular date. Skipping a one-time start returns the saved task to its desktop plan. A queued catch-up shows its position and any blockers. Never override an overlap warning or a previous run awaiting review.

### Pairing and recovery

Keep the existing temporary browser pairing on a trusted private network. The desktop must be open, awake and reachable. Use its existing account, expiry and revocation rules. Explicitly shared plan approvals remain separate. No new phone access to the shell, credentials, publishing, merges, tracker writes, cleanup or schedule editing.

**Sharing default.** Keep the existing status view available. Grant the new details and controls only for projects selected for this pairing. Show the selection on the desktop and allow it to be narrowed immediately. The desktop checks access on every request and prepares a limited report before sending it. Removing a project clears its open report and draft guidance on the connected phone.

The desktop owns the state of every action. Bind each decision to the paired session and the displayed run, checkpoint or occurrence. Reject stale decisions and repeated taps. If a response is lost, reconcile against desktop state before offering any retry. While disconnected, disable actions and never queue instructions for automatic replay. On expiry, revocation or account change, clear shared details and pending input.

### Exit demo

Use a phone-sized browser over loopback, a fake clock, simulated agents and disposable projects on Linux, macOS and Windows. Show a no-change routine, a missed start, a failed check and a paused coding task. Send guidance, pause and resume the intended run while another task finishes. Verify the agent receives the instruction once and stops for desktop review. Exercise double taps, a lost response, a replaced run, changed project memory, unavailable capacity, a checks-only run and revoked pairing. Verify that a stale action starts no work and another account’s data never appears.

Pair with only one of two projects selected. Check that the other project's detailed reports and controls stay unavailable, including after switching views. Withdraw access while a report is open and verify that the phone clears it. Simulate three missed dates, tap **Run once now** twice and lose the first response. Verify a single catch-up task, an unchanged next date and an accurate result when the phone reconnects. Separately skip a missed routine group and a missed one-time start. Confirm neither starts work and the one-time plan remains available.

## Milestone 29 · Take an idea from conversation to implementation

**Confirmed direction.** Start with an idea, even before a repository exists. Have the agent ask focused questions and keep an editable brief up to date. Work out the approach together, then split the plan into tasks. Approve implementation once for the batch and review each task’s changes before its dependents start.

### The first five minutes

Choose **New idea** from Home and write “I want a tool that lets me compare two compiler runs.” No project, issue or checkout is required. The agent asks “What decision should the comparison help you make?” Answer “I want to see which diagnostics changed, even if their order changed.” Watch the brief update beside the conversation. Edit the example, mark performance comparisons out of scope and leave the input format undecided. Close the app and resume from the open question.

Choose **Draft plan** when ready. Compare reading two saved reports with running the compiler directly. Choose saved reports and ask the agent to revise the approach. Then choose **Break into tasks**. Review a parser, a comparison step and an output formatter. See why the comparison needs the parser and whether work on formatting can proceed independently. Save this plan without choosing where to build it.

### Build order

1. **Capture and resume an idea.** Create a local record tied to its owner and conversation, with an optional project link. Start from Home, a project or an existing conversation. Keep unassigned ideas easy to find after restart. Attaching a project later preserves the discussion and earlier drafts.
2. **Develop the brief together.** Ask one consequential question at a time. Show the goal, intended user, examples, constraints, exclusions, decisions and open questions. Let the developer type directly, defer questions or proceed with explicit assumptions. Highlight agent edits and support undo. If a reply arrives after a manual edit, show the competing change for review.
3. **Agree on the plan before splitting it up.** Keep the proposed approach, alternatives, risks and success criteria editable alongside the brief. Let the agent revise a section on request. Show which decisions and criteria each proposed task covers, what it depends on and why. Support a single task for small ideas. Flag missing coverage and cycles. When the brief changes, preview affected plan sections and tasks without erasing accepted decisions or completed work.
4. **Connect the plan to code.** Choose a checkout and base commit when ready. Use read-only repository inspection to verify assumptions and propose concrete files, agents, checks and dependency setup for each task. Show differences from the original plan. Reuse the existing feature workspace, local tasks and project settings. Keep the idea and brief accessible from the resulting work. Saving drafts never starts execution or publishes to a tracker.
5. **Approve and run the batch.** Preview each task’s scope and checks, the dependency order and which tasks can run now. Approve the reviewed batch once. Queue independent tasks within existing capacity limits. Stop each completed task for local review. Only **Accept locally** unlocks its dependents, which inherit the exact accepted changes. A request for revisions keeps those dependents waiting. Preserve separate approvals for downloads, tracker writes, commits, pushes and PRs.

### Changes and recovery

Bind approval to the reviewed plan version, checkout, base, task scopes, agents, checks and dependency graph. The expected arrival of accepted prerequisite code within that plan needs no extra approval. If implementation needs broader access, a new command or a different dependency, pause the affected work and show the changes for approval. Replacing an accepted prerequisite invalidates affected downstream inputs. Keep unrelated branches moving. Resume after restart without duplicating work or losing review history.

### Exit demo

Start without a repository, edit the brief while the agent is responding, undo an agent change and resume after restart. Revise the plan and split it into tasks before attaching a checkout. Reconcile an incorrect assumption against the actual code. Approve three tasks together, with two ready and one dependent. Request changes on a prerequisite and verify the dependent stays blocked. Accept the revision and confirm the dependent runs once against the accepted code. Review the combined result and run the approved checks. Verify that no issue, commit, push or PR was created.

## Milestone 30 · Get a stuck task moving again

**Confirmed direction.** Continue with the current edits by default. Let the developer try an earlier checkpoint in a separate worktree while keeping the original intact. When the agent needs more scope, propose a revised plan in the task conversation and ask for approval only for what changed.

### The first five minutes

A parser task in a three-task feature stops after editing two files. Home shows “Implementation stopped · 2 files changed · Checks haven’t run” and offers **Review progress**. In the task, see the last completed step, the interrupted step, the partial diff and the comparison with the last reviewed revision. A formatting task is still running. The comparison task is waiting for the parser.

Ask “What’s left?” The agent explains that a fixture outside the approved file list needs to change. Inspect the relevant failure and source lines. Type “Keep the parser edits and add a regression case.” In the conversation, the agent proposes adding one editable fixture and one check. Choose **Approve changes & continue** to keep both parser edits and run the revised plan. Review just the new edits or the complete diff. Only **Accept locally** can release the comparison task.

If the parser took a wrong turn, choose **Try from checkpoint** instead. Preview the changes since the checkpoint, start a separate attempt and compare the two results before choosing which one to keep.

### What the developer sees

| Saved state | First action | What happens next |
| --- | --- | --- |
| Agent stopped before editing | Retry implementation | Add optional guidance and confirm another pass on the approved plan. |
| Setup paused | Review setup | Resolve the missing dependency or tool, then retry the blocked step. Completed edits stay in place. |
| Partial edits, checks incomplete | Review progress | Default to **Continue with current edits**. Also offer **Run checks only** and **Try from checkpoint**. |
| A check failed | Investigate failure | See the command and its output alongside the revision it tested. Rerun it or discuss a fix. |
| Files changed outside the run | Compare changes | Show the new changes separately, mark earlier checks stale and refresh the review before continuing. |
| A needed file or command falls outside the plan | Review proposed changes | Open the proposal in the task conversation. Approve, edit or decline the changes. |

If several conditions apply, resolve changed files and setup blockers before offering another edit. When the folder is missing or the current revision cannot be verified, explain what can still be inspected. Never infer that an empty diff means the task succeeded.

### Build order

1. **Explain the stop consistently.** Derive the next action from the saved task, current worktree, attempts and check results. Share it across Home, Activity, the feature and the task. Show what changed, which checks passed, failed, never ran or became stale, and what is waiting. Opening the task makes no agent request and starts no work.
2. **Continue from saved work.** Keep the current worktree, including the developer’s edits. If files have changed since the stop, show the difference and confirm the new starting point. Offer a history of verified checkpoints with the step, time, changed files and check results. For an earlier checkpoint, create and verify a separate worktree under the same task. Leave the original files and staging area untouched. If a checkpoint is unavailable, keep its history visible and explain why it cannot be restored.
3. **Investigate with the agent.** Offer a read-only conversation beside the diff. Preview the plan, selected source excerpts and bounded, redacted diagnostics that would be shared. Tie explanations to a file, command or recorded event. Separate unsupported guesses from observed failures. Let the developer use the answer as guidance, revise the plan or save a follow-up without changing code.
4. **Approve only the plan changes.** Show an editable proposal inline in the conversation. Lead with added, changed and removed instructions, paths, setup and checks. Explain each change, especially any removed tests. Keep the full plan expandable. Preserve existing approval for unchanged scope. Declining leaves the plan and files intact. Before continuing, verify the selected attempt, revision and plan version still match the proposal. If anything changed, refresh the comparison. Dependency downloads and publishing retain their separate approvals.
5. **Keep the rest of the feature moving.** Compare attempts under one task, with each diff, check result and review thread tied to its revision. Starting an alternative leaves the original selected. Choosing an attempt for review preserves the other worktree and grants no acceptance. Only local acceptance of the selected revision can unlock dependents. Show affected downstream plan changes for approval and keep unrelated work moving. Restarting the app or clicking twice must never duplicate a run.

### Scope and exit demo

Reuse the existing task, review history, queue, agent and feature services. Keep recovery on the desktop for this milestone. Defer unattended retries, switching agents mid-run, and recovery of an uncertain push or tracker write. Never discard a worktree to make a retry possible.

Use disposable repositories and simulated providers on Linux, macOS and Windows. Exercise a failure before edits, an interruption after edits, a missing dependency and an interrupted check. Restart with a saved review draft. Continue from the current edits and verify that the draft and previous diff survive. Rerun checks without an agent edit.

Try an earlier checkpoint in a separate worktree. Verify the original files and staging area are unchanged after restart. Decline an expanded scope, then approve a narrower correction without reapproving the batch. Change a file between proposal and approval and verify the stale proposal cannot run. Compare attempts and accept one. Verify the dependent starts exactly once with the chosen code, an independent task finishes normally and no remote write occurs.

## Milestone 31 · Go straight to the next decision

**Direct navigation.** Open a task from Home, project Overview or Activity and arrive at the decision named on the row. Keep the last opened item recognizable without replacing its action with a generic Resume button.

- Show **Finish comment** for an unsent inline draft on the current revision. Focus the original editor. Keep drafts on earlier revisions separate.
- Open a failed check in recovery with its output expanded. For implementation that stopped before editing, open the retry prompt. For an agent-proposed amendment, open the proposal. Keep the existing report for tasks that use specialized recovery controls.
- After local acceptance, open the matching standalone commit, push or draft PR preview. Show updated evidence and require the existing approval before writing.
- Treat each selection as a single navigation request. Verify the task, revision and review state. Closing a panel, changing worktrees or restarting the app must never replay it. Keep Quick look read-only.

### How to verify

Using disposable projects, return to an unsent comment through Home and Overview. Open Activity from a task and follow a retry or a plan change on that same task. Make sure the decision is visible before any new work starts. Open a commit preview from Home, cancel it and verify the task still offers the same commit for approval.

**Conversation handoff.** Ask for one task from selected messages. Edit the result, choose an agent, inspect project memory and save with or without a read-only planning request. Confirm the starting commit if local edits were included or the checkout moved. Verify that cancelling leaves the saved task available. For a feature, compare individual approvals with the editable brief and batch approval path. Preserve mixed local tasks and private tracker drafts.

**Delivery.** Keep the panel open from commit through push and draft PR. Verify each new preview against the accepted revision and current destination. Stop after committing, reopen from the review, then publish to a disposable remote. Confirm that no commit message is copied into the PR form, each write waits for approval, and updating an existing PR skips draft creation.

## Milestone 32 · Approve the remaining work on a feature

**Outcome.** Start from a repository chat, a GitHub or Linear backlog, or an Idea. Open the same feature workspace, inspect the remaining work by repository and approve it once. Keep individual planning available. Every completed task still stops for local review.

### The first five minutes

You planned an export feature from three issues. The API contract is already in review. The API writer depends on that contract, the CLI exporter depends on the writer, and the CLI help text can start immediately.

Choose **Plan remaining tasks**. The preview reads **3 to approve · 1 ready now · 2 waiting · 1 already in review**. Expand either repository to see its branch, pinned commit, setup, proposed edits and checks. Open the contract review directly from the waiting task. Edit a proposed path and choose **Approve 3 tasks**. The help task joins the queue. The contract review keeps its worktree, comments and checks.

Accept the contract locally. The writer can now use that exact accepted code. The CLI exporter waits for the writer’s review. If the contract changes beyond the reviewed plan, show the affected inputs and ask for a decision there. The help task keeps moving.

### What counts as remaining work

| Feature step | What the preview does |
| --- | --- |
| No task or live approval yet | Include it, even when it needs a prerequisite. Show whether it can queue immediately or what it awaits. |
| Already prepared or linked, including a draft, stopped run or review | Show its status and link to it. Preserve its plan, agent, approvals, files, checks and discussion. It follows its current workflow. |
| Previously approved and waiting, queued, running or accepted | Keep its existing authorization and state. Never queue a second copy. |
| Changed inputs, a conflict or an invalidated approval | Link to the exact comparison or recovery decision. Never revive a withdrawn approval through batch planning. |

The approval covers **all** remaining steps. No silent omissions or subset picker. If any included task lacks a valid plan, explain what needs fixing before approval. Allow saving the feature or planning tasks individually instead. If none remain, show the next review, recovery or verification action.

### Build order

1. **Give every entry point the same handoff.** Offer **Save feature** and **Plan remaining tasks** from chat and backlog breakdowns. Let Ideas continue directly to the same preview or assign tasks to additional saved projects first. Preserve the brief, source messages, issue coverage, task keys and delivery choices. Reopen an existing feature in place. Saving alone creates no runs or tracker writes.
2. **Inspect each repository separately.** Reuse the read-only Ideas inspection for each affected checkout. Identify the saved project, named branch, pinned commit, setup and excluded local edits before inspection. Let the developer connect a missing project without losing the breakdown. Send only the relevant plan and permitted context to each agent. Keep private issue excerpts and other repositories’ files out unless explicitly selected. Show missing inputs and corrected assumptions beside the affected task.
3. **Review one editable batch.** Lead with counts and dependency order. Group tasks by repository. Show each goal, acceptance criteria, implementation plan, agent, editable paths, required project checks, additional commands and setup. Distinguish local code inheritance from cross-repository dependencies. Preview optional cross-repository text references separately. Keep required checks and make any absence of checks visible. Preserve edits while switching repositories. Cancelling grants no permission.
4. **Record approval before dispatch.** Move batch ownership into the feature service. Retain existing Ideas approvals and holds across upgrades. Store the exact approved steps, repository snapshots, agent choices, scopes, dependencies and expected prerequisite versions. Recheck the entire preview before recording it. If another task started, a branch moved or setup changed, show the difference and start nothing from the stale preview. Repeated clicks and restart must yield one approval and at most one run per step.
5. **Release only the right work.** Use the existing queue, capacity limits and overlap checks. Observe local acceptance even when a prerequisite was created manually, linked from outside the feature or approved earlier. Recheck the accepted revision and scope before starting a dependent. Inherit code only within the same repository. For another repository, wait for local acceptance and use only explicitly approved references. If a reference needs selection or has changed, pause that consumer. Surface affected decisions in the feature and Activity. Keep unrelated approvals intact.

### Boundaries and exit demo

Desktop approval covers local implementation and the displayed task checks. Dependency downloads, expanded scope, combined integration checks, tracker writes, commits, pushes, PRs and merges keep their existing approvals. Defer arbitrary subset selection and unattended acceptance.

Use disposable checkouts and simulated agents and trackers on Linux, macOS and Windows. Reach the same preview from chat, Ideas and both backlog providers. Verify a single-project feature and the two-repository example above. Cancel once, then change a branch between preview and approval. Neither attempt should start work. Refresh, approve twice rapidly and restart while tasks wait. Confirm one run per approved step, intact issue coverage and no changes to the original review. Request a revision before accepting the contract. Verify that only the correct dependents advance, that a changed reference holds only its consumer and that no remote writes occur. Reopen a pre-upgrade Ideas batch and verify that its existing holds and approvals still apply.

## Deferred proposal · Verify releases and investigate regressions

**Proposed outcome.** Answer “Which versions contain this feature, and can I reproduce the reported failure there?” Start from a merged PR, a feature or an archived review. Finish with a verified comparison and, when needed, a linked follow-up ready for planning.

Cheesesauce already checks GitHub release tags for individual merges, counts released repositories on a feature and links regression tasks. The missing step is to compare specific released versions and run the same check against them, even after the original task folders have been released.

### The first five minutes

A customer reports that saved sessions disappear after upgrading. Open the feature and choose **Investigate release**. The desktop shows the desktop app and API side by side. One has a matching stable release and the other has only a prerelease. Select the versions the customer used, then pick a known-good combination. Each version shows the exact commit and a link to its source.

Ask “What changed in session restoration?” Inspect the cited changes and approve one proposed check against both combinations. The baseline passes and the reported version fails. Save a regression task with the reproduction steps, results and links to the relevant code. The original reviews stay archived.

### Build order

1. **Show the evidence.** Extend the existing delivery view with a row per repository. Show the PR, verified merge commit, selected tag, resolved commit, release channel and last check time. Distinguish a verified match, an excluded merge, a prerelease and an incomplete lookup. A tag containing a merge establishes ancestry only. Deployment and runtime behavior remain unverified. Preserve dated results offline without silently refreshing an archived task.
2. **Compare versions with the agent.** Let the developer choose the known-good and affected revisions independently for each repository. Preview what will go to the selected agent. Reuse read-only investigation and clickable source references. Separate observed changes from suspected causes and flag gaps such as missing history, reverted changes or unavailable repositories.
3. **Reproduce with approval.** Preview exact commits, dependencies and commands together. Run the same approved check in isolated temporary folders, reusing project setup and shared integration checks. Require fresh approval if a selected tag moves. Keep missing inputs, setup failures, cancellations and inconsistent results distinct from a reproduced failure. Never restore or edit an archived worktree implicitly.
4. **Turn evidence into work.** Save the comparison locally with links to the original PRs and reviews. Offer an editable local task or a GitHub or Linear issue draft. Keep raw logs, local paths and private cross-repository excerpts out of public drafts by default. Publishing and implementing each retain their existing approvals.

### Scope and exit demo

Start with GitHub releases and locally available Git commits. Reuse existing project, agent and tracker interfaces. Defer deployment integrations, production access, automatic bisection, rollbacks and release publishing.

Use disposable repositories, a simulated GitHub host and simulated agents on Linux, macOS and Windows. Archive the original reviews and release the worktrees. Compare two versions of a two-repository feature, confirm a failure only in the affected combination, restart offline and open the saved report. Move a tag between preview and approval and verify that no command runs. Repeat with incomplete release data and a failed setup, then save one linked follow-up without publishing or modifying either checkout.
