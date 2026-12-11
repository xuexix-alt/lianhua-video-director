import assert from "node:assert/strict";
import test from "node:test";
import {
  changeSelection, mergeShots, moveSelection, orderedSelection, parseTimecode, shiftShotBoundary, splitShot,
  splitSourceAt, selectSourceRange, trimSelection, virtualShotRows,
} from "../src/shotWorkshopModel";
import type { Shot, ShotSelection } from "../src/shotWorkshopTypes";

const second = 1_000_000;
const shots: Shot[] = Array.from({ length: 5 }, (_, index) => ({
  id: `shot-${index + 1}`, index: index + 1, startUs: index * 4 * second,
  endUs: (index + 1) * 4 * second, origin: "detected",
}));
const select = (shot: Shot): ShotSelection => ({
  id: `chosen-${shot.id}`, shotId: shot.id, inUs: shot.startUs, outUs: shot.endUs,
});
const makeId = () => {
  let current = 0;
  return () => `new-${++current}`;
};

test("source preview can create the first cut on a real frame before automatic detection", () => {
  const source = { durationUs: 10 * second, frameRate: "25/1" };
  const edit = splitSourceAt(source, [], [], 4_013_000, makeId());
  assert.deepEqual(edit.shots.map(shot => [shot.startUs, shot.endUs]), [[0, 4 * second], [4 * second, 10 * second]]);
  assert.equal(edit.shots[1].manualStart, true);
  assert.deepEqual(edit.selection, []);
  assert.throws(() => splitSourceAt(source, edit.shots, [], 4_013_000, makeId()));
  assert.throws(() => splitSourceAt(source, [], [], source.durationUs, makeId()));
});

test("in and out marks select exactly the requested span across existing cuts", () => {
  const source = { durationUs: 20 * second, frameRate: "25/1" };
  const kept = select(shots[3]);
  const edit = selectSourceRange(source, shots, [kept], 2 * second, 6 * second, makeId());
  assert.equal(edit.selection[0], kept);
  assert.deepEqual(edit.selection.slice(1).map(item => [item.inUs, item.outUs]), [[2 * second, 4 * second], [4 * second, 6 * second]]);
  assert.deepEqual(edit.shots.filter(shot => shot.manualStart).map(shot => shot.startUs), [2 * second, 6 * second]);
  assert.throws(() => selectSourceRange(source, [], [], 2_005_000, 2_010_000, makeId()));
});

test("adding a filtered range appends distinct shots without resetting previously trimmed selections", () => {
  const trimmed = { ...select(shots[4]), inUs: 17 * second };
  const next = changeSelection([trimmed], [shots[0], shots[4], shots[2]], true, makeId());
  assert.deepEqual(next.map(item => item.shotId), ["shot-5", "shot-1", "shot-3"]);
  assert.equal(next[0], trimmed);
  assert.deepEqual(orderedSelection(next, "source").map(item => item.shotId), ["shot-1", "shot-3", "shot-5"]);
  assert.deepEqual(orderedSelection(next, "custom"), next);
  assert.deepEqual(changeSelection(next, [shots[2]], false, makeId()).map(item => item.shotId), ["shot-5", "shot-1"]);
});

test("moving an item produces the same new order for keyboard and drag controls", () => {
  const selection = [select(shots[0]), select(shots[2]), select(shots[4])];
  assert.deepEqual(moveSelection(selection, selection[2].id, selection[0].id).map(item => item.shotId),
    ["shot-5", "shot-1", "shot-3"]);
  assert.deepEqual(moveSelection(selection, selection[0].id, selection[2].id).map(item => item.shotId),
    ["shot-3", "shot-5", "shot-1"]);
});

test("timecodes preserve microseconds and invalid trim edits leave the range untouched", () => {
  assert.equal(parseTimecode("01:02:03.456789"), 3_723_456_789);
  assert.equal(parseTimecode("62.012"), 62_012_000);
  assert.equal(parseTimecode("0:63.5"), undefined);
  assert.equal(parseTimecode("-1"), undefined);
  assert.equal(parseTimecode("1.0000005"), undefined);
  const chosen = select(shots[1]);
  assert.deepEqual(trimSelection(chosen, shots[1], 4_100_000, 7_500_000),
    { ...chosen, inUs: 4_100_000, outUs: 7_500_000 });
  assert.throws(() => trimSelection(chosen, shots[1], 3 * second, 7 * second));
  assert.throws(() => trimSelection(chosen, shots[1], 7 * second, 7 * second));
});

test("splitting preserves exactly the selected material and its position in custom order", () => {
  const selected = [
    select(shots[3]),
    { ...select(shots[1]), inUs: 5 * second, outUs: 7 * second },
    select(shots[0]),
  ];
  const edit = splitShot(shots, selected, shots[1].id, 6 * second, makeId());
  assert.deepEqual(edit.shots.map(shot => [shot.startUs, shot.endUs]), [
    [0, 4 * second], [4 * second, 6 * second], [6 * second, 8 * second],
    [8 * second, 12 * second], [12 * second, 16 * second], [16 * second, 20 * second],
  ]);
  assert.deepEqual(edit.selection.map(item => [item.inUs, item.outUs]), [
    [12 * second, 16 * second], [5 * second, 6 * second], [6 * second, 7 * second], [0, 4 * second],
  ]);
  assert.throws(() => splitShot(shots, selected, shots[1].id, 4 * second, makeId()));
});

test("merging adjacent shots preserves selected content, with explicit failure for lossy merges", () => {
  const first = { ...select(shots[1]), inUs: 5 * second };
  const secondShot = { ...select(shots[2]), outUs: 11 * second };
  const edit = mergeShots(shots, [select(shots[4]), first, secondShot], "custom", shots[1].id, makeId());
  assert.deepEqual(edit.selection.map(item => [item.inUs, item.outUs]), [
    [16 * second, 20 * second], [5 * second, 11 * second],
  ]);
  assert.equal(edit.selection[1].shotId, edit.shots[1].id);
  assert.throws(() => mergeShots(shots, [first, select(shots[0]), secondShot], "custom", shots[1].id, makeId()));
  assert.throws(() => mergeShots(shots, [{ ...first, outUs: 7 * second }, secondShot], "source", shots[1].id, makeId()));
});

test("moving a cut keeps adjacent shots continuous and the selected portions valid", () => {
  const before = select(shots[0]);
  const after = { ...select(shots[1]), inUs: 5 * second, outUs: 7 * second };
  const edit = shiftShotBoundary(shots, [before, after], shots[0].id, 4_500_000, makeId());
  assert.equal(edit.shots[0].endUs, 4_500_000);
  assert.equal(edit.shots[1].startUs, 4_500_000);
  assert.equal(edit.selection[0].outUs, 4_500_000);
  assert.deepEqual(edit.selection[1], { ...after, shotId: edit.shots[1].id });
  assert.throws(() => shiftShotBoundary(shots, [before, after], shots[0].id, 6 * second, makeId()));
});

test("the virtual grid mounts only nearby rows and clamps after filtering", () => {
  const large = virtualShotRows(1000, 3, 3900, 540, 150);
  assert.deepEqual(large, { start: 72, end: 96, totalRows: 334 });
  assert.deepEqual(virtualShotRows(7, 3, 3900, 540, 150), { start: 0, end: 7, totalRows: 3 });
});
