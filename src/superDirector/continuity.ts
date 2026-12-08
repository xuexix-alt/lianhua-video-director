import { normalizeSceneStagingList, type SceneStaging } from '../sceneStaging';

/** A request-local projection of the candidate, not a second scene ledger.
 * Never writes a shot, resolves geometry from prose or marks a shot invalid. */
type UnknownRecord = Record<string, unknown>;
const record = (value: unknown): value is UnknownRecord => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonblank = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined;
const finite = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

interface SceneBoundaryEvidence {
  sceneId: string;
  previousExit?: string;
  nextEntry?: string;
  previousLastPhase?: { id: string; endState?: string; motionEndpoint?: string };
  nextFirstPhase?: { id: string; startState?: string };
  /** These are authored descriptions, not computed physical poses at the boundary. */
  sharedParticipants?: Array<{ id: string; previous: NonNullable<SceneStaging['participants']>[number]; next: NonNullable<SceneStaging['participants']>[number] }>;
}
export interface ContinuityBoundaryEvidence {
  previousShot: number;
  nextShot: number;
  previousEndSec?: number;
  nextStartSec?: number;
  sceneRelation: 'shared-record' | 'disjoint-records' | 'unknown';
  previousResult?: string;
  previousCamera?: string;
  nextSpace?: string;
  nextDirection?: string;
  nextCamera?: string;
  nextTransition?: string;
  nextPurpose?: string;
  sharedScenes: SceneBoundaryEvidence[];
}
export interface ContinuityReviewEvidence {
  source: 'candidate-model-authored';
  totalBoundaries: number;
  omittedBoundaries: number;
  boundaries: ContinuityBoundaryEvidence[];
}

function sceneBoundary(previous: SceneStaging, next: SceneStaging): SceneBoundaryEvidence {
  const last = previous.phases?.[previous.phases.length - 1];
  const first = next.phases?.[0];
  const participants = (previous.participants ?? []).flatMap(p => {
    const matches = (next.participants ?? []).filter(n => n.id === p.id);
    // An ambiguous ID is not evidence of identity correspondence.
    return matches.length === 1 && (previous.participants ?? []).filter(x => x.id === p.id).length === 1
      ? [{ id: p.id, previous: p, next: matches[0] }] : [];
  });
  return {
    sceneId: previous.sceneId,
    previousExit: nonblank(previous.exitState), nextEntry: nonblank(next.entryState),
    ...(last ? { previousLastPhase: { id: last.id, endState: nonblank(last.endState), motionEndpoint: nonblank(last.motionEndpoint) } } : {}),
    ...(first ? { nextFirstPhase: { id: first.id, startState: nonblank(first.startState) } } : {}),
    ...(participants.length ? { sharedParticipants: participants } : {}),
  };
}

/** Only exact, unambiguous scene IDs pair records. Different prose is not a
 * contradiction; different IDs do not prove a cut, and missing IDs stay unknown.
 * A malformed candidate is left entirely to the existing review/repair path.
 * Budget limits the optional projection only; originalStoryboardResponse remains intact. */
export function projectReviewContinuity(raw: string, budget = 16000): ContinuityReviewEvidence | undefined {
  let candidate: unknown;
  try { candidate = JSON.parse(raw); } catch { return undefined; }
  if (!record(candidate) || !Array.isArray(candidate.shots) || candidate.shots.length < 2 || candidate.shots.length > 900 || !candidate.shots.every(record)) return undefined;
  const shots = candidate.shots as UnknownRecord[];
  const result: ContinuityReviewEvidence = { source: 'candidate-model-authored', totalBoundaries: shots.length - 1, omittedBoundaries: 0, boundaries: [] };
  const limit = Number.isFinite(budget) ? Math.max(0, Math.min(16000, Math.floor(budget))) : 16000;
  let used = 0;
  for (let i = 1; i < shots.length; i++) {
    const p = shots[i - 1], n = shots[i];
    const pScenes = normalizeSceneStagingList(p.sceneStaging), nScenes = normalizeSceneStagingList(n.sceneStaging);
    const shared = pScenes.flatMap(a => {
      const matches = nScenes.filter(b => b.sceneId === a.sceneId);
      return matches.length === 1 && pScenes.filter(x => x.sceneId === a.sceneId).length === 1 ? [sceneBoundary(a, matches[0])] : [];
    });
    const overlaps = pScenes.some(a => nScenes.some(b => b.sceneId === a.sceneId));
    const boundary: ContinuityBoundaryEvidence = {
      previousShot: i, nextShot: i + 1,
      previousEndSec: finite(p.endSec), nextStartSec: finite(n.startSec),
      sceneRelation: shared.length ? 'shared-record' : pScenes.length && nScenes.length && !overlaps ? 'disjoint-records' : 'unknown',
      previousResult: nonblank(p.result), previousCamera: nonblank(p.camera),
      nextSpace: nonblank(n.space), nextDirection: nonblank(n.direction), nextCamera: nonblank(n.camera),
      nextTransition: nonblank(n.transition), nextPurpose: nonblank(n.purpose), sharedScenes: shared,
    };
    const length = JSON.stringify(boundary).length + 1;
    if (used + length > limit) { result.omittedBoundaries++; continue; }
    used += length;
    result.boundaries.push(boundary);
  }
  return result.boundaries.length ? result : undefined;
}

/** Planning language addresses photography's distinct contribution to existing
 * spatial rules. No new fields or required ledger in the model response. */
export const DIRECTOR_CONTINUITY_PLANNING_RULE = [
  '先为每镜确定观众需要获得的新信息以及结尾注意对象，再决定观察位置；camera 表达可见起止构图、主运动和机位末态，result 保留本镜实际结束的可见状态，下一镜 space 从实际末态起步。',
  '普通切镜允许改变摄影机位置和取景，人物、道具与世界地标只随剧情真实变化；连续摄影则还须承接机位、视向及可达路径。越轴或反打以已定轴线与可见关系解释，不让人物为迎合画面自动转身。',
  '有意换场或跳时以 transition 明确；换机位不是新剧情。对于未确认的布局与画外关系，不补造精确坐标、距离或参考图观察事实。',
  '沿用 sceneStaging、purpose、camera、space、direction、result、transition 已有字段，仅记录对当前镜头有用的信息；不要增加新的必填状态字段。',
].join('\n');

export const DIRECTOR_CONTINUITY_REVIEW_RULE = '如有 directorContinuityEvidence，它只是候选分镜已有字段的相邻投影，不是新的剧情来源或物理诊断。对照完整原文与候选稿逐界核对：前镜真实末态、下镜入口、注意交接、相机是否连续、世界关系是否真实变化。合法反打、越轴、动作推进、画外人物和原文换场均可保留；文字不同或缺少记录本身不构成错误。omittedBoundaries 仅表示辅助投影未列出，完整原稿仍是依据。不得按此投影重排已确认内容或增设镜头。';
