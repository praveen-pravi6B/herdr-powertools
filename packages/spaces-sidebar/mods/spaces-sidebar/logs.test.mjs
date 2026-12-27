import test from "node:test";
import assert from "node:assert/strict";
import { functionsFrom } from "../../../../docs/tests/mod-view.mjs";

const { polling, atEnd, following } = functionsFrom(new URL("./logs.js", import.meta.url), {}, ["polling", "atEnd", "following"]);
const { readServices, serviceState } = functionsFrom(new URL("./stacks.js", import.meta.url), {}, ["readServices", "serviceState"]);

const line = (service, state, status = "") => JSON.stringify({ service, state, status });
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
