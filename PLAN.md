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

[Guided coding runs](README.md#guide-a-coding-run) now support optional npm setup, explicit download approval on a cache miss, bounded repairs, steering, checkpoint pause and resume, and per-attempt review. The task service owns execution and approval. The toolchain and agent adapters stay separate. Windows uses the elevated sandbox profile and retains its provisioning state. Native Windows and macOS verification of these changes is pending.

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

**Remote control boundaries** — Keep the desktop responsible for execution and credentials. Require authenticated, revocable device pairing and encrypted transport. Reject stale approvals against changed revisions. Keep raw shell access and the Codex server off the network.

## Backlog · A daily workspace

**What needs my attention, and where did I leave off?** Open Cheesesauce after a night away. One repository has a failed check, a second has a plan ready to review, and a Linear draft still needs a decision. Open the failure, inspect its output, then return to the same place in the list. A day spent on issue triage should work just as well as a day spent on code.

### First usable version

1. **Home** groups work under **Needs you**, **Running** and **Recent**. Each row shows its project, title, reason and one specific next action. For example, “Restore sessions · 1 check failed · Inspect failure” opens the failed check on that revision. A related draft or PR appears with its task when a durable link exists. Never infer a link from matching titles or issue numbers.
2. **Resume in context.** Open the relevant plan version, check output, unresolved review thread or draft. Back restores the previous filter and position. Switching views preserves unsent work. After restart, restore saved context and flag stale or interrupted work. Opening a row never reruns a command or grants approval.
3. **Find work anywhere.** One keyboard switcher searches accessible local sessions, tasks, linked issue keys, PR numbers and issue drafts by project. Keep new session, new issue and local task available from every view. A tracker connection must never be required to see local work.
4. **Refresh deliberately.** Start with local state. Offer a read-only refresh for linked PRs, checks and feedback, showing when each source was checked. A failed refresh retains the last known result with a visible warning. Changes to the remote head require fresh inspection. Acknowledged feedback should resurface only when its content or revision changes.

### Boundaries and delivery order

- First build the local list and navigation. Derive the next action from existing task, review, session and draft records in a provider-independent desktop service. Keep each workflow responsible for its approvals. Expose only account-authorized summaries, keyed by provider, identity and stable record ID. Confirm tracker access before showing a different workspace’s drafts.
- Next add search, navigation recovery and user-triggered remote refresh. Keep remote reads separate from delivery previews and store only the status, identifiers and timestamps needed for the list. Keep the paired phone’s existing data and permission limits.
- Defer automatic polling, push notifications, new agent integrations and unattended retries. First establish that the list is accurate, useful offline and safe across account changes.

**Exit demo.** In two disposable repositories, prepare a failed check and a pending plan. Add a local task with no tracker, a saved issue draft and a PR with new feedback. Restart offline. Open each decision directly, move between projects without losing an unsent comment, and verify that interrupted work remains stopped. Reconnect, refresh twice and see the new feedback once. Switch accounts and verify that previous private records and search results disappear. Run this scenario in the packaged desktop tests with simulated services on Linux, macOS and Windows.
