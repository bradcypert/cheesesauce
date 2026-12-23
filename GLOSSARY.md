# Cheesesauce

Cheesesauce connects work across the software lifecycle, from triage and planning through review, release, and maintenance.

## Language

**Work item**  
A description of requested work from a source such as GitHub Issues or Linear. Its status belongs to that source.

**Session**  
A resumable conversation with the agent about a goal. A session can cover several **work items** or begin without one.

**Issue draft**  
A local proposal to create or change a **work item** or add a comment. It can preserve a link to the conversation, code, or finding that prompted it. Publishing requires approval of the displayed changes and destination.

**Task**  
One local effort to deliver a change. A task can span several **sessions** and link to several **work items**, including follow-ups outside its current scope.

**Plan**  
The proposed scope, acceptance criteria, and verification steps for a **task**. Approval applies to a particular version.

**Revision**  
A preserved version of the changes in a **task** at a point in time. The developer can compare revisions even before committing.

**Review thread**  
A discussion about a specific **revision**, often tied to a range of changed lines. It retains the original context when the code moves.

**Review round**  
A set of **review threads** sent together to the agent for one pass of revisions. The developer decides which threads are resolved.
