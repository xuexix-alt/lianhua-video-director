import { normalizeH3PerformancePlan } from './h3PerformancePlan';
import { validateH3HandContacts, type H3HandContacts, type H3HandSide } from './h3HandContinuity';
import type { H3PerformanceEvent, H3PerformancePlan, H3PerformanceVisualEvent, VideoShot } from './types';

const seconds = (value: number): string => String(Number(value.toFixed(3)));

const eventTimeInShot = (event: H3PerformanceEvent, shotStartSec: number): string => {
  const start = event.startSec === undefined ? undefined : seconds(event.startSec - shotStartSec);
  const end = event.endSec === undefined ? undefined : seconds(event.endSec - shotStartSec);
  if (start === undefined) return end === undefined ? '' : `至第${end}s，`;
  return end === undefined ? `第${start}s，` : `第${start}s–${end}s，`;
};

const inlineText = (text: unknown): string => typeof text === 'string'
  ? text.trim().replace(/\s*\r?\n\s*/gu, ' ') : '';

export interface H3VisualSourceAction {
  eventId: string;
  actor: string;
  movement: string;
  /** Physical state left by this action in the current shot. */
  visibleResult?: string;
  /** Interpretation retained in the performance record, never in delivery prose. */
  sourceFact?: string;
  /** Visible facial, eye, mouth, or other non-verbal reaction in this action. */
  expression?: string;
  /** Both hands after this action, relative to the actor's own body. */
  handsAfter?: { leftHand: string; rightHand: string; handContacts?: H3HandContacts };
  /** Explicitly distinguish actor hand operations from passive events. */
  handAction?: boolean;
  /** Hands that must be free before this action begins. */
  requiresFreeHands?: readonly H3HandSide[];
  sound?: string;
  startSec?: number;
  endSec?: number;
  speechEventId?: string;
}

export interface H3VisualSource {
  shotIndex: number;
  staging?: string;
  /** Named or action-relevant visible actors, not anonymous crowd extras. */
  visibleActors?: string[];
  /** Entry hand state for every visible actor, relative to their own body. */
  handStates?: Array<{ actor: string; leftHand: string; rightHand: string; handContacts?: H3HandContacts }>;
  /** Source-grounded scene/time jump; a change of camera is not a break. */
  handContinuityBreak?: string;
  actions?: H3VisualSourceAction[];
  camera?: { framing?: string; position?: string; motion?: string; composition?: string };
  lighting?: string;
}

export type H3VisualTimelineSource = H3VisualSource & {
  adoptedSpace?: string;
  adoptedDirection?: string;
};

const HAND_ACTION_EVIDENCE = /(?:左手|右手|双手|手指|手掌|手部|手中|手里|掌中|用手|握住|抓住|拿起|持有|托住|扶住|按下|推开|拉开|接过|递给|交给|放下|松开|拾起|捡起|\bhand\b|\bfinger\b|\bpalm\b|\bgrip\b|\bhold\b|\bpick up\b|\bpass\b|\btouch\b|\bpress\b)/iu;
const HAND_OBJECT_MANIPULATION_EVIDENCE = /(?:(?:拧|旋转|转动|打开|关闭|按下|点击|点按|滑动|触碰|触摸|拆开|扣上|系上|解开|戴上|摘下|拿起|放回|放进|取出|收起|提起|递给|接过|交给).{0,8}(?:手机|杯|钥匙|笔|门|瓶盖|背包|道具|物件|按钮|屏幕|拉链)|\b(?:twist|turn|open|close|press|tap|swipe|touch|pick up|put down|hand over|remove|wear)\b.{0,24}\b(?:phone|cup|key|bottle|door|bag|button|screen|zipper)\b)/iu;

/** Every shot must declare its visible actor inventory and matching hand states; hand-action entries also require complete post-action states. */
export const h3VisualHandStateIssues = (sources: ReadonlyMap<number, H3VisualTimelineSource>): string[] => {
  const issues: string[] = [];
  for (const [shotIndex, source] of sources) {
    const handStates = Array.isArray(source.handStates) ? source.handStates : [];
    const visibleActors = (Array.isArray(source.visibleActors) ? source.visibleActors : []).map(inlineText).filter(Boolean);
    if (!Array.isArray(source.visibleActors)) issues.push('第' + shotIndex + '镜缺少visibleActors数组；无可见人物时也应明确返回空数组。');
    else if (source.visibleActors.some((actor) => !inlineText(actor))) issues.push('第' + shotIndex + '镜visibleActors包含空人物名称。');
    const duplicateVisibleActor = visibleActors.find((actor, index) => visibleActors.indexOf(actor) !== index);
    if (duplicateVisibleActor) issues.push('第' + shotIndex + '镜visibleActors中的人物“' + duplicateVisibleActor + '”重复。');
    if (!Array.isArray(source.handStates)) issues.push('第' + shotIndex + '镜缺少handStates数组；无可见人物时也应明确返回空数组。');
    const byActor = new Map<string, { leftHand: string; rightHand: string }>();
    for (const state of handStates) {
      if (!state || typeof state !== 'object') { issues.push('第' + shotIndex + '镜handStates包含无效项目。'); continue; }
      const actor = inlineText(state.actor);
      const left = inlineText(state.leftHand);
      const right = inlineText(state.rightHand);
      if (!actor || !left || !right) {
        issues.push('第' + shotIndex + '镜 handStates 必须包含actor、leftHand、rightHand。');
        continue;
      }
      if (byActor.has(actor)) issues.push('第' + shotIndex + '镜人物“' + actor + '”的handStates重复。');
      byActor.set(actor, { leftHand: left, rightHand: right });
    }
    for (const actor of visibleActors) if (!byActor.has(actor)) {
      issues.push('第' + shotIndex + '镜可见人物“' + actor + '”缺少对应的leftHand/rightHand状态。');
    }
    for (const actor of byActor.keys()) if (!visibleActors.includes(actor)) {
      issues.push('第' + shotIndex + '镜handStates中的人物“' + actor + '”未列入visibleActors。');
    }
    const relevantActions = (Array.isArray(source.actions) ? source.actions : []).filter((action) => {
      if (!action || typeof action !== 'object') return false;
      if (action.handAction === true || action.handsAfter || action.requiresFreeHands?.length) return true;
      if (action.handAction === false) return false;
      // Legacy prose heuristic only for named actors; passive objects/camera do not consume hands.
      if (!visibleActors.includes(inlineText(action.actor))) return false;
      const text = [action.movement, action.visibleResult || ''].join(' ');
      return HAND_ACTION_EVIDENCE.test(text) || HAND_OBJECT_MANIPULATION_EVIDENCE.test(text);
    });
    if (visibleActors.length && !handStates.length) {
      issues.push('第' + shotIndex + '镜缺少切入时的双手状态。');
    }
    for (const action of relevantActions) {
      const actor = inlineText(action.actor);
      if (!actor || !byActor.has(actor)) {
        issues.push('第' + shotIndex + '镜eventId=' + action.eventId + ' 缺少行动者“' + (actor || '未署名') + '”的切入双手状态。');
      }
      if (!inlineText(action.handsAfter?.leftHand) || !inlineText(action.handsAfter?.rightHand)) {
        issues.push('第' + shotIndex + '镜eventId=' + action.eventId + ' 涉及手部/道具操作，但缺少handsAfter.leftHand/rightHand。');
      }
    }
  }
  return [...issues, ...validateH3HandContacts([...sources.values()])];
};

export function adoptH3ShotPresentation(
  shots: readonly VideoShot[],
  visualByShot: ReadonlyMap<number, H3VisualTimelineSource>,
): VideoShot[] {
  return shots.map((shot) => {
    const source = visualByShot.get(shot.index);
    const selected = source?.camera;
    const camera = [selected?.position, selected?.framing, selected?.motion, selected?.composition]
      .map((text) => inlineText(text).replace(/[。.!?！？；;]+$/u, ''))
      .filter((text) => text && text !== '无')
      .join('。');
    const lighting = inlineText(source?.lighting);
    return { ...shot, camera: camera ? `${camera}。` : shot.camera, lighting: lighting || shot.lighting };
  });
}

const shotOpening = (shot: VideoShot, source?: H3VisualTimelineSource): string => {
  const staging = inlineText(source?.staging);
  if (staging && staging !== '无') return staging;
  // A legacy response without a new opening still needs the adopted separation and sightlines.
  const space = inlineText(source?.adoptedSpace || shot.space);
  const direction = inlineText(source?.adoptedDirection || shot.direction);
  return [space, direction && !space.includes(direction) ? direction : '']
    .filter((value) => value && value !== '无').join(' ');
};

/**
 * Compose the scheduled actions with the delivery's camera and identity data.
 * The first writer owns the action, its result and its clip-relative clock.
 */
export function mergeH3VisualSources(
  performance: H3PerformancePlan,
  visualByShot: ReadonlyMap<number, H3VisualTimelineSource>,
  canonicalShots: readonly VideoShot[],
): H3PerformancePlan {
  const plan = performance.timeBase === 'clip' ? performance : normalizeH3PerformancePlan(performance);
  const deliveryByShot = new Map(plan.shots.map((shot) => [shot.shotIndex, shot]));
  return withH3ShotPresentation({
    ...plan,
    shots: canonicalShots.map((canonical) => {
      const shot = deliveryByShot.get(canonical.index) ?? {
        shotIndex: canonical.index,
        startSec: canonical.startSec,
        visualDescription: '',
        events: [],
      };
      const source = visualByShot.get(canonical.index);
      if (!source) return shot;
      const visualMetadata = new Map(shot.events.flatMap((event) => event.kind === 'visual'
        ? [[event.eventId, event.silentCharacterIds] as const] : []));
      const actions = source.actions?.map((action): H3PerformanceVisualEvent => {
        const { eventId, startSec, endSec } = action;
        const subject = action.actor?.trim() || '';
        const movement = action.movement?.trim() || '';
        const visibleResult = action.visibleResult?.trim() || '';
        const expression = action.expression?.trim() || '';
        const sound = action.sound?.trim();
        const handsAfter = action.handsAfter
          ? subject + '动作结束时，左手' + inlineText(action.handsAfter.leftHand) + '；右手' + inlineText(action.handsAfter.rightHand) + '。'
          : '';
        const description = [movement && !movement.startsWith(subject) ? subject + movement : movement, visibleResult, handsAfter, expression]
          .filter(Boolean).map((text) => /[。！？.!?]$/u.test(text) ? text : `${text}。`).join('');
        const silentCharacterIds = visualMetadata.get(eventId);
        return {
          kind: 'visual',
          eventId,
          description,
          ...(action.sourceFact ? { sourceFact: action.sourceFact } : {}),
          ...(startSec === undefined ? {} : { startSec }),
          ...(endSec === undefined ? {} : { endSec }),
          ...(sound ? { soundDescription: sound } : {}),
          ...(silentCharacterIds?.length ? { silentCharacterIds } : {}),
        };
      });
      const staging = inlineText(source.staging);
      const handStateText = (source.handStates || []).map((state) =>
        inlineText(state.actor) + '的左手：' + inlineText(state.leftHand) + '；右手：' + inlineText(state.rightHand) + '。').join(' ');
      const openingFrame = staging && staging !== '无' ? [
        staging, source.camera?.position, source.camera?.framing, source.camera?.composition, source.lighting,
      ].map(inlineText).filter((value) => value && value !== '无').join('\n') : undefined;
      return {
        ...shot,
        startSec: canonical.startSec,
        ...(openingFrame ? { openingFrame } : {}),
        visualDescription: [shotOpening(canonical, source), handStateText].filter(Boolean).join('\n') || shot.visualDescription,
        events: actions ? [...actions, ...shot.events.filter((event) => event.kind !== 'visual')] : shot.events,
      };
    }),
  }, canonicalShots);
}

/** Use the accepted ordinary shot's presentation and retain the H3 opening state. */
export function withH3ShotPresentation(
  performance: H3PerformancePlan,
  canonicalShots: readonly VideoShot[],
): H3PerformancePlan {
  const canonicalByIndex = new Map(canonicalShots.map((shot) => [shot.index, shot]));
  return {
    ...performance,
    shots: performance.shots.map((shot) => {
      const canonical = canonicalByIndex.get(shot.shotIndex);
      if (!canonical) return shot;

      const opening = shot.visualDescription.trim();
      const presentation = [canonical.camera, canonical.lighting]
        .map((value) => (value || '').trim())
        .filter((value) => value && value !== '无' && !opening.includes(value));
      const uniquePresentation = [...new Set(presentation)];
      if (!uniquePresentation.length) return shot;

      const sentences = uniquePresentation.map((value) => /[。！？.!?；;]$/u.test(value) ? value : `${value}。`);
      return { ...shot, visualDescription: [opening, ...sentences].filter(Boolean).join('\n') };
    }),
  };
}

/**
 * Serialize the plan used to render H3. Event times in that plan are relative
 * to the clip, while the ordinary draft displays times relative to each shot.
 */
export function renderCanonicalH3VisualTimeline(
  canonicalShots: readonly VideoShot[],
  performance: Pick<H3PerformancePlan, 'shots'>,
  visualByShot: ReadonlyMap<number, H3VisualTimelineSource>,
  preserveUnscheduledAudio = false,
): string {
  const performanceShots = new Map(performance.shots.map((shot) => [shot.shotIndex, shot]));
  return canonicalShots.map((shot) => {
    const authored = performanceShots.get(shot.index);
    const actions: string[] = [];
    const sounds: string[] = [];
    for (const event of authored?.events || []) {
      if (event.kind === 'speech') continue;
      const time = eventTimeInShot(event, shot.startSec);
      if (event.kind === 'visual' && event.description.trim()) {
        actions.push(time + inlineText(event.description));
      }
      const sound = event.kind === 'visual' ? event.soundDescription : event.vocalDescription;
      if (sound?.trim()) sounds.push(time + inlineText(sound));
    }

    const subject = shot.subject.trim().replace(/^[@＠]\s*/u, '') || '场景';
    const source = visualByShot.get(shot.index);
    const action = (actions.join('；') || (!source?.staging && inlineText(authored?.visualDescription)) || '保持本镜画面')
      .replace(/\[/gu, '［').replace(/\]/gu, '］');
    const spatialDetails = shotOpening(shot, source);
    return [
      `【${seconds(shot.startSec)}s-${seconds(shot.endSec)}s】主体：@${subject} 正在 [${action}]`,
      `空间：${spatialDetails || '无'}`,
      `光影：${inlineText(shot.lighting) || '无'}`,
      `镜头：${inlineText(shot.camera) || '无'}`,
      `台词：${(preserveUnscheduledAudio && inlineText(shot.dialogue || '')) || '无'}`,
      `音效：${sounds.join('；') || (preserveUnscheduledAudio && inlineText(shot.sound || '')) || '无'}`,
    ].join('；');
  }).join('\n');
}
