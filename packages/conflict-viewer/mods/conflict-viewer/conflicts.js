// Git conflict markers: finding the hunks of a file and choosing a side. No Herdr imports, so
// node can test it (conflicts.test.mjs).

const START = /^<{7}(?: (.*))?$/;
const BASE = /^\|{7}(?: (.*))?$/;
const MID = /^={7}$/;
const END = /^>{7}(?: (.*))?$/;
const bare = (line) => line.replace(/\r$/, "");

// → { ok, hunks: [{ start, end, ours, theirs, base, oursLabel, theirsLabel }] }
// `start` and `end` are the indexes of the marker lines. `ok` is false when the markers are
// nested or never close: such a file is only opened in the editor.
export function parseMarkers(text) {
  const lines = text.split("\n");
  const hunks = [];
  let cur = null, state = 0, ok = true;
  for (let i = 0; i < lines.length; i++) {
    const line = bare(lines[i]);
    const open = START.exec(line);
    if (open) {
      if (state !== 0) { ok = false; break; }
      cur = { start: i, end: -1, ours: [], theirs: [], base: null, oursLabel: open[1] ?? "", theirsLabel: "" };
      state = 1;
    } else if (state === 1 && BASE.test(line)) {
      cur.base = [];
      state = 2;
    } else if ((state === 1 || state === 2) && MID.test(line)) {
      state = 3;
    } else if (state === 3 && END.test(line)) {
      cur.end = i;
      cur.theirsLabel = END.exec(line)[1] ?? "";
      hunks.push(cur);
      cur = null;
      state = 0;
    } else if (state === 1) cur.ours.push(lines[i]);
    else if (state === 2) cur.base.push(lines[i]);
    else if (state === 3) cur.theirs.push(lines[i]);
    else if (START.test(line) || END.test(line)) { ok = false; break; }
  }
  if (state !== 0) ok = false;
  return { ok, hunks };
}

// Whether any line still looks like a conflict marker that opens or closes a hunk.
export const hasMarkers = (text) => text.split("\n").some((l) => START.test(bare(l)) || END.test(bare(l)));

// The text with hunk `index` replaced by one side: "ours", "theirs" or "both". Line endings stay
// as they are, because only "\n" splits. → null when there is no such hunk or the markers are broken.
export function resolve(text, index, choice) {
  const { ok, hunks } = parseMarkers(text);
  const h = hunks[index];
  if (!ok || !h) return null;
  const keep = choice === "ours" ? h.ours : choice === "theirs" ? h.theirs : choice === "both" ? [...h.ours, ...h.theirs] : null;
  if (!keep) return null;
  const lines = text.split("\n");
  lines.splice(h.start, h.end - h.start + 1, ...keep);
  return lines.join("\n");
}

const KINDS = {
  UU: "Both modified", AA: "Both added", DD: "Both deleted",
  AU: "Added by us", UA: "Added by them", DU: "Deleted by us", UD: "Deleted by them",
};
export const kindLabel = (xy) => KINDS[xy] ?? "Unmerged";
// A conflict with markers in the file; the others are a file one side added or deleted.
export const hasText = (xy) => xy === "UU" || xy === "AA";

// The unmerged entries of `git status --porcelain=v2 -z`: "u XY sub m1 m2 m3 mW h1 h2 h3 path".
export function parseUnmerged(out) {
  const files = [];
  for (const record of out.split("\0")) {
    if (!record.startsWith("u ")) continue;
    const f = record.split(" ");
    files.push({ xy: f[1], path: f.slice(10).join(" ") });
  }
  return files;
}
