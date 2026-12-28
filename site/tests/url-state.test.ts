import assert from "node:assert/strict";
import test from "node:test";
import { drawerDepth, onDrawerEntry, updateQuery, pickQuery } from "../components/url-state";
import { trialForKey } from "../src/selection";

// Protects: opening the drawer or moving through it leaves the leaderboard and the matrix alone, because the slice they
// read stays the same string. Red when a drawer change reaches that slice, or a filter change does not.
test("the board's slice of the URL ignores the drawer and unknown keys, and follows its own", () => {
  const board = (search: string) => pickQuery(search, ["security", "pillar", "topic"]);
  assert.equal(board("?topic=lending&security=0"), "security=0&topic=lending");
  assert.equal(board("?d=%7B%22run%22%3A1%7D&security=0&topic=lending&mode=agent"), "security=0&topic=lending");
  assert.equal(board("?pillar=act&topic=lending&security=0"), "security=0&pillar=act&topic=lending");
  assert.equal(board("?d=x"), "");
});

test("arrow keys step through a task's trials, stop at the ends, and leave typing and browser shortcuts alone", () => {
  const trials = [{ trial: 1 }, { trial: 2 }, { trial: 5 }];
  const press = (key: string, run: number, change: object = {}) => trialForKey({ key, altKey: false, ctrlKey: false, metaKey: false,
    shiftKey: false, defaultPrevented: false, target: null, ...change }, trials, run);
  assert.deepEqual([press("ArrowRight", 1), press("ArrowRight", 2), press("ArrowLeft", 5)], [2, 5, 2]);
  assert.deepEqual([press("ArrowLeft", 1), press("ArrowRight", 5), press("Enter", 1)], [undefined, undefined, undefined]);
  for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) assert.equal(press("ArrowRight", 1, { [modifier]: true }), undefined, modifier);
  const inside = (tag: string) => ({ target: { closest: (selector: string) => selector.split(", ").includes(tag) ? {} : null } });
  assert.equal(press("ArrowRight", 1, inside("input")), undefined);
  assert.equal(press("ArrowRight", 1, inside("button")), 2);
});

// Protects: Close can tell a drawer the board opened, where it goes back, from a shared link, where it must not leave the
// site. Red when moving through the drawer or changing a filter drops the mark, or marks an entry that has none.
test("the history entry a drawer opens on keeps its mark as the URL changes in place", () => {
  const url = "https://example.test/?security=0";
  const change = (state: unknown, _: string, next: URL) => { fake.history.state = state; fake.location.href = next.href; };
  const fake = { location: { href: url }, history: { state: null as unknown, pushState: change, replaceState: change }, dispatchEvent: () => true };
  Object.assign(globalThis, { window: fake });
  try {
    updateQuery({ d: "task" });
    assert.equal(onDrawerEntry(), false);
    fake.location.href = url;
    updateQuery({ d: "task" }, true);
    updateQuery({ d: "trial" });
    assert.equal(onDrawerEntry(), true);
    assert.equal(fake.location.href, "https://example.test/?security=0&d=trial");
    // Close goes back past every entry the drawer added, so a step deeper counts and a change in place does not.
    updateQuery({ d: "task" }, true);
    updateQuery({ d: "other" });
    assert.equal(drawerDepth(), 2);
  } finally { Reflect.deleteProperty(globalThis, "window"); }
});
