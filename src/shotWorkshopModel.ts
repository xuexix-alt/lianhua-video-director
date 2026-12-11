import type { Shot, ShotOrder, ShotSelection, ShotSource, ShotWorkshopState } from "./shotWorkshopTypes";

const US_PER_SECOND = 1_000_000;

export function formatTimecode(us: number, precision = 3): string {
  const time = Math.max(0, Math.round(us / 10 ** (6 - precision)));
  const unit = 10 ** precision;
  const seconds = Math.floor(time / unit);
  const digits = (value: number) => String(value).padStart(2, "0");
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return `${parts.map(digits).join(":")}${precision ? `.${String(time % unit).padStart(precision, "0")}` : ""}`;
}

export function parseTimecode(text: string): number | undefined {
  const match = /^(?:(?:(\d+):)?(\d{1,2}):)?(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, hours, minutes, seconds, decimals] = match;
  if (minutes !== undefined && (Number(minutes) >= 60 || Number(seconds) >= 60)) return undefined;
  const us = ((Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * 60 + Number(seconds)) * US_PER_SECOND
    + Number((decimals ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(us) ? us : undefined;
}

export function orderedSelection(selection: ShotSelection[], order: ShotOrder): ShotSelection[] {
  return order === "custom" ? selection : [...selection].sort((first, second) => first.inUs - second.inUs);
}

export function changeSelection(selection: ShotSelection[], shots: Shot[], checked: boolean, createId: () => string): ShotSelection[] {
  if (!checked) {
    const removed = new Set(shots.map(shot => shot.id));
    return selection.filter(item => !removed.has(item.shotId));
  }
  const existing = new Set(selection.map(item => item.shotId));
  return [...selection, ...shots.filter(shot => !existing.has(shot.id)).map(shot => ({
    id: createId(), shotId: shot.id, inUs: shot.startUs, outUs: shot.endUs,
  }))];
}

export function moveSelection(selection: ShotSelection[], itemId: string, targetId: string): ShotSelection[] {
  const from = selection.findIndex(item => item.id === itemId);
  const to = selection.findIndex(item => item.id === targetId);
  if (from < 0 || to < 0 || from === to) return selection;
  const next = [...selection];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function trimSelection(item: ShotSelection, shot: Shot, inUs: number, outUs: number): ShotSelection {
  if (!Number.isSafeInteger(inUs) || !Number.isSafeInteger(outUs) || inUs < shot.startUs || outUs > shot.endUs || outUs <= inUs) {
    throw new Error("请输入镜头范围内的入点与出点，且出点应晚于入点。");
  }
  return { ...item, inUs, outUs };
}

type BoundaryEdit = Pick<ShotWorkshopState, "shots" | "selection">;
type SourceClock = Pick<ShotSource, "durationUs" | "frameRate">;

export function sourceFrameTime(source: SourceClock, positionUs: number) {
  const [numerator, denominator = 1] = (source.frameRate ?? "").split("/").map(Number);
  const frameUs = US_PER_SECOND * denominator / numerator;
  const time = Number.isFinite(frameUs) && frameUs > 0
    ? Math.round(Math.round(positionUs / frameUs) * frameUs) : Math.round(positionUs);
  return Math.max(0, Math.min(source.durationUs, time));
}

function sourcePartition(source: SourceClock, shots: Shot[], createId: () => string): Shot[] {
  return shots.length ? shots : [{ id: createId(), index: 1, startUs: 0, endUs: source.durationUs, origin: "manual" }];
}

export function splitSourceAt(source: SourceClock, shots: Shot[], selection: ShotSelection[], positionUs: number, createId: () => string): BoundaryEdit {
  const atUs = sourceFrameTime(source, positionUs);
  const partition = sourcePartition(source, shots, createId);
  const shot = partition.find(item => item.startUs < atUs && atUs < item.endUs);
  if (!shot) throw new Error("播放头已在边界上，请移到要切开的画面。");
  return splitShot(partition, selection, shot.id, atUs, createId);
}

export function selectSourceRange(source: SourceClock, shots: Shot[], selection: ShotSelection[], start: number, end: number, createId: () => string): BoundaryEdit {
  const inUs = sourceFrameTime(source, start);
  const outUs = sourceFrameTime(source, end);
  if (!Number.isSafeInteger(inUs) || !Number.isSafeInteger(outUs) || outUs <= inUs) {
    throw new Error("出点需要晚于入点，且至少相隔一帧。");
  }
  let edit = { shots: sourcePartition(source, shots, createId), selection };
  for (const cut of [inUs, outUs]) {
    const containing = edit.shots.find(shot => shot.startUs < cut && cut < shot.endUs);
    if (containing) edit = splitShot(edit.shots, edit.selection, containing.id, cut, createId);
  }
  const selectedShots = edit.shots.filter(shot => shot.startUs >= inUs && shot.endUs <= outUs);
  const selectedById = new Map(selectedShots.map(shot => [shot.id, shot]));
  const chosen = changeSelection(edit.selection, selectedShots, true, createId).map(item => {
    const shot = selectedById.get(item.shotId);
    return shot ? { ...item, inUs: shot.startUs, outUs: shot.endUs } : item;
  });
  return { shots: edit.shots, selection: chosen };
}

function reindex(shots: Shot[]): Shot[] {
  return shots.map((shot, index) => ({ ...shot, index: index + 1 }));
}

export function splitShot(shots: Shot[], selection: ShotSelection[], shotId: string, atUs: number, createId: () => string): BoundaryEdit {
  const index = shots.findIndex(shot => shot.id === shotId);
  const shot = shots[index];
  if (!shot || !Number.isSafeInteger(atUs) || atUs <= shot.startUs || atUs >= shot.endUs) {
    throw new Error("把播放头移到镜头内部，再拆分镜头。");
  }
  const head: Shot = { ...shot, id: createId(), endUs: atUs, origin: "manual" };
  const tail: Shot = { ...shot, id: createId(), startUs: atUs, origin: "manual", manualStart: true };
  return {
    shots: reindex([...shots.slice(0, index), head, tail, ...shots.slice(index + 1)]),
    selection: selection.flatMap(item => {
      if (item.shotId !== shotId) return [item];
      const parts: ShotSelection[] = [];
      if (item.inUs < atUs) parts.push({ ...item, shotId: head.id, outUs: Math.min(item.outUs, atUs) });
      if (item.outUs > atUs) parts.push({
        ...item, id: parts.length ? createId() : item.id, shotId: tail.id, inUs: Math.max(item.inUs, atUs),
      });
      return parts;
    }),
  };
}

export function mergeShots(shots: Shot[], selection: ShotSelection[], order: ShotOrder, shotId: string, createId: () => string): BoundaryEdit {
  const index = shots.findIndex(shot => shot.id === shotId);
  const first = shots[index];
  const next = shots[index + 1];
  if (!first || !next || first.endUs !== next.startUs) throw new Error("请选择有相邻后续镜头的原片镜头。");
  const firstIndex = selection.findIndex(item => item.shotId === first.id);
  const nextIndex = selection.findIndex(item => item.shotId === next.id);
  const selectedFirst = selection[firstIndex];
  const selectedNext = selection[nextIndex];
  if (selectedFirst && selectedNext &&
    (selectedFirst.outUs !== selectedNext.inUs || (order === "custom" && firstIndex + 1 !== nextIndex))) {
    throw new Error("这两个选片的时间或导出顺序不连续。请调整入出点或选片顺序，再合并镜头。");
  }
  const merged: Shot = { ...first, id: createId(), endUs: next.endUs, origin: "manual" };
  return {
    shots: reindex([...shots.slice(0, index), merged, ...shots.slice(index + 2)]),
    selection: selection.flatMap(item => {
      if (item === selectedFirst) return [{ ...item, shotId: merged.id, outUs: selectedNext?.outUs ?? item.outUs }];
      if (item === selectedNext) return selectedFirst ? [] : [{ ...item, shotId: merged.id }];
      return [item];
    }),
  };
}

export function shiftShotBoundary(shots: Shot[], selection: ShotSelection[], shotId: string, atUs: number, createId: () => string): BoundaryEdit {
  const index = shots.findIndex(shot => shot.id === shotId);
  const left = shots[index];
  const right = shots[index + 1];
  if (!left || !right || left.endUs !== right.startUs || !Number.isSafeInteger(atUs)
    || atUs <= left.startUs || atUs >= right.endUs) {
    throw new Error("切点必须在两个相邻镜头的总范围内。");
  }
  if (atUs === left.endUs) return { shots, selection };
  const nextLeft: Shot = { ...left, id: createId(), endUs: atUs, origin: "manual" };
  const nextRight: Shot = { ...right, id: createId(), startUs: atUs, origin: "manual", manualStart: true };
  const nextSelection = selection.map(item => {
    if (item.shotId === left.id) {
      const outUs = item.outUs === left.endUs ? atUs : item.outUs;
      if (outUs > atUs || outUs <= item.inUs) throw new Error("新切点超出了已修剪的选片，请先调整选片的入出点。");
      return { ...item, shotId: nextLeft.id, outUs };
    }
    if (item.shotId === right.id) {
      const inUs = item.inUs === right.startUs ? atUs : item.inUs;
      if (inUs < atUs || inUs >= item.outUs) throw new Error("新切点超出了已修剪的选片，请先调整选片的入出点。");
      return { ...item, shotId: nextRight.id, inUs };
    }
    return item;
  });
  return { shots: [...shots.slice(0, index), nextLeft, nextRight, ...shots.slice(index + 2)], selection: nextSelection };
}

export function virtualShotRows(count: number, columns: number, scrollTop: number, height: number, rowHeight: number) {
  const totalRows = Math.ceil(count / columns);
  const visibleRows = Math.ceil(height / rowHeight);
  const firstRow = Math.min(Math.floor(scrollTop / rowHeight), Math.max(0, totalRows - visibleRows));
  return {
    start: Math.max(0, firstRow - 2) * columns,
    end: Math.min(count, (firstRow + visibleRows + 2) * columns),
    totalRows,
  };
}
