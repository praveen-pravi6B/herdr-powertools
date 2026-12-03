import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, nextCommand, props, readTextFile, run, theme, window, writeTextFile } from "herdr";

const MOD = "ytmusic-mini";
const IDLE = 32, FULL = 360;
const COMMANDS = ["toggle", "previous", "next", "like"];
const message = (e) => String(e?.message ?? e);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const URL = "https://music.youtube.com/";
// The toolkit only turns an svg, so the cover turns by frames: 24 copies, 15 degrees apart (sips), made once a cover.
const TURNS = 72, STEP = 360 / TURNS, TICK_MS = 66;
const SPIN_SCRIPT = `d="$1/data/ytmusic-mini/spin/$2-${TURNS}"; [ -f "$d/done" ] && exit 0
mkdir -p "$d" && sips -Z 300 "$3" --out "$d/base.jpg" >/dev/null || exit 1
w=$(sips -g pixelWidth "$d/base.jpg" | awk '/pixelWidth/{print $2}')
seq 0 $((${TURNS}-1)) | xargs -P 4 -I{} sh -c 'sips -r $(({}*${STEP})) "$1/base.jpg" --out "$1/{}.jpg" >/dev/null && sips -c $2 $2 "$1/{}.jpg" >/dev/null' sh "$d" "$w"
touch "$d/done"
ls -t "$1/data/ytmusic-mini/spin" | tail -n +4 | while read x; do rm -rf "$1/data/ytmusic-mini/spin/$x"; done`;
const artKey = (art) => art.split("/").pop().replace(/\.jpg$/, "");
const PREF = () => `${appHome()}/data/ytmusic-mini/browser`;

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
    this.browsers = [];     // installed browsers that can be scripted
    this.pref = "";         // the one picked here; "" is any that has YouTube Music open
    this.menu = false;
    this.turn = 0;          // which of the TURNS frames of the cover shows
    this.spun = {};         // covers whose frames are made
    if (checking()) return;
    cx.timer.every(TICK_MS, (cx) => {
      if (!this.player.playing || !this.player.track?.art || !this.spun[this.player.track.art]) return;
      this.turn = (this.turn + 1) % TURNS;
      cx.notify();
    });
    cx.spawn(async (cx) => { await this.loadBrowsers(cx); });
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

  async loadBrowsers(cx) {
    try { const r = await helper("browsers"); this.browsers = r.browsers ?? []; this.pref = r.chosen ?? ""; cx.notify(); } catch {}
  }

  choose(name, cx) {
    this.pref = name;
    this.menu = false;
    cx.notify();
    cx.spawn(async (cx) => {
      let before = null;
      try { before = (await readTextFile(PREF())) ?? null; } catch {}
      try { await writeTextFile(PREF(), name, before); } catch {}
      this.starting = false;
      await this.refresh(cx);
    });
  }

  async refresh(cx, command = "state", arg) {
    this.busy = command !== "state";
    let state;
    try { state = await helper(command, arg); }
    catch (e) { state = { ok: false, error: message(e) }; }
    this.busy = false;
    this.player = state;
    const art = state.track?.art;
    if (art && !this.spun[art] && !this.spinning?.[art]) {
      this.spinning = { ...this.spinning, [art]: true };
      cx.spawn(async (cx) => {
        try {
          const r = await exec("sh", ["-c", SPIN_SCRIPT, "sh", appHome(), artKey(art), `${appHome()}/${art}`], { timeout: 60000 });
          if (r.code === 0) this.spun[art] = true;
        } catch {}
        cx.notify();
      });
    }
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
      await exec("open", ["-a", this.pref || this.browsers[0] || "Brave Browser", URL]);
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

  // The browser picker: a chip showing the one in use, and a list of what is installed.
  browserChip(t, s) {
    const label = this.pref || s.browser || "Any browser";
    return h_flex().id("ytm-browser").h(28).px(10).gap(5).items_center().rounded(14).bg(this.menu ? t.hover : t.raised)
      .text_color(this.menu ? t.foreground : t.muted).cursor_pointer().tooltip("Choose the browser")
      .hover((h) => h.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { this.menu = !this.menu; if (this.menu) cx.spawn((cx) => this.loadBrowsers(cx)); cx.notify(); })
      .child(div().text_size(11.5).child(label)).child(div().text_size(9).child("▾"));
  }

  browserMenu(t) {
    if (!this.menu) return null;
    const row = (id, label, on, pick) => h_flex().id(`ytm-pick-${id}`).h(30).px(12).gap(8).items_center().rounded(8).cursor_pointer()
      .text_color(on ? t.foreground : t.muted).hover((h) => h.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => this.choose(pick, cx))
      .child(div().w(12).text_size(11).text_color(t.accent).child(on ? "✓" : ""))
      .child(div().text_size(12.5).child(label));
    return v_flex().absolute().top(54).right(20).w(230).p(6).gap(2).rounded(12).bg(t.raised).border_1().border_color(t.border).shadow_lg()
      .child(div().px(12).pt(4).pb(2).text_size(10.5).text_color(t.dim).child("Play in"))
      .child(row("auto", "Any with YouTube Music open", this.pref === "", ""))
      .children(this.browsers.map((b) => row(b.replace(/\W+/g, "-"), b, this.pref === b, b)))
      .when(this.browsers.length === 0, (d) => d.child(div().px(12).py(6).text_size(11.5).text_color(t.muted).child("No supported browser found.")));
  }

  // The cover as it is turned now: a frame once they are made, the cover itself before.
  turned(art) {
    return art && this.spun[art] ? `data/ytmusic-mini/spin/${artKey(art)}-${TURNS}/${this.turn}.jpg` : art;
  }

  statusBar() {
    const t = theme();
    const s = this.player;
    const bar = h_flex().id("ytm-bar").size_full().min_w(0).px(3).gap(2).items_center().bg(t.chrome).border_t(1).border_color(t.border);
    if (s.ok && s.running && s.track) {
      const song = [s.track.title, s.track.artist].filter(Boolean).join(" · ");
      return bar
        .child(div().size(22).flex_none().ml(4).rounded_full().overflow_hidden().bg(t.raised)
          .child((s.track.art ? image(this.turned(s.track.art)) : image(`mods/${MOD}/record.svg`)).size_full().rounded_full())
          .child(div().absolute().top(9).left(9).size(4).rounded_full().bg(t.chrome)))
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
    const root = v_flex().id("ytm-panel").size_full().p(24).gap(14).bg(t.surface).relative();

    root.child(h_flex().items_center().gap(8)
      .child(text("YouTube Music", 14, t.foreground, (d) => d.font_semibold()))
      .child(div().flex_1())
      .child(this.browserChip(t, s))
      .when(s.running && s.ok, (el) => el.child(pill("show", `Show in ${s.browser}`, (cx) => this.control("show", undefined, cx)))));

    root.when(this.menu, (el) => el.child(this.browserMenu(t)));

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
        .child(text(`YouTube Music opens in ${this.pref || this.browsers[0] || "your browser"}, where you are already signed in, and plays from there.`, 12.5, t.muted, (d) => d.text_center()))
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

    const W = this.size?.width ?? 460;
    const art = track.art ? image(track.art) : null;
    const dur = track.duration || 0;
    const pos = Math.min(track.position || 0, dur || Infinity);
    const vol = s.volume ?? 50;
    const clamp = (x) => Math.max(0, Math.min(1, x));
    const at = (e) => clamp(e.local_position && e.bounds?.width ? e.local_position.x / e.bounds.width : 0);
    // Seek: press and drag to scrub; the jump is made once, when the button is let go.
    const frac = this.scrub ?? (dur ? Math.min(1, pos / dur) : 0);
    const shown = frac * dur;
    const endSeek = (cx) => {
      if (this.scrub == null) return;
      const to = this.scrub * dur;
      this.scrub = null;
      if (dur) { this.player = { ...this.player, track: { ...track, position: to } }; this.control("seek", to.toFixed(1), cx); }
      cx.notify();
    };
    const slider = (id, h, fraction, knobSize, show, handlers) => h_flex().h(h).relative().items_center()
      .child(div().absolute().left(0).right(0).top((h - 3) / 2).h(3).rounded_full().bg(t.border))
      .child(div().absolute().left(0).top((h - 3) / 2).h(3).rounded_full().bg(t.muted).w(`${fraction * 100}%`))
      .when(show, (d) => d.child(div().absolute().top((h - knobSize) / 2).left(`${fraction * 100}%`).ml(-knobSize / 2).size(knobSize).rounded_full().bg(t.foreground).shadow_lg()))
      .child(handlers(div().id(id).absolute().inset_0().cursor_pointer()));
    const seekBar = slider("ytm-seek", 16, frac, 11, this.scrub != null, (d) => d
      .on_mouse_down("left", (e, cx) => { if (!dur) return; this.scrub = at(e); cx.notify(); })
      .on_mouse_move((e, cx) => { if (this.scrub == null) return; if (e.pressed_button === "left") { this.scrub = at(e); cx.notify(); } else endSeek(cx); })
      .on_mouse_up("left", (_e, cx) => endSeek(cx))
      .on_window_mouse_up("left", (_e, cx) => endSeek(cx)));
    // Volume: the same, and the level follows the drag a few times a second.
    const vfrac = this.volDrag ?? vol / 100;
    const setVol = (f, cx, force) => {
      const v = Math.round(f * 100);
      this.volDrag = f;
      this.player = { ...this.player, volume: v };
      if (force || Date.now() - (this.volAt ?? 0) > 250) { this.volAt = Date.now(); this.control("volume", v, cx); }
      cx.notify();
    };
    const endVol = (cx) => { if (this.volDrag == null) return; const f = this.volDrag; this.volDrag = null; setVol(f, cx, true); this.volDrag = null; cx.notify(); };
    const volBar = slider("ytm-vol", 20, vfrac, 10, true, (d) => d
      .on_mouse_down("left", (e, cx) => setVol(at(e), cx))
      .on_mouse_move((e, cx) => { if (this.volDrag == null) return; if (e.pressed_button === "left") setVol(at(e), cx); else endVol(cx); })
      .on_mouse_up("left", (_e, cx) => endVol(cx))
      .on_window_mouse_up("left", (_e, cx) => endVol(cx))).w(220);
    const liked = Boolean(track.liked);
    const playBtn = div().id("ytm-pplay").size(60).flex_none().flex().items_center().justify_center().rounded_full()
      .text_color(t.foreground).cursor_pointer().tooltip(s.playing ? "Pause" : "Play")
      .hover((h) => h.bg(t.hover))
      .on_click((_e, cx) => this.control("toggle", undefined, cx))
      .child(svg(`mods/${MOD}/${s.playing ? "pause" : "play"}.svg`).size(30));
    const dim = (n) => div().absolute().left(0).right(0).top(W * 0.35 + n * (W * 0.07)).h(W * 0.07 + 1).bg(t.surface).opacity(0.12 + n * 0.12);

    const content = v_flex().size_full().px(28).pt(18).pb(22).gap(0)
      .child(h_flex().items_center()
        .child(div().flex_1())
        .child(this.browserChip(t, s)))
      .child(div().flex_1())
      .child(h_flex().justify_center()
        .child(div().size(250).flex_none().flex().items_center().justify_center().rounded_full().bg(t.border).shadow_lg()
          .opacity(s.playing ? 1 : 0.4)
          .child(div().size(244).relative().rounded_full().overflow_hidden().bg(t.raised)
            .child((art ? image(this.turned(track.art)) : image(`mods/${MOD}/record.svg`)).size_full().rounded_full())
            .child(div().absolute().top(64).left(64).size(116).rounded_full().border_2().border_color(t.surface).opacity(0.35))
            .child(div().absolute().top(22).left(22).size(200).rounded_full().border_1().border_color(t.surface).opacity(0.25))
            .child(div().absolute().top(105).left(105).size(34).rounded_full().bg(t.surface).border_4().border_color(t.border)))))
      .child(div().flex_1())
      .child(v_flex().items_center().gap(5)
        .child(text(track.title, 20, t.foreground, (d) => d.font_semibold().max_w(W - 56).truncate()))
        .child(text([track.artist, track.album].filter(Boolean).join(" · "), 13, t.muted, (d) => d.max_w(W - 56).truncate())))
      .child(div().h(18))
      .child(v_flex().gap(2)
        .child(seekBar)
        .child(h_flex().child(text(clock(shown), 11, t.dim)).child(div().flex_1()).child(text(`-${clock(Math.max(0, dur - shown))}`, 11, t.dim))))
      .child(div().h(14))
      .child(h_flex().gap(18).items_center().justify_center()
        .child(this.button(t, "plike", liked ? "heart-filled" : "like", liked ? "Liked" : "Like", (cx) => { this.player = { ...this.player, track: { ...track, liked: !liked } }; this.control("like", undefined, cx); }, liked ? t.accent : undefined, 40))
        .child(this.button(t, "pvol", "previous", "Previous", (cx) => this.control("previous", undefined, cx), t.foreground, 44))
        .child(playBtn)
        .child(this.button(t, "pnext", "next", "Next", (cx) => this.control("next", undefined, cx), t.foreground, 44))
        .child(this.button(t, "pmute", vol === 0 ? "mute" : "volume", this.showVol ? "Hide volume" : "Volume", (cx) => { this.showVol = !this.showVol; cx.notify(); }, this.showVol ? t.accent : undefined, 40)))
      .child(div().h(16))
      .child(h_flex().h(20).gap(10).items_center().justify_center()
        .when(Boolean(this.showVol), (el) => el
          .child(volBar)
          .child(div().w(36).child(text(`${Math.round(vfrac * 100)}%`, 11, t.muted)))))
      .child(div().h(14))
      .when(Boolean(track.next), (el) => el.child(h_flex().id("ytm-next-up").h(44).px(14).gap(10).items_center().rounded(12).bg(t.raised)
        .cursor_pointer().hover((h) => h.bg(t.hover)).tooltip("Play next")
        .on_click((_e, cx) => this.control("next", undefined, cx))
        .child(text("Next up", 11, t.dim, (d) => d.flex_none()))
        .child(v_flex().flex_1().min_w(0)
          .child(text(track.next.title, 12.5, t.foreground, (d) => d.truncate()))
          .child(text(track.next.artist, 11, t.muted, (d) => d.truncate())))
        .child(svg(`mods/${MOD}/next.svg`).size(14).text_color(t.muted))));

    return v_flex().id("ytm-panel").size_full().bg(t.surface).relative().overflow_hidden()
      .on_size_change((size, cx) => { if (!this.size || Math.abs(size.width - this.size.width) > 1) { this.size = size; cx.notify(); } })
      .when(Boolean(art), (el) => el.child(div().absolute().top(0).left(0).size(W).opacity(s.playing ? 0.14 : 0.05).child(image(track.art).size_full())))
      .children(art ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(dim) : [])
      .child(content)
      .children(this.menu ? [this.browserMenu(t)] : []);
  }
}
