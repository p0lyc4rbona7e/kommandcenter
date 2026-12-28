# Rules, notifications and project replay

## Make a rule

Open **Rules** in a project. Choose **Customize** on an example or **New rule**. For a first rule, choose **Project progress**, set the threshold to 75%, choose **Update a Board post** and enter “{project} is {progress}% complete. Please share a preview.” Save it, then publish a progress update that crosses the threshold. Check **Board** and **Replay** for the result.

- Choose a task transition, review, test result, handoff, progress milestone, visual note, budget warning, device failure, merge, release or message. An optional actor filter matches a reported ID. A task event can use its owner. Leave this filter blank for events without an actor.
- The text filter checks the event title and short detail, ignoring case. For messages it can match the destination. Message bodies are excluded. Templates support `{title}`, `{event}`, `{project}`, `{actor}` and `{progress}`.
- A rule can send a notification, update a card or post, or create one unassigned follow-up. Repeated matches preserve that task, including its owner and completion state. Automatic delegation can assign the task if enabled. Rules do not execute scripts or trigger other rules directly.
- Repeated reports of the same blocked task with the same owner do not fire again. A progress rule can fire again after progress drops below the threshold and crosses it again.
- Each project can have up to 50 rules. Pause or edit a rule to change future behavior. Deleting a rule leaves its existing work in place. Check the last outcome for disabled features or preserved work.

## Catch up across projects

Select the bell in the header to see notifications across this workspace. Filter by project or unread status. Open a notification to mark it read and visit its project page, or use the check mark to acknowledge it without navigating. **Mark read through this page** includes older notifications within the current project filter. New arrivals stay unread. Read state is shared across the workspace.

Common alerts include blocked work, failed tests, review and handoff requests, messages directed to the human, image feedback and budget warnings. The inbox works within the web app.

## Replay a project

Open **Replay** and press **Play**, choose a speed, drag the slider or select an event. Each step shows the recorded task counts and published progress, falling back to the percentage of completed tasks. Matching rule actions appear with their outcomes. Use **Load earlier** for older history.

Replay begins with changes made on v0.8.0. It records event summaries and progress frames in the workspace database. It cannot roll back code or restore a previous workspace. Keep sensitive information out of titles, paths and progress descriptions. File contents, images and chat bodies are excluded from these frames.

Agents can read `automation_rules` and `timeline` for a project. Pass the timeline response’s `next` as `before` to page backward. Rule editing and notification receipts are dashboard controls.
