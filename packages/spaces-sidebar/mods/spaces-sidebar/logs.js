// The recent output of one service of a Docker Compose stack, opened from a space's menu ("View logs for …")
// as a dialog with props { logs: { stack: { name, kind, dev }, project, on? } }. The services are chosen at the top, each with a
// dot for how it is: green running, amber partly running or unhealthy, grey stopped (the sidebar's
// colors; the tooltip and the label say it in words). The chosen one's last LOG_TAIL lines (stacks.js) are
// read again every EVERY ms, only while this could be seen: the window is shown and active, and Docker and
// DDEV in Spaces is on. Otherwise a tick does nothing, and the first tick after reads. A view that is not at
// the end keeps the text it shows, so an error that was scrolled back to stays where it is, and says
// "New output below" with a way to the end. Up, Down, Page Up, Page Down, Home and End scroll it, from where
// the view is; Esc closes. Every command starts only while this could be seen (`eligible()`), also the first
// ones and the one a new service starts; the timer never stops, so the first tick that is eligible again reads.

import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { props, closeOverlay, theme, settings, window } from "herdr";
import * as C from "./controls.js";
import * as stacks from "./stacks.js";
import * as names from "./names.js";

export const EVERY = 2000;
// Within this many pixels of the end counts as at the end: the area's padding (8) and the marker after the last
// line (1), where the jump to the end stops, and a little over. A line is about 16, so one line back is not at the end.
const NEAR = 12;
// How many times a key that moved nothing tries a line further.
const MOVES = 8;
// What a service's state is called, for the tooltip and a screen reader.
export const STATE = { running: "running", partial: "partly running or unhealthy", stopped: "stopped" };

// Whether the log is worth reading now: someone can see it, and the feature is on.
export function polling({ enabled, visible, active }) {
  return Boolean(enabled && visible && active);
}

// Whether a scroll area is at its end (within NEAR), or has nothing to scroll yet.
export function atEnd(offset, viewport, content) {
  return !content || offset + viewport >= content - NEAR;
}

// Whether new text replaces what is shown: the first text of a service, or a view at its end.
export function following(shown, offset, viewport, content) {
  return shown === null || atEnd(offset, viewport, content);
}

// The line a key scrolls to, from where the view is now (pointer scrolling counts), or null for a key that
// is not one of them. A line is as tall as the text on average, so wrapped lines make this an estimate.
// `scroll_to_item` brings a line in with the least movement: a line past the bottom edge goes to the
// bottom, one before the top edge to the top, and one already in view moves nothing. So Up and Down go a
// quarter of the view past the edge, which an estimate that is some lines off still clears.
export function keyTarget(key, offset, viewport, content, count) {
  if (!count || !content) return null;
  const line = content / count;
  const first = Math.max(0, Math.min(count - 1, Math.floor(offset / line)));
  const last = Math.max(first, Math.min(count - 1, Math.ceil((offset + viewport) / line) - 1));
  const page = Math.max(1, Math.floor(viewport / line) - 1);
  const step = Math.max(1, Math.floor(viewport / line / 4));
  const to = { pageup: first - page, pagedown: last + page, up: first - step, down: last + step, home: 0 }[key];
  return to === undefined ? null : Math.max(0, Math.min(count - 1, to));
}

// What a key does next, from where the view is and what the last key left (`mem`: { line, edge, offset }, or
// null). A line a key brought in sits at the view's edge exactly, so while the view is where that left it, the
// next key the same way goes to its neighbour: always a move. Otherwise (the first key, or after the wheel
// or the scrollbar) it is the estimate of keyTarget(), which wrapped lines can put in view or the wrong way.
export function keyPlan(key, view, mem) {
  const { offset, viewport, content, count } = view;
  const down = key === "down" || key === "pagedown";
  if (key === "home") return 0;
  if (mem && Math.abs(offset - mem.offset) < 1 && mem.edge === (down ? "bottom" : "top")) {
    const page = Math.max(1, Math.floor(viewport / (content / count)) - 1);
    const by = key.startsWith("page") ? page : 1;
    return Math.max(0, Math.min(count - 1, mem.line + (down ? by : -by)));
  }
  return keyTarget(key, offset, viewport, content, count);
}

// What a key left, from the offset before and after: whether the view went the way asked or the wrong way, and
// what the next key starts from. A line brought in is at the edge it came in from.
export function keyDone(key, target, before, now) {
  const down = key === "down" || key === "pagedown";
  const right = down ? now - before > 0.5 : before - now > 0.5;
  const wrong = down ? before - now > 0.5 : now - before > 0.5;
  return { right, wrong, mem: right || wrong ? { line: target, edge: right ? (down ? "bottom" : "top") : (down ? "top" : "bottom"), offset: now } : null };
}

// How far Up and Down go: a quarter of the view, in lines.
export function keyStep(viewport, content, count) {
  return count && content ? Math.max(1, Math.floor(viewport / (content / count) / 4)) : 1;
}

// The line to try after a key moved nothing, because wrapped lines put the estimate's target in view:
// each try goes twice as far as the last (`tries` is how many have failed), so the view moves in a few tries
// whatever the line heights are.
export function escalate(key, target, count, tries, step) {
  const by = step * 2 ** tries;
  return Math.max(0, Math.min(count - 1, key === "down" || key === "pagedown" ? target + by : target - by));
}

export default class Logs {
  init(cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    this.services = undefined; // undefined: asking; null: Docker couldn't answer; else [{ name, state }]
    this.service = null;
    this.text = null; // what is shown; null: not read yet
    this.latest = null; // the last text read, which may be newer than what is shown
    this.behind = false; // latest has lines that are not shown
    this.error = null;
    this.jump = false; // scroll to the end after the next drawing, once
    this.paused = false;
    this.off = false;
    this.gen = 0; // the read that counts: a newer service or a close makes older ones void
    this.reading = 0;
    this.mem = null; // what the last key left, for the next (keyPlan)
    this.nav = 0; // the last navigation (a key, End, a new service): a retry of an older one stops
    this.asking = false;
    this.closed = false;
    this.ask(cx);
    this.timer = cx.timer.every(EVERY, (cx) => this.tick(cx));
  }

  close() {
    this.closed = true;
    this.timer?.cancel();
    this.scroll?.release();
  }

  // Whether a command may start now: someone can see the viewer, and the feature is on.
  eligible() {
    return polling({ enabled: stacks.enabled(), visible: window()?.visible, active: window()?.active });
  }

  // The project's services and how each is. Run again each tick, so the dots follow the containers.
  ask(cx) {
    if (this.asking || this.closed || !this.eligible()) return;
    this.asking = true;
    const n = props()?.logs ?? {};
    cx.spawn(async (cx) => {
      const list = await stacks.services(n.project, n.on);
      this.asking = false;
      if (this.closed) return;
      // A failed answer keeps the services already known.
      if (list === null && Array.isArray(this.services)) return;
      const changed = JSON.stringify(list) !== JSON.stringify(this.services);
      this.services = list;
      // The first service, also when the list was empty or failed before; one that is gone gives way to the first.
      if (list?.length && !list.some((s) => s.name === this.service)) {
        this.pick(list.some((s) => s.name === n.service) && !this.service ? n.service : list[0].name, cx);
      }
      if (changed) cx.notify();
    });
  }

  tick(cx) {
    if (this.closed) return;
    this.settle(cx);
    const enabled = stacks.enabled();
    const paused = !this.eligible();
    const changed = this.off !== !enabled || this.paused !== paused;
    // Off takes what was read off the screen too: closing is not the only way to remove it.
    // A read still on its way is void too: it would put the text back when the switch is turned on again.
    if (!enabled && !this.off) { this.text = this.latest = this.error = null; this.behind = false; this.gen++; this.reading = 0; }
    this.off = !enabled;
    this.paused = paused;
    if (changed) cx.notify();
    if (this.off || this.paused) return;
    this.ask(cx);
    if (this.service && !this.reading) this.read(cx);
  }

  read(cx) {
    if (this.closed || !this.service || !this.eligible()) return;
    const n = props()?.logs ?? {};
    const gen = ++this.gen;
    const service = this.service;
    this.reading = gen;
    cx.spawn(async (cx) => {
      const r = await stacks.logs(n.project, service, n.on);
      if (this.reading === gen) this.reading = 0;
      if (this.closed || this.gen !== gen) return;
      let changed = false;
      if (r.error) {
        changed = this.error !== r.error;
        this.error = r.error;
      } else {
        changed = this.error !== null;
        this.error = null;
        this.latest = r.text;
        if (r.text !== this.text) {
          if (following(this.text, this.scroll.offset().y, this.scroll.viewport_size().height, this.scroll.content_size().height)) {
            this.text = r.text;
            this.behind = false;
            this.jump = true;
          } else this.behind = true;
          changed = true;
        } else if (this.behind) {
          this.behind = false;
          changed = true;
        }
      }
      if (changed) cx.notify();
    });
  }

  // A service to show: nothing of the last one stays.
  pick(name, cx) {
    // Before read()'s guard: an answer for the last service must not show under this one while paused.
    this.gen++;
    this.nav++;
    this.reading = 0;
    this.service = name;
    this.text = null;
    this.latest = null;
    this.behind = false;
    this.error = null;
    this.read(cx);
  }

  choose(name, cx) {
    if (name !== this.service) this.pick(name, cx);
  }

  // Held output replaces what is shown once the view is at its end again, however it got there: the wheel,
  // the scrollbar or the keys. A tick looks too, also while paused.
  settle(cx) {
    if (this.closed || !this.behind || this.latest === null) return;
    if (!atEnd(this.scroll.offset().y, this.scroll.viewport_size().height, this.scroll.content_size().height)) return;
    this.text = this.latest;
    this.behind = false;
    this.jump = true;
    cx.notify();
  }

  // A moment after a scroll, when the new position has been laid out.
  settleSoon(cx) {
    cx.timer.after(150, (cx) => this.settle(cx));
  }

  // To the newest line, and following again.
  end(cx) {
    this.nav++;
    if (this.latest !== null) this.text = this.latest;
    this.behind = false;
    this.jump = true;
    cx.notify();
  }

  key(e, cx) {
    if (e.key === "end") this.end(cx);
    else {
      const count = (this.text ?? "").split("\n").length;
      const { y } = this.scroll.offset(), { height } = this.scroll.viewport_size(), content = this.scroll.content_size().height;
      if (keyTarget(e.key, y, height, content, count) === null) return false;
      this.nav++;
      const to = keyPlan(e.key, { offset: y, viewport: height, content, count }, this.mem);
      this.go(e.key, to, 0, keyStep(height, content, count), count, cx);
    }
    cx.stop_propagation();
    return true;
  }

  // Scrolls to a line, and looks a moment later how the view moved: if it did not go the way asked (the line was
  // already in view, or the estimate was on the wrong side) and there are lines left that way, it tries a line
  // further each time, up to MOVES times. `origin` is where the view was when the key came: a try that moved it
  // the wrong way still counts as not having moved.
  go(key, target, tries, step, count, cx, origin = this.scroll.offset().y) {
    const nav = this.nav;
    this.scroll.scroll_to_item(target);
    // The request runs when the area is laid out again, and a quiet log would not draw: ask for it.
    cx.notify();
    cx.timer.after(150, (cx) => {
      if (this.closed || this.nav !== nav) return;
      const down = key === "down" || key === "pagedown";
      const left = down ? target < count - 1 : target > 0;
      const done = keyDone(key, target, origin, this.scroll.offset().y);
      this.mem = done.mem;
      if (!done.right && left && tries < MOVES) this.go(key, escalate(key, target, count, tries, step), tries + 1, step, count, cx, origin);
      else this.settle(cx);
    });
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const n = p.logs ?? {};
    const say = (text, error = false) => C.message(t, text, error);
    const lines = this.text ? this.text.split("\n") : [];
    if (this.jump && lines.length) {
      // The marker after the last line, not the line: a last line taller than the view would be shown from its top.
      this.scroll.scroll_to_item(lines.length);
      this.jump = false;
    }

    let body;
    if (this.off) body = say("Docker and DDEV in Spaces is off");
    else if (this.services === undefined) body = say("Loading services…");
    else if (this.services === null) body = say("Couldn’t read the services. Is Docker running?", true);
    else if (!this.services.length) body = say("No services");
    else if (this.error && this.text === null) body = say(this.error, true);
    else if (this.text === null) body = say("Loading logs…");
    else if (!this.text) body = say("No output");
    else {
      body = v_flex().id("logs-lines").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(8)
        .font_family(settings().font_family).text_size(12).text_color(t.foreground)
        .on_scroll_wheel((_e, cx) => this.settleSoon(cx))
        .children([...lines.map((l) => div().child(l || " ")), div().h(1).flex_none()]);
    }

    const color = { running: t.ansi2, partial: t.ansi3, stopped: t.dim };
    const chip = (s) => [s.name,
      h_flex().gap(6).items_center().child(div().size(7).rounded(4).flex_none().bg(color[s.state])).child(s.name),
      { name: `${s.name}, ${STATE[s.state]}`, tip: STATE[s.state] }];

    const shown = this.text && !this.off;
    const footer = h_flex().flex_none().h(20).gap(8).items_center().text_size(11).text_color(t.dim);
    if (shown && this.behind) footer.child("New output below").child(C.link(t, "logs-end", "Jump to the end", (cx) => this.end(cx)));
    else if (shown) footer.child(this.paused ? "Paused while Herdr is in the background" : `Last ${stacks.LOG_TAIL} lines, updated every ${EVERY / 1000} seconds`);

    return v_flex().id("logs").track_focus(this.handle).gap(12)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); }
        else this.key(e, cx);
      })
      .size_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(n.stack ? `${names.stack(n.stack)} logs` : "Logs"))
        .child(C.esc(t, () => closeOverlay(p.overlay))))
      .when(this.services?.length > 0 && !this.off, (el) => el.child(
        h_flex().id("logs-services").flex_none().overflow_x_scroll().child(
          C.segmented(t, "logs-service", this.services.map(chip), this.service, (name, cx) => this.choose(name, cx)))))
      .child(v_flex().flex_1().min_h(0).rounded(8).border_1().border_color(t.border).bg(t.background).child(body))
      .when(Boolean(this.error && this.text !== null && !this.off), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(this.error)))
      .child(footer);
  }
}
