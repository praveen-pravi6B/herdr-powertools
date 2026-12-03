import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, nextCommand, props, run, theme, window } from "herdr";

const MOD = "ytmusic-mini";
const IDLE = 32, FULL = 360;
const COMMANDS = ["toggle", "previous", "next", "like"];
const message = (e) => String(e?.message ?? e);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const URL = "https://music.youtube.com/";

async function helper(command, arg) {
  const args = ["-l", "JavaScript", `${appHome()}/mods/${MOD}/ytm.jxa`, command, ...(arg === undefined ? [] : [String(arg)])];
  const r = await exec("osascript", args, { timeout: 30000 });
  if (r.code !== 0) throw new Error(r.stderr?.trim() || "The YouTube Music helper did not answer.");
  return JSON.parse(r.stdout.trim());
}

export default class YouTubeMusicMini extends View {
  init(_props, cx) {
    this.block = props()?.statusBlock;
    this.player = {};
    this.width = null;
    this.busy = false;
    if (checking()) return;
    if (this.block) cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (COMMANDS.includes(command)) this.control(command, undefined, cx);
      }
    });
    cx.spawn(async (cx) => {
      await this.refresh(cx);
      for (;;) {
        await cx.sleep(this.block ? (this.player.running ? 2500 : 6000) : 1000);
        if (!this.busy && window()?.active !== false) await this.refresh(cx);
      }
    });
  }

  async refresh(cx, command = "state", arg) {
    this.busy = command !== "state";
    let state;
    try { state = await helper(command, arg); }
    catch (e) { state = { ok: false, error: message(e) }; }
    this.busy = false;
    this.player = state;
    const width = state.ok && state.running && state.track ? FULL : IDLE;
    if (this.block && width !== this.width) {
      this.width = width;
      run("layout.resize", { id: this.block, px: width });
    }
    cx.notify();
  }

  control(command, arg, cx) {
    if (command === "toggle" && this.player.track) { this.player = { ...this.player, playing: !this.player.playing }; cx.notify(); }
    cx.spawn((cx) => this.refresh(cx, command, arg));
  }

  start(cx) {
    this.starting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await exec("open", ["-a", "Brave Browser", URL]);
      for (let i = 0; i < 8 && !this.player.running; i++) { await cx.sleep(1500); await this.refresh(cx); }
      this.starting = false;
      cx.notify();
    });
  }

  render(cx) {
    return this.block ? this.statusBar() : this.panel();
  }

  button(t, id, icon, tip, onClick, tint, size = 28) {
    return div().id(`ytm-${id}`).size(size).flex_none().flex().items_center().justify_center().rounded(6)
      .text_color(tint ?? t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(`mods/${MOD}/${icon}.svg`).size(Math.round(size * 0.5)));
  }

  statusBar() {
    const t = theme();
    const s = this.player;
    const bar = h_flex().id("ytm-bar").size_full().min_w(0).px(3).gap(2).items_center().bg(t.chrome).border_t(1).border_color(t.border);
    if (s.ok && s.running && s.track) {
      const song = [s.track.title, s.track.artist].filter(Boolean).join(" · ");
      return bar
        .child(div().id("ytm-title").flex_1().min_w(0).h_full().flex().items_center().px(4).rounded(4).cursor_pointer()
          .hover((h) => h.bg(t.hover)).tooltip(`${song} — Open player`).on_click(() => run("mod.open", { name: MOD }))
          .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(song)))
        .child(this.button(t, "prev", "previous", "Previous", (cx) => this.control("previous", undefined, cx), undefined, 22))
        .child(this.button(t, "play", s.playing ? "pause" : "play", s.playing ? "Pause" : "Play", (cx) => this.control("toggle", undefined, cx), t.foreground, 22))
        .child(this.button(t, "next", "next", "Next", (cx) => this.control("next", undefined, cx), undefined, 22))
        .child(this.button(t, "like", "like", s.track.liked ? "Liked" : "Like", (cx) => this.control("like", undefined, cx), s.track.liked ? t.accent : undefined, 22));
    }
    const tip = s.ok === false && s.error ? s.error : "Open YouTube Music";
    return bar.child(this.button(t, "open", "play", tip, () => run("mod.open", { name: MOD }), s.ok === false ? t.blocked : t.dim, 24));
  }

  panel() {
    const t = theme();
    const s = this.player;
    const track = s.track;
    const text = (str, size, color, extra) => { const d = div().text_size(size).text_color(color).child(str); return extra ? extra(d) : d; };
    const pill = (id, label, onClick, primary) => div().id(`ytm-${id}`).px(14).h(30).flex().items_center().justify_center().rounded(8)
      .bg(primary ? t.accent : t.raised).text_color(primary ? t.background : t.foreground).text_size(12).cursor_pointer()
      .hover((h) => h.opacity(0.85)).on_click((_e, cx) => onClick(cx)).child(label);
    const root = v_flex().id("ytm-panel").size_full().p(20).gap(14).bg(t.surface);

    root.child(h_flex().items_center().gap(8)
      .child(text("YouTube Music", 14, t.foreground, (d) => d.font_semibold()))
      .child(div().flex_1())
      .when(s.running && s.ok, (el) => el.child(pill("show", `Show in ${s.browser}`, (cx) => this.control("show", undefined, cx)))));

    if (s.ok === false) {
      const steps = s.needsPermission ? s.error : s.needsSetting
        ? `Turn on "Allow JavaScript from Apple Events" once in ${s.browser}: ${s.browser === "Safari" ? "Develop > Developer Settings" : "View > Developer"}. Then this player controls the YouTube Music tab you already have open.`
        : s.error;
      return root.child(v_flex().flex_1().items_center().justify_center().gap(12)
        .child(text(steps, 12.5, t.blocked, (d) => d.text_center()))
        .child(pill("retry", "Try again", (cx) => this.refresh(cx), true)));
    }
    if (!s.running) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(12)
        .child(text("YouTube Music opens in Brave, where you are already signed in, and plays from there.", 12.5, t.muted, (d) => d.text_center()))
        .child(pill("start", this.starting ? "Opening…" : "Open YouTube Music", (cx) => this.start(cx), true)));
    }
    if (!s.signedIn) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(12)
        .child(text(`You are not signed in to YouTube Music in ${s.browser}. Sign in there and this view continues by itself.`, 12.5, t.muted, (d) => d.text_center()))
        .child(pill("signin", `Show in ${s.browser}`, (cx) => this.control("show", undefined, cx), true)));
    }
    if (!track) {
      return root.child(v_flex().flex_1().items_center().justify_center().gap(12)
        .child(text("Nothing is playing. Choose something in YouTube Music, or start here:", 12.5, t.muted))
        .child(h_flex().gap(8)
          .child(pill("home", "Home", (cx) => this.control("open", "https://music.youtube.com/", cx)))
          .child(pill("library", "Library", (cx) => this.control("open", "https://music.youtube.com/library", cx)))
          .child(pill("liked", "Liked songs", (cx) => this.control("open", "https://music.youtube.com/playlist?list=LM", cx)))));
    }

    const pct = track.duration ? Math.min(100, (track.position / track.duration) * 100) : 0;
    const sleeve = track.art ? image(track.art) : image(`mods/${MOD}/record.svg`);
    return root
      .child(v_flex().flex_1().items_center().justify_center().gap(10)
        .child(div().size(150).rounded(10).overflow_hidden().flex_none().bg(t.raised).child(sleeve.size_full()))
        .child(text(track.title, 15, t.foreground, (d) => d.font_semibold().max_w(400).truncate()))
        .child(text([track.artist, track.album].filter(Boolean).join(" · "), 12, t.muted, (d) => d.max_w(400).truncate())))
      .child(v_flex().gap(4)
        .child(div().h(4).w_full().rounded(2).bg(t.border).child(div().h_full().rounded(2).bg(t.accent).w(`${pct}%`)))
        .child(h_flex().child(text(clock(track.position), 10.5, t.dim)).child(div().flex_1()).child(text(clock(track.duration), 10.5, t.dim))))
      .child(h_flex().gap(10).items_center().justify_center()
        .child(this.button(t, "pvol", "previous", "Previous", (cx) => this.control("previous", undefined, cx), undefined, 36))
        .child(this.button(t, "pplay", s.playing ? "pause" : "play", s.playing ? "Pause" : "Play", (cx) => this.control("toggle", undefined, cx), t.foreground, 44))
        .child(this.button(t, "pnext", "next", "Next", (cx) => this.control("next", undefined, cx), undefined, 36))
        .child(this.button(t, "plike", "like", track.liked ? "Liked" : "Like", (cx) => this.control("like", undefined, cx), track.liked ? t.accent : undefined, 36)))
      .child(h_flex().gap(8).items_center().justify_center()
        .child(pill("vdown", "−", (cx) => this.control("volume", Math.max(0, (s.volume ?? 50) - 10), cx)))
        .child(text(`Volume ${s.volume ?? "–"}%`, 11.5, t.muted))
        .child(pill("vup", "+", (cx) => this.control("volume", Math.min(100, (s.volume ?? 50) + 10), cx))));
  }
}
