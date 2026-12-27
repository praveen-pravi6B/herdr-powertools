import test from "node:test";
import assert from "node:assert/strict";
import { view } from "../../../../docs/tests/mod-view.mjs";

const element = () => {
  const props = {}, kids = [];
  const el = new Proxy({}, { get: (_, key) => key === "props" ? props : key === "kids" ? kids : (a, b) => {
    if (key === "when" && a) b(el);
    else if (key === "child") kids.push(a);
    else if (key === "children") kids.push(...a);
    else props[key] = a;
    return el;
  } });
  return el;
};
const every = el => typeof el === "string" ? [] : [el, ...(el?.kids ?? []).flatMap(every)];
const own = el => el.kids.flatMap(kid => typeof kid === "string" ? [kid] : own(kid));

// A space's menu with `names` as the folders of its machine, the space itself in the folder `at`.
function menu(names, { at = null, icon, stacks = 0, compose = false } = {}) {
  const did = [], scrolled = [], redrawn = [];
  const folders = names.map((name, i) => ({ id: "f" + i, name }));
  const stack = i => ({ id: "s" + i, state: "stopped", ...(compose ? { kind: "compose", project: compose === "new" ? null : "p" + i } : {}) });
  const mod = view(new URL("./menu.js", import.meta.url), {
    div: element, svg: element, h_flex: element, v_flex: element,
    C: { chevron: (_t, open) => open ? "[open]" : "[folded]" },
    ScrollHandle: { new: () => { const handle = { offset: 0, scroll_to_item: i => { handle.asked = i; scrolled.push(i); } }; return handle; } },
    props: () => ({ menu: "space", overlay: "o1", target: { id: "a", stacks: Array.from({ length: stacks }, (_, i) => stack(i)) } }),
    closeOverlay: id => did.push("close " + id), openOverlay: o => did.push(Object.keys(o.props)[0]), run: name => did.push(name),
    theme: () => ({ selected: "selected", accent: "accent", foreground: "foreground" }), keys: () => [], window: () => null, formatShortcut: () => "",
    model: { load: () => ({}), save() {}, folders: () => folders, foldersOn: () => folders, machineOf: () => null, parentOf: () => null,
      folderOf: () => folders.find(f => f.id === at), path: (_m, id) => folders.find(f => f.id === id).name,
      file: (_m, id, dest) => did.push(`${id} into ${dest.folder}`) },
    stacks: { enabled: () => stacks > 0, request() {}, webUrl: () => false }, names: { hidden: () => false, stack: s => s.id }, external: { choices: () => [] },
    quickChoices: field => field === "color" ? ["blue", "red"] : ["pin", "star"], styleFor: () => ({ color: "blue", icon }), applyStyle: (_t, patch) => did.push(JSON.stringify(patch)),
    lettersOn: () => false, markFill: (_t, c) => c, customMark: element, spaceTile: element, ink: c => c, PALETTE: [["blue", "Blue"]],
  });
  const cx = { focus_handle: () => ({ focus() {} }), stop_propagation() {}, notify: () => redrawn.push(1) };
  mod.init(cx);
  const all = () => every(mod.render());
  const rows = () => all().filter(el => /^mi-\d+$/.test(el.props.id));
  return {
    did, scrolled, redrawn, all,
    labels: () => rows().map(el => own(el).filter(Boolean).join(" ")),
    lit: () => rows().filter(el => el.props.bg === "selected").map(el => own(el)[0]).join(),
    press: (key, more) => mod.render().props.on_key_down({ key, ...more }, cx),
    click: label => rows().find(el => own(el)[0] === label).props.on_click({}, cx),
    row: label => rows().find(el => own(el)[0] === label).props,
    // Scrolls as Herdr does after a drawing, only as far as the row asked for needs. Whether the row with the
    // keyboard is in view then.
    inView() {
      const list = all().find(el => el.props.id === "mi-list"), { h, track_scroll: handle } = list.props;
      let y = 0;
      // A row of tiles is as tall as a row, and a line above a row takes 9 px.
      const spans = list.kids.map(el => [y, y += el.props.h ?? (el.kids.length > 1 ? 40 : 31)]);
      if (handle.asked !== undefined) {
        const [top, bottom] = spans[handle.asked];
        if (top < handle.offset) handle.offset = top;
        else if (bottom > handle.offset + h) handle.offset = bottom - h;
        handle.asked = undefined;
      }
      const [top, bottom] = spans[list.kids.findIndex(el => el.kids.some(kid => kid.props?.bg === "selected"))];
      return top >= handle.offset && bottom <= handle.offset + h;
    },
  };
}
const FEW = ["Rename…", "Color & icon…", "Move to [folded]", "Close…"];
const OPEN = ["Rename…", "Color & icon…", "Move to [open]", "Work", "Home", "New folder…", "Close…"];

test("the folders are under one row, which a click opens and closes without closing the menu", () => {
  const m = menu(["Work", "Home"]);
  assert.deepEqual(m.labels(), FEW);
  m.click("Move to");
  assert.deepEqual(m.labels(), OPEN);
  assert.equal(m.redrawn.length, 1);
  assert.equal(m.lit(), "Move to");
  assert.ok(m.row("Work").pl > m.row("Move to").pl);
  m.click("Move to");
  assert.deepEqual(m.labels(), FEW);
  assert.deepEqual(m.did, []);
  m.click("Move to");
  m.click("Home");
  assert.deepEqual(m.did, ["close o1", "a into f1"]);
});

test("Enter and Right open it, Left closes it from any row in it, and a held Enter does it once", () => {
  const m = menu(["Work", "Home"], { at: "f1" });
  const toMove = () => { while (m.lit() !== "Move to") m.press("down"); };
  toMove();
  m.press("enter");
  m.press("enter", { is_held: true });
  // In a folder: that one is not offered, and there is a way out of it.
  assert.deepEqual(m.labels(), ["Rename…", "Color & icon…", "Move to [open]", "Work", "Out of folder", "New folder…", "Close…"]);
  m.press("right"); // open already
  m.press("down");
  assert.equal(m.lit(), "Work");
  m.press("left");
  assert.equal(m.lit(), "Move to");
  assert.deepEqual(m.labels(), FEW);
  m.press("left"); // closed already
  assert.deepEqual(m.labels(), FEW);
  m.press("right");
  m.press("down");
  m.press("down");
  m.press("down");
  assert.equal(m.lit(), "New folder…");
  m.press("down");
  assert.equal(m.lit(), "Close…");
  assert.deepEqual(m.did, []);
  toMove();
  m.press("down");
  m.press("enter");
  assert.deepEqual(m.did, ["close o1", "a into f0"]);
});

test("in a menu too tall for its rows, the rows that open are brought into view with Move to", () => {
  const list = m => m.all().find(el => el.props.id === "mi-list");
  const short = menu(["Work", "Home"]);
  short.click("Move to");
  assert.equal(list(short), undefined);
  assert.deepEqual(short.scrolled, []);
  // Rename…, Color & icon…, the two rows of tiles and ten stacks come before Move to.
  const tall = menu(["Work", "Home"], { stacks: 10 });
  assert.equal(list(tall), undefined);
  tall.click("Move to");
  assert.ok(list(tall));
  assert.deepEqual(tall.scrolled, [17]);
  assert.equal(own(list(tall).kids[17])[0], "New folder…");
  // Many folders scroll with the rest then: as many as fit, so that Move to stays.
  const many = menu(Array.from({ length: 30 }, (_, i) => "Folder " + i), { stacks: 10 });
  many.click("Move to");
  assert.deepEqual(many.scrolled, [30]);
  assert.ok(many.inView());
});

test("Move to is in view when it opens again after the list was scrolled", () => {
  const m = menu(Array.from({ length: 16 }, (_, i) => "Folder " + i), { stacks: 7 });
  while (m.lit() !== "Move to") m.press("down");
  for (const time of [1, 2]) {
    m.press("right");
    assert.equal(m.lit(), "Move to");
    assert.ok(m.inView(), "time " + time);
    while (m.lit() !== "New folder…") {
      m.press("down");
      assert.ok(m.inView(), m.lit());
    }
    m.press("left");
    assert.equal(m.lit(), "Move to");
  }
});

test("a chosen icon has the look of the dialog's, also with the keyboard on it", () => {
  const m = menu([], { icon: "pin" });
  const tile = id => { const { size, rounded, border_color, bg } = m.all().find(el => el.props.id === id).props; return [size, rounded, border_color, bg]; };
  assert.deepEqual(tile("quick-icon0"), [28, 7, "accent", "selected"]);
  assert.deepEqual(tile("quick-icon1"), [28, 7, "#00000000", undefined]);
  for (const _ of "123") m.press("down");
  assert.deepEqual(tile("quick-icon0"), [28, 7, "foreground", "selected"]);
  m.press("right");
  assert.deepEqual(tile("quick-icon0"), [28, 7, "accent", "selected"]);
  assert.deepEqual(tile("quick-icon1"), [28, 7, "accent", undefined]);
});

test("a Compose stack that has containers has View logs, and one never brought up does not", () => {
  const made = menu(["Work"], { stacks: 1, compose: true });
  assert.ok(made.labels().includes("View logs for s0…"));
  made.click("View logs for s0…");
  assert.deepEqual(made.did, ["close o1", "logs"]);
  assert.ok(!menu(["Work"], { stacks: 1, compose: "new" }).labels().includes("View logs for s0…"));
  assert.ok(!menu(["Work"], { stacks: 1 }).labels().some(l => l.startsWith("View logs")));
});
