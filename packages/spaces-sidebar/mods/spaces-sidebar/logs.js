// The recent output of one service of a Docker Compose stack, opened from a space's menu ("View logs for …")
// as a dialog with props { logs: { title, project, on? } }. The services are chosen at the top, each with a
// dot for how it is: green running, amber partly running or unhealthy, grey stopped (the sidebar's
// colors; the tooltip and the label say it in words). The chosen one's last LOG_TAIL lines (stacks.js) are
// read again every EVERY ms, only while this could be seen: the window is shown and active, and Docker and
// DDEV in Spaces is on. Otherwise a tick does nothing, and the first tick after reads. A view that is not at
// the end keeps the text it shows, so an error that was scrolled back to stays where it is, and says
// "New output below" with a way to the end. Up, Page Up, Page Down, Home and End scroll it; Esc closes.

import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { props, closeOverlay, theme, settings, window } from "herdr";
import * as C from "./controls.js";
import * as stacks from "./stacks.js";

export const EVERY = 2000;
// Within this many pixels of the end counts as at the end.
const NEAR = 80;
// How many lines Page Up and Page Down move.
const PAGE = 20;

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
    this.at = 0; // the line the keys scrolled to last
    this.paused = false;
    this.off = false;
    this.gen = 0; // the read that counts: a newer service or a close makes older ones void
    this.reading = 0;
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

  // The project's services and how each is. Run again each tick, so the dots follow the containers.
  ask(cx) {
    if (this.asking) return;
    this.asking = true;
    const n = props()?.logs ?? {};
    cx.spawn(async (cx) => {
      const list = await stacks.services(n.project, n.on);
      this.asking = false;
      if (this.closed) return;
      const first = this.services === undefined || this.services === null;
      // A failed answer keeps the services already known.
      if (list === null && Array.isArray(this.services)) return;
      const changed = JSON.stringify(list) !== JSON.stringify(this.services);
      this.services = list;
      if (first && list?.length) {
        this.service = list.some((s) => s.name === n.service) ? n.service : list[0].name;
        this.read(cx);
      }
      if (changed) cx.notify();
    });
  }

  tick(cx) {
    if (this.closed) return;
    const enabled = stacks.enabled();
    const paused = !polling({ enabled, visible: window()?.visible, active: window()?.active });
    const changed = this.off !== !enabled || this.paused !== paused;
    this.off = !enabled;
    this.paused = paused;
    if (changed) cx.notify();
    if (this.off || this.paused) return;
    this.ask(cx);
    if (this.service && !this.reading) this.read(cx);
  }

  read(cx) {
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

  choose(name, cx) {
    if (name === this.service) return;
    this.service = name;
    this.text = null;
    this.latest = null;
    this.behind = false;
    this.error = null;
    this.read(cx);
  }

  // To the newest line, and following again.
  end(cx) {
    if (this.latest !== null) this.text = this.latest;
    this.behind = false;
    this.jump = true;
    cx.notify();
  }

  key(e, cx) {
    const last = Math.max(0, (this.text ?? "").split("\n").length - 1);
    const to = { pageup: () => this.at - PAGE, pagedown: () => this.at + PAGE, up: () => this.at - 1, down: () => this.at + 1, home: () => 0 }[e.key];
    if (e.key === "end") this.end(cx);
    else if (to) {
      this.at = Math.min(last, Math.max(0, to()));
      this.scroll.scroll_to_item(this.at);
    } else return false;
    cx.stop_propagation();
    return true;
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const n = p.logs ?? {};
    const say = (text, error = false) => C.message(t, text, error);
    const lines = this.text ? this.text.split("\n") : [];
    if (this.jump && lines.length) {
      this.scroll.scroll_to_item(lines.length - 1);
      this.at = lines.length - 1;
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
        .children(lines.map((l) => div().child(l || " ")));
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
      .child(h_flex().items_center().child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(n.title ?? "Logs"))
        .child(C.esc(t, () => closeOverlay(p.overlay))))
      .when(this.services?.length > 0 && !this.off, (el) => el.child(
        h_flex().id("logs-services").flex_none().overflow_x_scroll().child(
          C.segmented(t, "logs-service", this.services.map(chip), this.service, (name, cx) => this.choose(name, cx)))))
      .child(v_flex().flex_1().min_h(0).rounded(8).border_1().border_color(t.border).bg(t.background).child(body))
      .when(Boolean(this.error && this.text !== null), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(this.error)))
      .child(footer);
  }
}
