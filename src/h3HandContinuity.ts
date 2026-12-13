/** Stable physical contact IDs, independent from descriptive pose prose.
 * [] = known free hand; null = unknown/occluded; nonempty = known contacts.
 * An object may be held by both hands. IDs are scoped to a continuous scene.
 */
export type H3HandContact = readonly string[] | null;
export interface H3HandContacts {
  leftHand: H3HandContact;
  rightHand: H3HandContact;
}
export type H3HandSide = keyof H3HandContacts;
export interface H3ContactAction {
  actor: string;
  eventId: string;
  handsAfter?: { handContacts?: H3HandContacts };
  requiresFreeHands?: readonly H3HandSide[];
  startSec?: number;
  endSec?: number;
}
export interface H3ContactShot {
  shotIndex: number;
  handStates?: readonly { actor: string; handContacts?: H3HandContacts }[];
  actions?: readonly H3ContactAction[];
  /** Source-grounded scene change or time jump, never a mere camera cut. */
  handContinuityBreak?: string;
}

const sides: readonly H3HandSide[] = ['leftHand', 'rightHand'];
const sideName = (side: H3HandSide) => side === 'leftHand' ? '左手' : '右手';
const validContact = (value: unknown): value is H3HandContact => value === null
  || Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() === item && item.length > 0)
    && new Set(value).size === value.length;
const validContacts = (value: H3HandContacts | undefined): value is H3HandContacts =>
  Boolean(value && sides.every((side) => validContact(value[side])));
const sameContact = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item));
const label = (value: readonly string[]) => value.length ? value.join('、') : '空手';

/** Compare only known adjacent states. Unknown is not evidence of a release.
 * No mutation, no prose guessing, no inference across unseen actors or cuts.
 */
export function validateH3HandContacts(shots: readonly H3ContactShot[]): string[] {
  const issues: string[] = [];
  let previous = new Map<string, H3HandContacts>();
  let previousIndex: number | undefined;
  for (const shot of [...shots].sort((a, b) => a.shotIndex - b.shotIndex)) {
    const current = new Map<string, H3HandContacts>();
    const continuous = previousIndex !== undefined && shot.shotIndex === previousIndex + 1
      && !(typeof shot.handContinuityBreak === 'string' && shot.handContinuityBreak.trim());
    for (const state of Array.isArray(shot.handStates) ? shot.handStates : []) {
      if (!state || typeof state.actor !== 'string' || !state.actor.trim()) continue;
      const actor = state.actor.trim();
      const contacts = state.handContacts;
      if (!validContacts(contacts)) {
        issues.push('第' + shot.shotIndex + '镜 ' + actor + ' 缺少有效handContacts（每只手为物品ID数组或null）。');
        continue;
      }
      const prior = continuous ? previous.get(actor) : undefined;
      if (prior) for (const side of sides) {
        const a = prior[side], b = contacts[side];
        if (a !== null && b !== null && !sameContact(a, b)) {
          issues.push('H3_HAND_CONTACT_DISCONTINUITY: 第' + previousIndex + '→' + shot.shotIndex + '镜 '
            + actor + sideName(side) + '从' + label(a) + '变为' + label(b) + '，缺少已记录的接触变化。');
        }
      }
      current.set(actor, contacts);
    }
    const actions: H3ContactAction[] = Array.isArray(shot.actions) ? [...shot.actions] : [];
    // Preserve source order if an event lacks a clock; otherwise respect the actual timeline.
    if (actions.every((action) => action && Number.isFinite(action.startSec))) {
      actions.sort((a, b) => a.startSec! - b.startSec!);
    }
    const busyUntil = new Map<string, number>();
    for (const action of actions) {
      if (!action || typeof action.actor !== 'string') continue;
      const actor = action.actor.trim();
      const before = current.get(actor);
      if (action.handsAfter || action.requiresFreeHands?.length) {
        if (!before) issues.push('H3_HAND_ACTOR_UNKNOWN: 第' + shot.shotIndex + '镜 ' + action.eventId + ' 缺少行动者的初始接触状态。');
        const busy = busyUntil.get(actor);
        if (busy !== undefined && Number.isFinite(action.startSec) && action.startSec! < busy - 0.001) {
          issues.push('H3_HAND_ACTION_OVERLAP: 第' + shot.shotIndex + '镜 ' + action.eventId + ' 与同一人物上一项双手状态变更重叠，请合并并行动作或明确先后。');
        }
        if (Number.isFinite(action.endSec)) busyUntil.set(actor, Math.max(busy ?? -Infinity, action.endSec!));
      }
      if (action.requiresFreeHands !== undefined) {
        if (!Array.isArray(action.requiresFreeHands) || action.requiresFreeHands.some((side: unknown) => !sides.some((valid) => valid === side))) {
          issues.push('第' + shot.shotIndex + '镜 ' + action.eventId + ' requiresFreeHands 无效。');
        } else for (const side of sides) {
          if (!action.requiresFreeHands.includes(side)) continue;
          const contact = before?.[side];
          if (contact === null || contact === undefined) issues.push('H3_HAND_FREE_UNKNOWN: 第' + shot.shotIndex + '镜 ' + action.eventId + ' ' + actor + sideName(side) + '是否空闲尚未确认，不能直接假定空手。');
          else if (contact.length) issues.push('H3_HAND_OCCUPIED: 第' + shot.shotIndex + '镜 '
            + action.eventId + ' ' + actor + sideName(side) + '仍接触' + label(contact) + '，不能执行需要空手的动作；先记录释放或交接。');
        }
      }
      if (!action.handsAfter) continue;
      const after = action.handsAfter.handContacts;
      if (!validContacts(after)) {
        issues.push('第' + shot.shotIndex + '镜 ' + action.eventId + ' handsAfter 缺少有效handContacts。');
        continue;
      }
      current.set(actor, after);
    }
    previous = current;
    previousIndex = shot.shotIndex;
  }
  return issues;
}
