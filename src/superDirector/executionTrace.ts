/** In-memory, opt-in trace of public task outputs. No request headers, raw
 * provider payloads, internal reasoning, or synthetic progress. */
import type { TraceArtifactStage, TraceShotArtifact } from './traceComparison';
export type DirectorTracePhase = 'knowledge' | 'plan' | 'review' | 'repair' | 'convert' | 'translate' | 'delivery';
export type DirectorTraceStatus = 'running' | 'complete' | 'partial' | 'error' | 'interrupted';
export interface DirectorTraceEvent {
  phase: DirectorTracePhase;
  title: string;
  state: 'running' | 'done' | 'error';
  detail?: string;
  content?: string;
  artifact?: TraceShotArtifact;
}
export type DirectorPlanningTraceUpdate =
  | { kind: 'start'; source: string; requirement?: string; techniqueIds: readonly string[]; rules: string; cameraDraft?: string }
  | { kind: 'event'; event: DirectorTraceEvent }
  | { kind: 'delta'; phase: DirectorTracePhase; text: string };
export interface DirectorExecutionTrace {
  id: string;
  projectId: string;
  chapterId: string;
  source: string;
  requirement?: string;
  techniqueIds: readonly string[];
  status: DirectorTraceStatus;
  startedAt: number;
  events: readonly (DirectorTraceEvent & { at: number })[];
  live?: { phase: DirectorTracePhase; text: string; total: number };
  artifacts?: Partial<Record<TraceArtifactStage, TraceShotArtifact>>;
}
const limit = 48;
export function startDirectorExecutionTrace(input: {
  id: string; projectId: string; chapterId: string; update: Extract<DirectorPlanningTraceUpdate, { kind: 'start' }>; now: number;
}): DirectorExecutionTrace {
  const { id, projectId, chapterId, update, now } = input;
  return { id, projectId, chapterId, source: update.source, requirement: update.requirement,
    techniqueIds: [...update.techniqueIds], status: 'running', startedAt: now,
    events: [{ phase: 'knowledge', state: 'done', title: '专业规则已匹配',
      detail: '以下规则已选中，供本次分镜规划请求使用；匹配不等于模型采纳，也不是独立工具调用。',
      content: [update.rules, update.cameraDraft].filter(Boolean).join('\n\n'), at: now }] };
}
export function appendDirectorExecutionTrace(
  current: DirectorExecutionTrace | undefined, id: string, event: DirectorTraceEvent, now: number,
  status: DirectorTraceStatus = 'running',
): DirectorExecutionTrace | undefined {
  if (!current || current.id !== id || current.status !== 'running') return current;
  // Preserve the knowledge record and most recent events even on long repair chains.
  const events = [...current.events, { ...event, at: now }];
  return { ...current, status, live: undefined,
    artifacts: event.artifact ? { ...current.artifacts, [event.artifact.stage]: event.artifact } : current.artifacts,
    events: events.length > limit ? [events[0], ...events.slice(-(limit - 1))] : events };
}
export function currentDirectorExecutionTrace(
  current: DirectorExecutionTrace | undefined, projectId: string, chapterId: string,
): DirectorExecutionTrace | undefined {
  return current?.projectId === projectId && current.chapterId === chapterId ? current : undefined;
}

/** Read only authored camera fields from an already decoded model artifact.
 * Never parse free-form reasoning, infer alignment, or mutate the actual plan. */
export function summarizeDirectorTraceShots(value: unknown): string | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const max = 24;
  const lines: string[] = [];
  for (const [index, shot] of value.slice(0, max).entries()) {
    if (!shot || typeof shot !== 'object') continue;
    const item = shot as Record<string, unknown>;
    if (typeof item.camera !== 'string' || !item.camera.trim()) continue;
    const time = typeof item.startSec === 'number' && Number.isFinite(item.startSec)
      && typeof item.endSec === 'number' && Number.isFinite(item.endSec)
      ? ` ${item.startSec}–${item.endSec}s` : '';
    lines.push(`第 ${index + 1} 镜${time}\n${item.camera}`);
  }
  if (!lines.length) return undefined;
  if (value.length > max) lines.push(`…仅展示前 ${max} 镜，共 ${value.length} 镜`);
  return lines.join('\n\n');
}

/** Transient tail only; never modifies delivered artifacts or task history. */
export function appendDirectorLiveText(current: DirectorExecutionTrace | undefined, id: string,
  phase: DirectorTracePhase, delta: string): DirectorExecutionTrace | undefined {
  if (!current || current.id !== id || current.status !== 'running' || !delta) return current;
  const latest = current.events[current.events.length - 1];
  if (latest.phase !== phase || latest.state !== 'running') return current;
  const previous = current.live?.phase === phase ? current.live : undefined;
  return { ...current, live: { phase, text: ((previous?.text || '') + delta).slice(-6000), total: (previous?.total || 0) + delta.length } };
}
