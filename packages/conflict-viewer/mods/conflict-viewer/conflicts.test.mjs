import test from "node:test";
import assert from "node:assert/strict";
import { hasMarkers, kindLabel, parseMarkers, parseUnmerged, resolve } from "./conflicts.js";

const plain = ["a", "<<<<<<< HEAD", "ours 1", "ours 2", "=======", "theirs 1", ">>>>>>> feature", "z", ""].join("\n");

test("finds a hunk and its labels", () => {
  const { ok, hunks } = parseMarkers(plain);
  assert.equal(ok, true);
  assert.equal(hunks.length, 1);
  assert.deepEqual(hunks[0].ours, ["ours 1", "ours 2"]);
  assert.deepEqual(hunks[0].theirs, ["theirs 1"]);
  assert.equal(hunks[0].base, null);
  assert.equal(hunks[0].oursLabel, "HEAD");
  assert.equal(hunks[0].theirsLabel, "feature");
  assert.equal(hunks[0].start, 1);
  assert.equal(hunks[0].end, 6);
});

test("reads the base of a diff3 hunk", () => {
  const text = ["<<<<<<< HEAD", "o", "||||||| base", "b", "=======", "t", ">>>>>>> x"].join("\n");
  const { ok, hunks } = parseMarkers(text);
  assert.equal(ok, true);
  assert.deepEqual(hunks[0].base, ["b"]);
  assert.deepEqual(hunks[0].theirs, ["t"]);
});

test("resolves one side or both", () => {
  assert.equal(resolve(plain, 0, "ours"), "a\nours 1\nours 2\nz\n");
  assert.equal(resolve(plain, 0, "theirs"), "a\ntheirs 1\nz\n");
  assert.equal(resolve(plain, 0, "both"), "a\nours 1\nours 2\ntheirs 1\nz\n");
});

test("resolves the chosen hunk of several", () => {
  const two = ["<<<<<<< A", "1", "=======", "2", ">>>>>>> B", "mid", "<<<<<<< A", "3", "=======", "4", ">>>>>>> B"].join("\n");
  assert.equal(resolve(two, 1, "theirs"), ["<<<<<<< A", "1", "=======", "2", ">>>>>>> B", "mid", "4"].join("\n"));
  assert.equal(resolve(two, 0, "ours"), ["1", "mid", "<<<<<<< A", "3", "=======", "4", ">>>>>>> B"].join("\n"));
});

test("keeps CRLF line endings", () => {
  const crlf = plain.replaceAll("\n", "\r\n");
  const { ok, hunks } = parseMarkers(crlf);
  assert.equal(ok, true);
  assert.equal(hunks[0].oursLabel, "HEAD");
  assert.equal(resolve(crlf, 0, "theirs"), "a\r\ntheirs 1\r\nz\r\n");
});

test("a hunk that is missing or a bad choice resolves to nothing", () => {
  assert.equal(resolve(plain, 1, "ours"), null);
  assert.equal(resolve(plain, 0, "nothing"), null);
});

test("broken markers are not ok", () => {
  assert.equal(parseMarkers("<<<<<<< a\nx\n=======\ny\n").ok, false);
  assert.equal(parseMarkers("<<<<<<< a\n<<<<<<< b\n").ok, false);
  assert.equal(parseMarkers("x\n>>>>>>> b\n").ok, false);
  assert.equal(resolve("<<<<<<< a\nx\n", 0, "ours"), null);
});

test("text with no markers has no hunks", () => {
  assert.deepEqual(parseMarkers("just text\n=======\nmore\n"), { ok: true, hunks: [] });
  assert.equal(hasMarkers("just text\n=======\nmore\n"), false);
  assert.equal(hasMarkers(plain), true);
  assert.equal(hasMarkers("x\n>>>>>>> lost end\n"), true);
});

test("reads the unmerged entries of a porcelain v2 status", () => {
  const out = [
    "1 .M N... 100644 100644 100644 aaa bbb tracked.txt",
    "u UU N... 100644 100644 100644 100644 h1 h2 h3 src/a file.js",
    "u DU N... 100644 000000 100644 100644 h1 h2 h3 gone.txt",
    "",
  ].join("\0");
  assert.deepEqual(parseUnmerged(out), [{ xy: "UU", path: "src/a file.js" }, { xy: "DU", path: "gone.txt" }]);
  assert.equal(kindLabel("DU"), "Deleted by us");
  assert.equal(kindLabel("??"), "Unmerged");
});
