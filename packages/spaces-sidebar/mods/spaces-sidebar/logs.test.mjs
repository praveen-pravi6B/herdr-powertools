import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const { polling, atEnd, following, keyTarget, keyStep, escalate, keyPlan, keyDone } = functionsFrom(new URL("./logs.js", import.meta.url), {}, ["polling", "atEnd", "following", "keyTarget", "keyStep", "escalate", "keyPlan", "keyDone"]);
const { readServices, serviceState } = functionsFrom(new URL("./stacks.js", import.meta.url), {}, ["readServices", "serviceState"]);

const line = (service, state, status = "", oneoff = "False") => JSON.stringify({ service, oneoff, state, status });
const plain = (value) => JSON.parse(JSON.stringify(value));

test("the services of a project are each named once, in order, with how each is", () => {
  const out = [line("web", "running", "Up 2 hours"), line("db", "exited", "Exited (0) 1 hour ago"), line("web", "running", "Up 2 hours"), "", "not json", line("cache", "running", "Up 2 hours (unhealthy)")].join("\n");
  assert.deepEqual(plain(readServices(out)), [
    { name: "cache", state: "partial" },
    { name: "db", state: "stopped" },
    { name: "web", state: "running" },
  ]);
  assert.deepEqual(plain(readServices("")), []);
});

test("a service with several containers is running only when all are, and not unhealthy", () => {
  const c = (state, status = "") => ({ state, status });
  assert.equal(serviceState([c("running", "Up 1 minute"), c("running", "Up 1 minute (healthy)")]), "running");
  assert.equal(serviceState([c("running", "Up 1 minute"), c("exited", "Exited (1)")]), "partial");
  assert.equal(serviceState([c("running", "Up 1 minute (unhealthy)")]), "partial");
  assert.equal(serviceState([c("restarting", "Restarting (1)")]), "partial");
  assert.equal(serviceState([c("exited", "Exited (0)"), c("created", "Created")]), "stopped");
});

test("the log is read only while it can be seen and the feature is on", () => {
  assert.equal(polling({ enabled: true, visible: true, active: true }), true);
  assert.equal(polling({ enabled: false, visible: true, active: true }), false);
  assert.equal(polling({ enabled: true, visible: false, active: true }), false);
  assert.equal(polling({ enabled: true, visible: true, active: false }), false);
  assert.equal(polling({ enabled: true, visible: undefined, active: undefined }), false);
});

test("a view is at its end within a few pixels of it, or when there is nothing to scroll", () => {
  assert.equal(atEnd(0, 0, 0), true);
  assert.equal(atEnd(600, 400, 1000), true);
  assert.equal(atEnd(540, 400, 1000), false, "60 px back is a reader, not the end");
  assert.equal(atEnd(590, 400, 1000), true, "the padding under the last line is the end");
  assert.equal(atEnd(100, 400, 1000), false);
});

test("new text replaces what is shown only for the first text or a view at its end", () => {
  assert.equal(following(null, 100, 400, 1000), true, "a service just chosen starts at its end whatever was scrolled before");
  assert.equal(following("lines", 600, 400, 1000), true, "at the end");
  assert.equal(following("lines", 100, 400, 1000), false, "scrolled back to read an error: it stays as it is");
});

test("one-off containers are not services", () => {
  const out = [line("web", "running", "Up 1 hour"), line("migrate", "exited", "Exited (0)", "True"), line("web", "exited", "Exited (0)", "True")].join("\n");
  assert.deepEqual(plain(readServices(out)), [{ name: "web", state: "running" }]);
});

test("a key scrolls from where the view is, also after the pointer moved it", () => {
  // 300 lines of 20 px, a view of 400 px: 20 lines show, a page is 19.
  const at = (key, offset) => keyTarget(key, offset, 400, 6000, 300);
  assert.equal(at("pagedown", 0), 38, "from the top, one page below the last line shown (19)");
  assert.equal(at("pageup", 3000), 131, "from the middle, one page above the first line shown (150)");
  assert.equal(at("down", 0), 24, "a quarter of the view (5 lines) past the last line shown (19)");
  assert.equal(at("up", 3000), 145, "5 lines before the first line shown (150)");
  assert.equal(at("home", 3000), 0);
  assert.equal(at("pagedown", 5600), 299, "not past the last line");
  assert.equal(at("pageup", 0), 0, "not before the first");
  assert.equal(at("x", 0), null);
  assert.equal(keyTarget("down", 0, 0, 0, 0), null, "nothing to scroll");
});

test("the output of a service is the last lines of all its containers", () => {
  const out = Array.from({ length: 650 }, (_, i) => `l${i}`).join("\n");
  const { logs } = functionsFrom(new URL("./stacks.js", import.meta.url), {
    sh: async () => ({ code: 0, stdout: out + "\n", stderr: "" }),
  }, ["logs"]);
  return logs("p", "web", null).then((r) => {
    const lines = r.text.split("\n");
    assert.equal(lines.length, 300);
    assert.equal(lines[0], "l350");
    assert.equal(lines[299], "l649");
  });
});

// A scroll area of lines of the given heights, which moves as `scroll_to_item` does: by as little as brings the
// line in, and not at all for a line already in view.
function area(heights, viewport) {
  const tops = heights.map((_, i) => heights.slice(0, i).reduce((a, b) => a + b, 0));
  const content = tops.at(-1) + heights.at(-1);
  const view = { offset: 0 };
  return {
    view, content, count: heights.length, viewport,
    reveal(i) {
      if (tops[i] < view.offset) view.offset = tops[i];
      else if (tops[i] + heights[i] > view.offset + viewport) view.offset = tops[i] + heights[i] - viewport;
    },
  };
}

// One key press as logs.js does it: the plan, then a try further for as long as the view did not go the way asked.
function press(a, key) {
  const step = keyStep(a.viewport, a.content, a.count);
  const view = () => ({ offset: a.view.offset, viewport: a.viewport, content: a.content, count: a.count });
  let target = keyPlan(key, view(), a.mem);
  const origin = a.view.offset;
  for (let tries = 0; ; tries++) {
    a.reveal(target);
    const done = keyDone(key, target, origin, a.view.offset);
    a.mem = done.mem;
    const left = key.endsWith("down") ? target < a.count - 1 : target > 0;
    if (done.right || !left || tries >= 8) return;
    target = escalate(key, target, a.count, tries, step);
  }
}

test("a key moves the view the way asked each time, also when the lines are very uneven", () => {
  // 299 lines of 20 px and a last one of 6020 px: the average line height is far from the lines in view.
  const a = area([...Array(299).fill(20), 6020], 400);
  let last = -1;
  for (let i = 0; i < 400 && a.view.offset < a.content - a.viewport; i++) {
    press(a, "down");
    assert.ok(a.view.offset > last, `press ${i} moved the view down`);
    last = a.view.offset;
  }
  assert.equal(a.view.offset, a.content - a.viewport, "reaches the end");
  for (let i = 0; i < 400 && a.view.offset > 0; i++) {
    const before = a.view.offset;
    press(a, "up");
    assert.ok(a.view.offset < before, `up press ${i} moved the view up`);
  }
  assert.equal(a.view.offset, 0, "and back to the start");
});

test("after the scrollbar moved the view, the first key goes the right way and the next ones are exact", () => {
  const a = area([...Array(299).fill(20), 6020], 400);
  a.view.offset = 3000;
  a.mem = { line: 1, edge: "bottom", offset: 100 }; // what an earlier key left: no longer where the view is
  const before = a.view.offset;
  press(a, "down");
  assert.ok(a.view.offset > before, "down goes down");
  const exact = keyPlan("down", { offset: a.view.offset, viewport: 400, content: a.content, count: 300 }, a.mem);
  assert.equal(exact, a.mem.line + 1, "the next one is the neighbour of the line brought in");
});

test("a key that moves the view the wrong way is told so, and what it left is the edge it came in from", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(keyDone("down", 25, 560, 500))), { right: false, wrong: true, mem: { line: 25, edge: "top", offset: 500 } });
  assert.deepEqual(JSON.parse(JSON.stringify(keyDone("down", 25, 100, 220))), { right: true, wrong: false, mem: { line: 25, edge: "bottom", offset: 220 } });
  assert.deepEqual(JSON.parse(JSON.stringify(keyDone("up", 5, 100, 100))), { right: false, wrong: false, mem: null });
});

test("a try after a key that moved nothing goes further each time, inside the lines", () => {
  assert.equal(escalate("down", 10, 100, 0, 5), 15);
  assert.equal(escalate("down", 15, 100, 1, 5), 25);
  assert.equal(escalate("up", 50, 100, 2, 5), 30);
  assert.equal(escalate("down", 95, 100, 3, 5), 99);
  assert.equal(escalate("pageup", 3, 100, 3, 5), 0);
  assert.equal(keyStep(400, 6000, 300), 5);
  assert.equal(keyStep(0, 0, 0), 1);
});

test("a service named like an option is still a service, and a remote failure names no machine", async () => {
  const mod = new URL("./stacks.js", import.meta.url);
  const { LOGS } = functionsFrom(mod, {}, ["LOGS"]);
  assert.match(LOGS, / -- "\$2"/);
  const failing = functionsFrom(mod, { sh: async () => { throw new Error("secret-box timed out"); } }, ["logs"]);
  assert.doesNotMatch((await failing.logs("p", "web", "secret-box")).error, /secret-box/);
  assert.match((await failing.logs("p", "web", null)).error, /timed out/);
});

test("End, or a new service, ends a key's retries: the last navigation wins", () => {
  const timers = [];
  const { Logs } = functionsFrom(new URL("./logs.js", import.meta.url), {}, ["Logs"]);
  const l = Object.create(Logs.prototype);
  const jumps = [];
  l.nav = 0; l.closed = false; l.mem = null; l.latest = "a"; l.behind = false; l.text = "a";
  l.scroll = { offset: () => ({ y: 100 }), scroll_to_item: (i) => jumps.push(i), viewport_size: () => ({ height: 400 }), content_size: () => ({ height: 6000 }) };
  const cx = { notify() {}, timer: { after: (_ms, f) => timers.push(f) } };
  l.go("pageup", 5, 0, 5, 300, cx);       // a key whose check is still waiting
  l.end(cx);                              // End comes first
  const before = jumps.length;
  timers.shift()(cx);                     // the key's check runs now
  assert.equal(jumps.length, before, "the old key tries nothing further");
  assert.equal(timers.length, 0);
});
