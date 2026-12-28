# Knowledge graph

Open **Graph** in a project to follow the relationships among decisions, work and evidence. The most connected item appears first. Search by title, ID or library path, or select a type. The results strip scrolls sideways on phones.

Select an item to center it. The diagram shows up to six direct connections at once. The detail panel explains each connection and opens the underlying record. Select another node to follow its links. Use **Back** to retrace your steps or **Next** to explore a busy node.

## Add a link

1. Find a file, task or other item and copy its bracketed reference.
2. Open a memory in **Library**, choose Edit and paste the reference into the text. For example, `The mobile layout follows [[file:design/mobile.png]]. Check [[task:KC-34]] before release.`
3. Save the memory. Return to **Graph** and search for the memory. Both targets now link back to it.

An agent can do the same through the existing MCP `save` tool with category `memory`, a logical path, the current revision and updated content. An existing task description, text card, review note or test report summary can also contain references.

- `[[path]]` resolves a unique shared library path. Use the exact case.
- `[[memory:path]]`, `[[skill:path]]` and `[[file:path]]` distinguish shared entries with the same path.
- `[[agentSkill:id]]` identifies an agent-owned skill. Its source stays in the skill viewer.
- Other exact prefixes are `task`, `agent`, `card`, `suite`, `run` and `review`. Use **Copy** to get the correct ID.

Use `[[handoff:id]]` or `[[commit:full-sha]]` for a handoff or its Git revision. Open a handoff to inspect transfer history.

The graph also uses task owners and reviewers, card attachments, skill forks, test coverage and review history. It includes the recent runs and review events available on the board. Missing or ambiguous destinations appear under **Unresolved**. Disabled feature data is excluded. The graph follows records in this project only. It never follows an external link or reads a filesystem path.
