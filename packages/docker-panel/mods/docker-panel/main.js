import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, VirtualListScrollHandle, ScrollHandle } from "gpui-base";
import { exec, panes, focused, theme, run, checking, notify, nextCommand, openOverlay, settings, spaces, window as appWindow } from "herdr";

const MOD = "docker-panel";
const TICK = 5000;
const ROW = 32;

const STATUS_COLORS = {
  running: "working",
  exited: "dim",
  paused: "blocked",
  restarting: "working",
  created: "muted",
  removing: "dim",
  dead: "blocked",
};

function ago(seconds) {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function parseStatus(status) {
  const m = status.match(/^Up (\d+)/);
  if (m) return "running";
  if (status.startsWith("Exited")) return "exited";
  if (status.startsWith("Paused")) return "paused";
  if (status.startsWith("Created")) return "created";
  if (status.startsWith("Restarting")) return "restarting";
  return "unknown";
}

export default class DockerPanel extends View {
  init(_props, cx) {
    this.containers = [];
    this.error = null;
    this.loading = false;
    this.selected = null;
    this.logs = null;
    this.logsId = null;
    this.logsLoading = false;
    this.scroll = VirtualListScrollHandle.new();
    this.logScroll = ScrollHandle.new();
    this.stick = true;
    this.size = { width: 300, height: 400 };
    this.split = 0.55;

    if (!checking()) {
      this.refresh(cx);
      cx.timer.every(TICK, (cx) => {
        if (!appWindow()?.visible) return;
        this.refresh(cx);
      });
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "refresh") this.refresh(cx);
        }
      });
    }
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const args = ["ps", "-a", "--format", "{{json .}}"];
        let r = await exec("/usr/local/bin/docker", args, { timeout: 10000 }).catch(() => null);
        if (!r) r = await exec("docker", args, { timeout: 10000 });
        if (r.code !== 0) {
          this.error = r.stderr.includes("Cannot connect") ? "Docker not running" : r.stderr.trim();
          this.containers = [];
        } else {
          const rows = [];
          for (const line of r.stdout.split("\n").filter(l => l.trim())) {
            try {
              const o = JSON.parse(line);
              rows.push({ id: o.ID, name: o.Names, image: o.Image, status: o.Status, ports: o.Ports, state: o.State || parseStatus(o.Status), created: o.CreatedAt, dir: (o.Labels ?? "").match(/com\.docker\.compose\.project\.working_dir=([^,]*)/)?.[1] ?? null });
            } catch {}
          }
          this.containers = rows;
          this.error = rows.length ? null : `No output (exit=${r.code} out=${r.stdout.slice(0, 120)} err=${r.stderr.slice(0, 120)})`;
        }
      } catch {
        this.error = "Docker not available";
        this.containers = [];
      }
      cx.notify();
    });
  }

  act(cx, id, action) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("docker", [action, id], { timeout: 30000 });
        if (r.code !== 0) notify({ title: `Docker ${action} failed`, body: r.stderr.trim(), level: "error" });
        else notify({ title: `Container ${action}ed`, body: id.slice(0, 12) });
      } catch (e) {
        notify({ title: `Docker ${action} failed`, body: String(e), level: "error" });
      }
      this.refresh(cx);
    });
  }

  viewLogs(cx, container) {
    if (this.logsId === container.id) {
      this.logs = null;
      this.logsId = null;
      cx.notify();
      return;
    }
    this.logsId = container.id;
    this.logsLoading = true;
    this.logs = null;
    this.stick = true;
    this.logGen = (this.logGen ?? 0) + 1;
    this.fetchLogs(cx, container.id, this.logGen);
    cx.notify();
  }

  fetchLogs(cx, id, gen) {
    cx.spawn(async (cx) => {
     try {
      let text;
      try {
        const r = await exec("sh", ["-c", 'docker logs --tail 300 "$1" 2>&1', "sh", id], { timeout: 15000 });
        text = r.stdout.trim() || r.stderr.trim() || "(no logs)";
      } catch {
        text = "(failed to read logs)";
      }
      if (this.logsId !== id || this.logGen !== gen) return;
      if (text !== this.logs) {
        const o = this.logScroll.offset(), v = this.logScroll.viewport_size(), c = this.logScroll.content_size();
        this.stick = !c.height || o.y + v.height >= c.height - 80;
        this.logs = text;
      }
      this.logsLoading = false;
      cx.notify();
      cx.timer.after(2000, (cx) => this.fetchLogs(cx, id, gen));
     } catch {}
    });
  }

  render(cx) {
    const t = theme();
    const folder = spaces().find(p => p.active)?.folder?.replace(/\/+$/, "");
    const inProject = (d) => d && folder && (d === folder || folder.startsWith(d + "/") || d.startsWith(folder + "/"));
    const containers = this.containers.filter(c => inProject(c.dir));

    const header = h_flex().h(32).px(10).gap(6).items_center().flex_none()
      .border_b(1).border_color(t.border)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Docker"))
      .child(div().text_size(11).text_color(t.dim).child(`${containers.filter(c => c.state === "running").length}/${containers.length}`))
      .child(div().flex_1())
      .child(
        div().id("docker-refresh").size(20).flex_none().flex().items_center().justify_center()
          .rounded(4).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx))
          .child(div().text_size(11).child("↻"))
      );

    if (this.error) {
      return v_flex().id("docker-root").size_full().bg(t.surface)
        .on_size_change((size, cx) => { this.size = size; cx.notify(); })
        .child(header)
        .child(v_flex().flex_1().items_center().justify_center().gap(6).p(16)
          .child(div().text_size(28).child("🐳"))
          .child(div().text_size(12).text_color(t.muted).child(this.error))
          .child(div().id("retry-btn").px(12).h(26).rounded(6).bg(t.raised).text_size(11).text_color(t.foreground)
            .flex().items_center().justify_center()
            .hover(s => s.bg(t.hover))
            .on_click((_e, cx) => this.refresh(cx))
            .child("Retry")));
    }

    if (!containers.length) {
      return v_flex().id("docker-root").size_full().bg(t.surface)
        .on_size_change((size, cx) => { this.size = size; cx.notify(); })
        .child(header)
        .child(v_flex().flex_1().items_center().justify_center().gap(4)
          .child(div().text_size(12).text_color(t.muted).child("No containers for this project")));
    }

    const listH = this.logsId ? Math.floor(this.size.height * this.split) - 32 : undefined;

    const containerRow = (c, i) => {
      const color = STATUS_COLORS[c.state] || "muted";
      const isRunning = c.state === "running";
      const isSelected = this.selected === c.id;
      const stop = (_e, cx) => cx.stop_propagation();
      const actionBtn = (id, label, action) =>
        div().id(id).px(6).h(20).rounded(4).text_size(10).text_color(t.dim)
          .bg(t.raised).hover(s => s.bg(t.hover).text_color(t.foreground))
          .flex().items_center().justify_center()
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); this.act(cx, c.id, action); })
          .child(label);

      return v_flex().id(`c-${c.id}`).px(10).py(4).gap(2).flex_none()
        .bg(isSelected ? t.selected : t.surface)
        .hover(s => s.bg(t.hover))
        .on_click((_e, cx) => { this.selected = isSelected ? null : c.id; cx.notify(); })
        .child(
          h_flex().gap(6).items_center()
            .child(div().size(7).rounded(4).flex_none().bg(t[color]))
            .child(div().text_size(12).text_color(t.foreground).truncate().flex_1().min_w(0).child(c.name))
            .child(div().text_size(10).text_color(t.dim).flex_none().child(c.id.slice(0, 8)))
        )
        .child(
          h_flex().gap(6).items_center().pl(13)
            .child(div().text_size(10.5).text_color(t.muted).truncate().flex_1().min_w(0).child(c.image))
            .child(div().text_size(10).text_color(t.dim).flex_none().child(c.status.split(" (")[0]))
        )
        .when(isSelected, el => el.child(
          h_flex().gap(4).pt(4).pl(13).items_center()
            .when(isRunning, el => el
              .child(actionBtn(`stop-${c.id}`, "Stop", "stop"))
              .child(actionBtn(`restart-${c.id}`, "Restart", "restart"))
              .child(actionBtn(`pause-${c.id}`, "Pause", "pause"))
            )
            .when(c.state === "exited" || c.state === "created", el => el
              .child(actionBtn(`start-${c.id}`, "Start", "start"))
              .child(actionBtn(`rm-${c.id}`, "Remove", "rm"))
            )
            .when(c.state === "paused", el => el
              .child(actionBtn(`unpause-${c.id}`, "Unpause", "unpause"))
            )
            .child(
              div().id(`logs-${c.id}`).px(6).h(20).rounded(4).text_size(10)
                .text_color(this.logsId === c.id ? t.foreground : t.dim)
                .bg(this.logsId === c.id ? t.selected : t.raised)
                .hover(s => s.bg(t.hover).text_color(t.foreground))
                .flex().items_center().justify_center()
                .on_mouse_down("left", stop)
                .on_click((_e, cx) => { cx.stop_propagation(); this.viewLogs(cx, c); })
                .child("Logs")
            )
        ));
    };

    const list = v_flex().id("docker-list").flex_1().min_h(0).overflow_y_scrollbar()
      .children(containers.map(containerRow));

    const logLines = (this.logsLoading ? "Loading..." : (this.logs ?? "")).split("\n");
    if (this.logsId && this.stick) this.logScroll.scroll_to_item(logLines.length - 1);
    const logsPane = this.logsId ? v_flex().flex_1().min_h(0).border_t(1).border_color(t.border)
      .child(
        h_flex().h(26).px(10).items_center().flex_none().bg(t.chrome)
          .child(div().text_size(11).text_color(t.muted).child(`Logs: ${containers.find(c => c.id === this.logsId)?.name ?? this.logsId.slice(0, 12)}`))
          .child(div().flex_1())
          .child(
            div().id("close-logs").size(18).flex_none().flex().items_center().justify_center()
              .rounded(4).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { this.logs = null; this.logsId = null; cx.notify(); })
              .child(div().text_size(10).child("✕"))
          )
      )
      .child(
        v_flex().id("docker-log-lines").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.logScroll).p(8).bg(t.background)
          .font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.foreground)
          .children(logLines.map(l => div().child(l || " ")))
      )
    : null;

    return v_flex().id("docker-root").size_full().bg(t.surface)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(header)
      .child(list)
      .when(logsPane !== null, el => el.child(logsPane));
  }
}
