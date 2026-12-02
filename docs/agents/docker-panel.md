# Docker Panel

A third child of the right panel's `panel-body` stack (id `docker`, mod `docker-panel`), opened by a Docker button in the tab bar or Cmd+Shift+K (`tabs-names.toggle-docker`). Private: no `RECIPE.md`, no `preview.png`, no gallery card.

## Behavior to preserve

- **Only in a Compose project.** `spaces-sidebar` already finds each space's Compose stacks. It publishes the ids of the spaces that have one as shared `docker.spaces`, and `tabs-names` shows the Docker button, and honors the shortcut, only for the active space in that list. `workspace.panels` must contain `"docker"` (set it once from a throwaway mod with `setShared`: `shared.json` is Herdr's).
- **Only this project's containers.** `docker ps -a --format '{{json .}}'` is read every 5 s while the window is visible, and a container is listed when its `com.docker.compose.project.working_dir` label is the active space's folder, inside it or around it. Containers started without Compose carry no label and are not listed.
- **Actions** (Stop, Restart, Pause, Unpause, Start, Remove) run `docker <action> <id>` through `exec`.
- **Logs** run `sh -c 'docker logs --tail 300 "$1" 2>&1'`: the merge in the shell keeps stdout and stderr in the order the container wrote them. Joining the two results (stdout, then stderr) puts every warning last and looks like a frozen log. Each fetch schedules the next one 2 s later with `cx.timer.after`, tied to a generation number, so it stops when the pane is closed or another container is chosen, and does not depend on `init` running again after a reload. The view follows the newest line only while it is already near the end.

## Gotchas

- `exec` answers `{ code, stdout, stderr }`: there is no `exitCode`.
- gpui-kit has no `font()` or `white_space_pre_wrap()`: use `font_family(...)`, and draw each log line as its own child.
