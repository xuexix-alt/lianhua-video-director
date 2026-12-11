import { useCallback, useEffect, useRef, useState } from "react";
import type { ShotWorkshopBridge, ShotWorkshopEdit, ShotWorkshopState } from "../shotWorkshopTypes";

type EditStep = { before: ShotWorkshopEdit; after: ShotWorkshopEdit };
type EditHistory = { past: EditStep[]; future: EditStep[] };
const emptyHistory: EditHistory = { past: [], future: [] };

function errorText(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : String(error);
}

export function useShotWorkshopProject(projectId: string, bridge: ShotWorkshopBridge) {
  const current = useRef<ShotWorkshopState>();
  const requestPending = useRef(false);
  const alive = useRef(false);
  const historyRef = useRef(emptyHistory);
  const [state, setState] = useState<ShotWorkshopState>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState(emptyHistory);

  const publish = useCallback((next: ShotWorkshopState) => {
    const previous = current.current;
    if (!alive.current || (previous && next.revision < previous.revision)) return;
    if (previous && (previous.source?.fingerprint !== next.source?.fingerprint ||
      previous.detectionRevision !== next.detectionRevision)) {
      historyRef.current = emptyHistory;
      setHistory(emptyHistory);
    }
    current.current = next;
    setState(next);
  }, []);

  const reload = useCallback(async () => {
    const before = current.current;
    const next = await bridge.load(projectId);
    if (current.current === before || !current.current || next.revision > current.current.revision) publish(next);
  }, [bridge, projectId, publish]);

  useEffect(() => {
    let active = true;
    alive.current = true;
    const unsubscribe = bridge.subscribe(event => {
      if (!active || event.projectId !== projectId) return;
      if (event.state) publish(event.state);
      else if (event.job && current.current) publish({ ...current.current, job: event.job });
    });
    void reload().catch(error => { if (active) setError(errorText(error)); });
    return () => {
      active = false;
      alive.current = false;
      unsubscribe();
    };
  }, [bridge, projectId, publish, reload]);

  const run = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    if (requestPending.current) return undefined;
    requestPending.current = true;
    setPending(true);
    setError("");
    try {
      return await operation();
    } catch (error) {
      if (/SOURCE_CHANGED|SOURCE_MISSING/.test(errorText(error))) await reload().catch(() => undefined);
      if (alive.current) setError(errorText(error));
      return undefined;
    } finally {
      requestPending.current = false;
      if (alive.current) setPending(false);
    }
  }, [reload]);

  const save = useCallback(async (
    build: (before: ShotWorkshopState) => ShotWorkshopEdit,
    direction: "edit" | "undo" | "redo" = "edit",
  ) => run(async () => {
    const before = current.current;
    if (!before) return undefined;
    const entries = historyRef.current;
    const steps = direction === "undo" ? entries.past : entries.future;
    const oldStep = steps[steps.length - 1];
    const edit = direction === "edit" ? build(before) : direction === "undo" ? oldStep?.before : oldStep?.after;
    if (!edit) return undefined;
    let next: ShotWorkshopState;
    try {
      next = await bridge.update(projectId, before.revision, edit);
    } catch (error) {
      if (/REVISION_CONFLICT|版本.*(过期|冲突|变化)|revision/i.test(errorText(error))) await reload().catch(() => undefined);
      throw error;
    }
    if (!alive.current) return undefined;
    if (!current.current || next.revision > current.current.revision) publish(next);
    const step: EditStep = oldStep && direction !== "edit" ? oldStep : {
      before: {
        ...(edit.selection && { selection: before.selection }),
        ...(edit.shots && { shots: before.shots }),
        ...(edit.orderMode && { orderMode: before.orderMode }),
      },
      after: {
        ...(edit.selection && { selection: next.selection }),
        ...(edit.shots && { shots: next.shots }),
        ...(edit.orderMode && { orderMode: next.orderMode }),
      },
    };
    const nextHistory: EditHistory = direction === "undo"
      ? { past: entries.past.slice(0, -1), future: [...entries.future, step] }
      : direction === "redo"
        ? { past: [...entries.past, step], future: entries.future.slice(0, -1) }
        : { past: [...entries.past.slice(-39), step], future: [] };
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    return next;
  }), [bridge, projectId, publish, reload, run]);

  return {
    state, pending, error, setError, publish, reload, run,
    save, undo: () => save(() => ({}), "undo"), redo: () => save(() => ({}), "redo"),
    canUndo: history.past.length > 0, canRedo: history.future.length > 0,
  };
}
