import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, focused, nextCommand, notify, panes, props, readTextFile, run, setShared, settings, shared, spaces, theme, window, writeTextFile } from "herdr";
import { hasMarkers, hasText, kindLabel, parseMarkers, parseUnmerged, resolve } from "./conflicts.js";

const MOD = "conflict-viewer";
const EDITOR = "file-editor";
const MAX_LINES = 40;
const OPS = { "rebase-merge": "Rebase", "rebase-apply": "Rebase", MERGE_HEAD: "Merge", CHERRY_PICK_HEAD: "Cherry-pick", REVERT_HEAD: "Revert" };
const message = (e) => String(e?.message ?? e);
const base = (p) => p.split("/").filter(Boolean).pop() ?? p;

// The repository's top folder, what is in progress (merge, rebase, ...) and the unmerged files:
// one read, so the watcher costs a single process every few seconds.
const PROBE = `top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 3
d=$(git rev-parse --absolute-git-dir)
echo "$top"
for f in rebase-merge rebase-apply MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD; do [ -e "$d/$f" ] && echo "$f"; done
echo ---
git --no-optional-locks status --porcelain=v2 -z --untracked-files=no`;

async function probe(at) {
  if (!at?.cwd) return null;
  const r = await exec("sh", ["-c", PROBE], { cwd: at.cwd, on: at.on, timeout: 8000 }).catch(() => null);
  if (!r || r.code !== 0) return null;
  const cut = r.stdout.indexOf("---\n");
  if (cut < 0) return null;
  const head = r.stdout.slice(0, cut).split("\n").filter(Boolean);
  return { root: head[0], op: OPS[head.slice(1).find((f) => OPS[f])] ?? null, files: parseUnmerged(r.stdout.slice(cut + 4)), on: at.on ?? null };
}

// Where the person is working: the focused terminal's folder (a mod pane has none, so the last
// one seen in that tab stands in), else the space's folder.
const held = new Map();
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane?.mod && held.has(pane.tab)) return held.get(pane.tab);
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const all = panes().filter((p) => p.terminal && p.cwd), tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const tab = pane?.tab ?? f?.tab;
  const fallback = (all.find((p) => p.tab === tab) ?? all.find((p) => tabs.has(p.tab)))?.cwd ?? null;
  const at = { cwd: pane?.cwd || f?.cwd || fallback || space?.folder, on, space: space?.id };
  if (pane && !pane.mod) held.set(pane.tab, at);
  return at;
}

export default class ConflictViewer extends View {
  init(_props, cx) {
    this.role = props()?.role === "watch" ? "watch" : "panel";
    this.info = null;
    this.sel = null;
    this.file = null;
    this.confirm = null;
    this.told = new Set();
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.tick(cx);
      for (;;) {
        await cx.sleep(this.role === "watch" ? 3000 : 2000);
        if (window()?.active !== false) await this.tick(cx);
      }
    });
    if (this.role === "panel") cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") this.tick(cx);
      }
    });
  }

  async tick(cx) {
    const at = location();
    const info = at?.space ? await probe(at) : null;
    if (this.role === "watch") return this.publish(at, info);
    this.info = info;
    if (this.sel && !info?.files.some((f) => f.path === this.sel)) { this.sel = null; this.file = null; }
    if (this.sel && !this.working) await this.load(this.sel);
    cx.notify();
  }

  publish(at, info) {
    if (!at?.space) return;
    const state = { ...(shared("conflicts.state") ?? {}) };
    const count = info?.files.length ?? 0;
    if (count) state[at.space] = { root: info.root, count, op: info.op };
    else delete state[at.space];
    if (JSON.stringify(state) !== JSON.stringify(shared("conflicts.state") ?? {})) setShared("conflicts.state", state);
    const key = `${at.space}:${info?.root}`;
    if (count && !this.told.has(key)) {
      this.told.add(key);
      notify({ title: `${info.op ?? "Git"} conflicts`, body: `${count} file${count === 1 ? "" : "s"} in ${base(info.root)}`, level: "warning" });
    } else if (!count) for (const k of this.told) if (k.startsWith(`${at.space}:`)) this.told.delete(k);
  }

  abs(path) { return `${this.info.root}/${path}`; }
  entry() { return this.info?.files.find((f) => f.path === this.sel); }

  async load(path) {
    if (!this.info || this.info.root === undefined) return;
    try {
      const text = await readTextFile(this.abs(path), { on: this.info.on });
      if (this.sel !== path) return;
      if (text == null) { this.file = { error: "The file is not on disk." }; return; }
      if (this.file?.text === text) return;
      this.file = { text, parsed: parseMarkers(text) };
    } catch (e) { this.file = { error: message(e) }; }
  }

  select(path, cx) {
    this.sel = path;
    this.file = null;
    this.confirm = null;
    cx.notify();
    cx.spawn(async (cx) => { await this.load(path); cx.notify(); });
  }

  back(cx) { this.sel = null; this.file = null; this.confirm = null; cx.notify(); }

  accept(index, choice, cx) {
    const { text } = this.file ?? {};
    if (this.working || text == null || this.info.on) return;
    this.working = true;
    cx.spawn(async (cx) => {
      try {
        const next = resolve(text, index, choice);
        if (next == null) throw new Error("This file's conflict markers can't be read: open it in the editor.");
        await writeTextFile(this.abs(this.sel), next, text);
        this.file = { text: next, parsed: parseMarkers(next) };
      } catch (e) {
        notify({ title: "Conflict not changed", body: /stale|changed|match/i.test(message(e)) ? "The file changed on disk: reloaded." : message(e), level: "warning" });
        this.file = null;
        await this.load(this.sel);
      }
      this.working = false;
      cx.notify();
    });
  }

  git(cx, args, done) {
    if (this.working) return;
    this.working = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", args, { cwd: this.info.root, on: this.info.on, timeout: 20000 });
        if (r.code !== 0) throw new Error(r.stderr.trim() || "git failed");
        notify({ title: done, body: this.sel });
        this.sel = null; this.file = null;
      } catch (e) { notify({ title: "git failed", body: message(e), level: "error" }); }
      this.working = false;
      await this.tick(cx);
    });
  }

  markResolved(cx) {
    const path = this.sel;
    if (!path || this.working) return;
    this.working = true;
    cx.spawn(async (cx) => {
      let ok = false;
      try {
        const text = await readTextFile(this.abs(path), { on: this.info.on });
        if (text != null && hasMarkers(text)) notify({ title: "Still in conflict", body: "Choose a side for every conflict first.", level: "warning" });
        else ok = true;
      } catch (e) { notify({ title: "Could not read the file", body: message(e), level: "error" }); }
      this.working = false;
      if (ok) this.git(cx, ["add", "--", path], "Marked resolved");
      cx.notify();
    });
  }

  openEditor(line) {
    const f = focused(), tab = f?.tab, path = this.sel;
    if (!tab || !path) return;
    const here = panes().filter((p) => p.tab === tab), there = here.find((p) => p.mod === EDITOR);
    const beside = here.find((p) => p.pane === f.pane) ?? here[0];
    if (!there && !beside) return;
    const select = line ? { select: { line, start: 0, end: 0 } } : {};
    setShared(`${EDITOR}.open`, { tab, on: this.info.on ?? null, at: Date.now(), path: this.abs(path), ...select });
    if (there) run("pane.focus", { pane: there.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: EDITOR, props: { tab } });
  }

  render(cx) {
    if (this.role === "watch") return div();
    const t = theme();
    const info = this.info;
    const small = (str, size, color) => div().text_size(size).text_color(color).child(str);
    const pill = (id, label, onClick, o = {}) => div().id(`cv-${id}`).px(7).h(22).flex_none().flex().items_center().justify_center().rounded(4)
      .text_size(10.5).bg(o.primary ? t.accent : t.raised).text_color(o.primary ? t.background : t.foreground)
      .hover((h) => h.opacity(0.85)).on_mouse_down("left", (_e, c) => c.stop_propagation())
      .on_click((_e, c) => { c.stop_propagation(); onClick(c); }).child(label);
    const header = h_flex().h(32).px(10).gap(6).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Conflicts"))
      .child(small(info ? `${info.files.length}${info.op ? ` · ${info.op}` : ""}` : "", 11, t.dim))
      .child(div().flex_1());
    const root = v_flex().id("cv-root").size_full().bg(t.surface).child(header);

    if (!info || !info.files.length) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(6).p(16)
        .child(small(info ? "No conflicts" : "Not a git project", 12, t.muted)));
    }
    if (!this.sel) return root.child(this.list(t, small));
    return root.child(this.fileView(t, small, pill));
  }

  list(t, small) {
    const rows = this.info.files.map((f) => h_flex().id(`cv-f-${f.path}`).px(10).py(6).gap(8).items_center().flex_none()
      .hover((h) => h.bg(t.hover)).on_click((_e, cx) => this.select(f.path, cx))
      .child(div().size(7).rounded(4).flex_none().bg(t.ansi1))
      .child(v_flex().flex_1().min_w(0)
        .child(div().text_size(12).text_color(t.foreground).truncate().child(f.path))
        .child(small(kindLabel(f.xy), 10, t.dim))));
    return v_flex().id("cv-list").flex_1().min_h(0).overflow_y_scroll().children(rows)
      .child(div().px(10).py(8).child(small("Open a file to choose a side for each conflict. Commit or continue in a terminal when all are resolved.", 10.5, t.dim)));
  }

  fileView(t, small, pill) {
    const entry = this.entry();
    const file = this.file;
    const mono = settings().font_family ?? "JetBrains Mono";
    const remote = Boolean(this.info.on);
    const bar = h_flex().px(8).py(6).gap(6).items_center().flex_none().flex_wrap().border_b(1).border_color(t.border)
      .child(pill("back", "‹ Files", (cx) => this.back(cx)))
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.foreground).truncate().child(this.sel))
      .child(pill("edit", "Open in editor", () => this.openEditor(file?.parsed?.hunks[0] ? file.parsed.hunks[0].start + 1 : 0)));
    const view = v_flex().id("cv-file").size_full().child(bar);
    if (!file) return view.child(v_flex().flex_1().items_center().justify_center().child(small("Loading…", 12, t.muted)));
    if (file.error) return view.child(v_flex().flex_1().items_center().justify_center().p(16).child(small(file.error, 12, t.blocked)));

    const { hunks, ok } = file.parsed;
    const body = v_flex().id("cv-body").flex_1().min_h(0).overflow_y_scroll().py(4);
    const status = h_flex().px(10).py(6).gap(6).items_center().flex_none().flex_wrap();

    if (!ok) {
      return view.child(body.child(div().p(12).child(small("This file's conflict markers are nested or incomplete. Fix them in the editor.", 12, t.muted))));
    }
    if (!hunks.length && hasText(entry?.xy ?? "UU") === false) {
      const delText = this.confirm === this.sel ? "Click again to delete" : "Delete file";
      return view.child(body.child(v_flex().p(12).gap(10)
        .child(small(`${kindLabel(entry.xy)}: choose whether the file stays.`, 12, t.muted))
        .child(h_flex().gap(6)
          .child(pill("keep", "Keep file", (cx) => this.git(cx, ["add", "--", this.sel], "Kept"), { primary: true }))
          .child(pill("drop", delText, (cx) => {
            if (this.confirm === this.sel) { this.confirm = null; this.git(cx, ["rm", "-f", "--", this.sel], "Deleted"); }
            else { this.confirm = this.sel; cx.notify(); }
          })))));
    }
    if (!hunks.length) {
      return view.child(body.child(v_flex().p(12).gap(10)
        .child(small("No conflict markers are left in this file.", 12, t.muted))
        .child(h_flex().child(pill("done", "Mark resolved", (cx) => this.markResolved(cx), { primary: true })))));
    }

    if (remote) status.child(small("Over a remote connection: open the file in the editor to resolve.", 10.5, t.dim));
    body.child(status);
    hunks.forEach((h, i) => body.child(this.hunk(t, small, pill, h, i, hunks.length, mono, remote)));
    return view.child(body);
  }

  hunk(t, small, pill, h, i, n, mono, remote) {
    const lines = (arr, tint) => {
      const shown = arr.slice(0, MAX_LINES);
      const col = v_flex().font_family(mono).text_size(11).text_color(t.foreground)
        .children(shown.map((l) => div().px(8).h(16).flex_none().truncate().bg(tint).child(l.replace(/\r$/, "") || " ")));
      return arr.length > shown.length ? col.child(div().px(8).h(16).text_color(t.dim).child(`… ${arr.length - shown.length} more lines`)) : col;
    };
    const label = (str, color) => div().px(8).h(18).flex().items_center().text_size(10).text_color(color).child(str);
    const card = v_flex().id(`cv-h-${i}`).mx(8).my(4).rounded(6).border_1().border_color(t.border).overflow_hidden().flex_none()
      .child(h_flex().h(28).px(8).gap(4).items_center().bg(t.chrome)
        .child(small(`Conflict ${i + 1} of ${n}`, 11, t.muted))
        .child(div().flex_1())
        .when(!remote, (el) => el
          .child(pill(`o-${i}`, "Current", (cx) => this.accept(i, "ours", cx)))
          .child(pill(`t-${i}`, "Incoming", (cx) => this.accept(i, "theirs", cx)))
          .child(pill(`b-${i}`, "Both", (cx) => this.accept(i, "both", cx)))))
      .child(label(`Current${h.oursLabel ? ` · ${h.oursLabel}` : ""}`, t.ansi2))
      .child(lines(h.ours, t.ansi2 + "26"));
    if (h.base) card.child(label("Base", t.dim)).child(lines(h.base, t.raised));
    return card.child(label(`Incoming${h.theirsLabel ? ` · ${h.theirsLabel}` : ""}`, t.ansi4)).child(lines(h.theirs, t.ansi4 + "26"));
  }
}
