import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const { polling, atEnd, following, keyTarget } = functionsFrom(new URL("./logs.js", import.meta.url), {}, ["polling", "atEnd", "following", "keyTarget"]);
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
  assert.equal(atEnd(540, 400, 1000), true);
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
