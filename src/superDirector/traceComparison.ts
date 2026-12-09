/** Read only the business fields already authored by the model or validated
 * by the existing planner. No invented explanations or inferred shot identity. */
export const traceFieldLabels = {
  purpose: '叙事目的', subject: '主体', action: '动作', camera: '摄影机与景别',
  space: '空间关系', performance: '表演', direction: '方位与视线',
  transition: '衔接', lighting: '光影', dialogue: '对白', sound: '声音', result: '镜尾状态',
} as const;
export type TraceField = keyof typeof traceFieldLabels;
const fields = Object.keys(traceFieldLabels) as TraceField[];
import { assessTechniqueEvidence, type TechniqueOutputEvidence } from './techniqueEvidence';
export type TraceArtifactStage = 'candidate' | 'reviewed' | 'qualified';
export interface TraceShot {
  index: number;
  startSec?: number;
  endSec?: number;
  fields: Partial<Record<TraceField, string>>;
}
export interface TraceShotArtifact {
  stage: TraceArtifactStage;
  total: number;
  shots: TraceShot[];
  techniqueEvidence?: TechniqueOutputEvidence[];
}
export function captureTraceArtifact(stage: TraceArtifactStage, value: unknown, techniqueIds: readonly string[] = []): TraceShotArtifact | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const shots: TraceShot[] = [];
  for (const [i, valueItem] of value.slice(0,24).entries()) {
    if (!valueItem || typeof valueItem !== 'object' || Array.isArray(valueItem)) continue;
    const shot = valueItem as Record<string, unknown>;
    const selected: TraceShot['fields'] = {};
    for (const field of fields) {
      const v = shot[field];
      if (typeof v === 'string' && v.trim()) selected[field] = v;
    }
    const startSec = typeof shot.startSec === 'number' && Number.isFinite(shot.startSec) ? shot.startSec : undefined;
    const endSec = typeof shot.endSec === 'number' && Number.isFinite(shot.endSec) ? shot.endSec : undefined;
    shots.push({ index:i+1, startSec, endSec, fields:selected });
  }
  return {stage, total:value.length, shots, ...(techniqueIds.length ? {techniqueEvidence:assessTechniqueEvidence(techniqueIds,value)} : {})};
}
export interface TraceFieldChange { field: TraceField; before?: string; after?: string }
export interface TraceShotChange { before: TraceShot; after: TraceShot; changes: TraceFieldChange[] }
export interface TraceComparison {
  pairs: TraceShotChange[];
  unmatchedBefore: TraceShot[];
  unmatchedAfter: TraceShot[];
  omittedBefore: number;
  omittedAfter: number;
}
const windowKey = (shot: TraceShot): string | undefined =>
  shot.startSec !== undefined && shot.endSec !== undefined && shot.endSec > shot.startSec
    ? JSON.stringify([shot.startSec, shot.endSec]) : undefined;
export function compareTraceArtifacts(before: TraceShotArtifact, after: TraceShotArtifact): TraceComparison {
  const used = new Set<TraceShot>(), pairs: TraceShotChange[] = [], unmatchedBefore: TraceShot[] = [];
  for (const left of before.shots) {
    const key = windowKey(left);
    const matches = key === undefined ? [] : after.shots.filter(right => windowKey(right) === key);
    if (!key || before.shots.filter(shot => windowKey(shot) === key).length !== 1 || matches.length !== 1) {
      unmatchedBefore.push(left); continue;
    }
    const right = matches[0];
    used.add(right);
    const changes = fields.filter(field => left.fields[field] !== right.fields[field])
      .map(field => ({field,before:left.fields[field],after:right.fields[field]}));
    pairs.push({before:left,after:right,changes});
  }
  return {pairs,unmatchedBefore,unmatchedAfter:after.shots.filter(shot=>!used.has(shot)),
    omittedBefore:Math.max(0,before.total-before.shots.length),omittedAfter:Math.max(0,after.total-after.shots.length)};
}
