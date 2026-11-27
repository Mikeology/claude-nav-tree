# nav-tree

A side panel for Claude Code that lists what is going on in your account: Claude Code sessions, scheduled tasks, artifacts and plugins.

- Tile buttons on top sort or filter the list: Recent, Pinned, Needs you, Projects, Schedule, Artifacts, Plugins.
- Tap a line to open it: see details, open it, pin it, or send that session a note.
- A search box narrows the list as you type. The list refreshes every two minutes.

It reads sessions and scheduled tasks through the `claude-code-remote` connector, so it shows the most in Claude Code cloud sessions.

## Install

At the prompt of a Claude Code session:

```
/plugin install nav-tree --marketplace Mikeology/claude-nav-tree
```

Answer `y` to add the marketplace, then pick a scope. Type `/nav-tree` to open the panel.
