# Spaces Sidebar

Group spaces by project or client, fold a group when you are done with it, and see which agents and containers are running without opening each space.

![Expanded and folded folders with agent and container indicators](preview.png)

## What you see

Give each machine its own section in the Spaces sidebar. Mix folder headers and loose spaces at its root. Indent folder members one level, and nest a worktree under its repository. A folded header shows its count and an attention mark: `!` when an agent needs you, a dot when one is done or unread. A space on the rail shows the same two marks. A badge on the space avatar counts agents in the most urgent status color, and its tooltip says both in words. Show DDEV, Compose and dev-container controls at the end of the row. When the layout's `agents` option is `spaces`, list each space's agents under it with the Agents list's rows (the same `agent-row.js`, `agent-menu.js`, `unread.js` and `agent-pins.js` files), helpers under their agent (a helper whose pane is in another space is listed under that space instead, with its own helpers, and warns only there), pinned agents first, and a chevron at the row's end that folds a space's agents and is remembered. Keep the chevron visible whenever there are agents to fold. Publish that order with `setAgentOrder()`. Show each agent's task count on its row and its task list between its row and its helpers, as the Agents list does, with the same `tasks.js`, `task-data.js` and `task-processes.mjs`; read tasks only in this mode, and not when `shared("powertools.features")?.agent_tasks` is false.

In this mode, show **Needs you** on waiting rows or `!` when space is tight. Emphasize done and unread names beside their dots. On the rail, put a » row under the spaces that opens the sidebar again, as the Agents list does in the other mode.

## How it behaves

Keep the top machine’s name and readings in view as its spaces scroll. The next machine pushes them up as it reaches the top. With one machine, pin the readings under Spaces. On narrow sidebars put power and temperature below the heading. Fade the bars and close their gaps together as the list scrolls down. Bring them back at the start of each machine. Keep the numbers, icons and click for details. Let the whole list scroll if pinning would leave less than one space visible.

When `shared("powertools.features")?.container_discovery` is false, stop the container timer and project scans and remove stack buttons and menu actions. Leave Git, folders, agents and running containers alone.

The folder’s + and **New space here** both unfold the folder, create a space on its machine and file the returned space ID there.

Drag spaces into, out of or between folders on their machine. Drag headers to reorder folders. Click a header to fold it or its hover + to start a space there. Folder and space menus offer the same filing actions. In the space menu they are under one row, **Move to**, which a click, Enter or Right opens in place and Left closes. Removing a folder puts its spaces back at the root. A new space on an already filed project joins that folder. Click a container button to start or stop the associated stack.

The space menu opens the local project folder in a configured external app and offers **Open site**, **Open Mailpit** and **Open Adminer** for running local DDEV projects. Open each reported URL in the default browser. Show Adminer only when its service is running and advertises a URL. For a Compose stack that has containers, **View logs for …** opens a dialog with a picker of its services, each with a dot (green running, amber partly running or unhealthy, grey stopped, also said in its tooltip), and the chosen service's last 300 lines (`docker compose -p <project> logs`, run from the root folder, stdout and stderr merged). Read them again every 2 seconds only while the window is visible and active and `container_discovery` is not false, and resume when it is turned back on. A view scrolled back keeps its text and shows "New output below" with a way to the end; only a view at its end follows new lines. The space and folder menus show seven colors and seven icons, recent choices first from shared `space.appearance.recent`. Arrow keys and Enter also work. A pick changes only that property. Keep space colors in shared `space.colors`. Hovering a row's branch text shows the repo, branch and ahead/behind in full.

Right-click a space or any folder for **Color & icon…**. Preview 36 swatches, RGB sliders, six-digit hex, 108 built-in icons across three tabs, one field for pasted emoji or self-contained SVG code and local SVG, PNG or JPEG files up to 2 MB. Copy files under the app home with the file picker and local shell. Offer SVG tinting. Apply choices on click and slider colors on release. Let Tab stop once at the swatches and once at the icons, and let the arrow keys move in each grid. Done and Escape keep changes. Offer reset for the icon alone or both choices. Keep `space.icons` and `space.folders.styles` by id. Tint folder symbols and put space icons on colored tiles. Children remain independent. Use the same icon on the rail.

## Built from

Install `mods/spaces-sidebar/`. In a personal copy of the layout set the existing `spaces` block's `content.mod` to `spaces-sidebar`. Start from Herdr's Spaces view, use `spaces()`, `machines()`, `agents()` and `space.move`, and store folder membership and project placement in shared `space.folders`. Query DDEV and Docker Compose per machine while Herdr is active. Use the bundled site and dev-container art and Herdr's Docker icon.

For Compose summaries with only running and exited states and at least one running container, use one machine-wide `docker ps -a` with the Compose project label filter. Read project, service and dependency labels individually. Count an exit of zero as complete when another container in the same project depends on that service with `service_completed_successfully`. Show green when the stack has a running container and each container is running without an unhealthy status or has completed. Show the Compose summary while details are pending or unavailable.

Read optional `external-apps.json` beside `keys.json` and offer available folder launchers. The default folder presets are VS Code and Obsidian for a registered vault. Read Mailpit URLs from the machine’s project list. On right-click, use `ddev describe --json-output --skip-hooks` for the running local projects in that menu to read their Adminer URLs. Pass the selected URL to `cx.open_url()`. [Settings and examples](../../docs/external-apps.md)

## Watch out

Space IDs identify membership. A temporarily unavailable machine can omit valid spaces during reconnect. Wait for a readable layout before pruning. Existing Compose containers start with `start` and stop with `stop`. Only a new stack needs `up -d`. Give a dev container a separate control from the project's stack. Discovery uses Unix-style paths and utilities.

## Done when

Filing a space changes the order followed by Next Space, reopening its project restores the folder, and removing that folder leaves the terminals running. Folding a folder still lets a person see that an agent inside needs attention. The DDEV menu opens the clicked project’s services on their configured ports.
