# YouTube Music Mini

A player for YouTube Music in the browser the owner already uses, in the place of Spotify Mini: the `music-status` block of the status row (`statusBlock: "music-status"`) and a dialog (360 px bar, 460 x 440 dialog). Private: no `RECIPE.md`, no `preview.png`, no gallery card. Spotify Mini stays a package, but the layout and `keys.json` no longer use it.

## Behavior to preserve

- **The browser is the owner's own.** `ytm.jxa` finds a `music.youtube.com` tab in Brave, Chrome or Safari (in that order) and reads or clicks it through Apple Events, so the signed-in session is the one the browser already has. A separate browser profile does not work: Chrome 136+ refuses remote debugging of the default profile, and a second profile starts signed out.
- **One-time setup in the browser:** "Allow JavaScript from Apple Events" (View > Developer in Brave and Chrome, the Develop menu in Safari). The first Apple Event also asks for Automation permission for Herdr. A refusal is reported (`needsSetting`, `needsPermission`), not hidden: a helper that skips a browser whose Apple Event fails looks exactly like "no tab".
- **Reads** (`state`): title, artist and album from `navigator.mediaSession.metadata`, play state, position, duration and volume from the page's `<video>`, liked from `like-status` on the player bar, signed in from the avatar and the absence of a Sign in button (`ytcfg` is not reachable from the page world). Cover art is downloaded into `data/ytmusic-mini/art/` (eight kept).
- **Actions** click the player bar's own buttons (`#play-pause-button`, `.next-button`, `.previous-button`, the like button); volume sets `video.volume` and the volume slider. If YouTube Music changes its markup, the selectors in `ytm.jxa` are what to fix.
- **Polling.** The status block reads every 2.5 s while a tab is found and every 6 s otherwise; the dialog every 1 s. Each reads once on open, even when Herdr is not the active app. Keys (`toggle`, `previous`, `next`, `like`) are handled by the status block only.
- Open YouTube Music opens Brave explicitly (`open -a "Brave Browser"`).

## Gotchas

- A JXA script's own function must not be called `run`: osascript calls the global `run(argv)`, and a helper of that name is re-entered through it.
- A hot reload stops a running instance's tasks and does not run its `init` again: close and reopen the dialog after a change.
- `herdr-app shot` runs while Herdr is not the active app, so anything gated on `window().active` shows its first state only.
