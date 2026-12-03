# Conflict Viewer

A fifth child of the right panel's `panel-body` stack (id `conflicts`, mod `conflict-viewer`, props `{ role: "panel" }`), opened by a **Conflicts N** button in the tab bar or Cmd+Shift+M (`tabs-names.toggle-conflicts`). Private: no `RECIPE.md`, no `preview.png`, no gallery card.

## Behavior to preserve

- **Only with conflicts.** A second copy of the mod, the `conflicts-watch` block (0 px, props `{ role: "watch" }`, the `search-keys` trick), reads the active space's repository every 3 s and publishes shared `conflicts.state`: `{ [spaceId]: { root, count, op } }`, only when it changed. `tabs-names` draws the button, and honors the shortcut, only for the active space when `count > 0`; it adds `"conflicts"` to its own `enabled` list then, so `workspace.panels` does not need it. A toast says once when conflicts appear.
- **One read.** `PROBE` is a single `sh -c`: the top folder, which of `rebase-merge`, `rebase-apply`, `MERGE_HEAD`, `CHERRY_PICK_HEAD` and `REVERT_HEAD` exist, then `git status --porcelain=v2 -z --untracked-files=no`. The repository is the focused terminal's folder (a mod pane has none: the last one seen in that tab stands in), else the space's folder, as in `git-panel`.
- **Hunks** come from `conflicts.js` (`parseMarkers`, `resolve`, tests in `conflicts.test.mjs`): plain and diff3 markers, CRLF kept, nested or unterminated markers make a file "not ok" and it is only opened in the editor. Choosing a side writes the file with `writeTextFile(path, text, expected)`, which refuses a stale snapshot, so the file is reloaded when it changed on disk. `writeTextFile` has no `on`: a remote machine gets view and Open in editor only.
- **git writes** are `git add -- <path>` and `git rm -f -- <path>`, run directly: `git-guard.js` refuses every write during a merge or rebase, so it is not used here. **Mark resolved** re-reads the file and refuses while any marker line is left. The viewer never commits, continues or aborts: the panel says to finish in a terminal. Delete asks for a second click.
- **Open in editor** uses the `file-editor.open` request as `git-panel` does (`select: { line, start: 0, end: 0 }` jumps to the first conflict).

## Gotchas

- `herdr-app shot` runs while Herdr is not the active app: the panel and the watcher read once on open, before the `window().active` check.
- A hot reload keeps old instances without running `init` again: close and reopen the panel after a change.
