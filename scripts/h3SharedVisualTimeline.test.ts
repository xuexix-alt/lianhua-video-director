import assert from 'node:assert/strict';
import { h3VisualHandStateIssues, mergeH3VisualSources, type H3VisualTimelineSource } from '../src/h3SharedVisualTimeline';
import type { H3PerformancePlan, VideoShot } from '../src/types';

const validSources = new Map<number, H3VisualTimelineSource>([[1, {
  shotIndex: 1,
  staging: '无名主角站在立柱旁，胸前托住手机。',
  visibleActors: ['无名主角'],
  handStates: [{ actor: '无名主角', leftHand: '托住胸前手机，掌心向上', rightHand: '五指环握金属立柱', handContacts: { leftHand: ['phone-1'], rightHand: ['pole-1'] } }],
  actions: [{
    eventId: 'raise-phone', actor: '无名主角', movement: '左手将手机抬至胸前上方。',
    visibleResult: '手机停在胸前。', handsAfter: { leftHand: '托住手机', rightHand: '仍握住金属立柱', handContacts: { leftHand: ['phone-1'], rightHand: ['pole-1'] } },
  }],
}]]);

assert.deepEqual(h3VisualHandStateIssues(validSources), []);

const missing = new Map<number, H3VisualTimelineSource>([[1, {
  shotIndex: 1, staging: '无名主角右手抓住立柱。', visibleActors: ['无名主角'],
  actions: [
    { eventId: 'grip', actor: '无名主角', movement: '右手抓住立柱。' },
    { eventId: 'bottle', actor: '无名主角', movement: '拧开瓶盖。' },
  ],
}]]);
const issues = h3VisualHandStateIssues(missing).join(' ');
assert.match(issues, /缺少切入时的双手状态/u);
assert.match(issues, /缺少行动者/u);
assert.match(issues, /缺少handsAfter/u);

const performance: H3PerformancePlan = {
  version: 1, timeBase: 'clip',
  shots: [{ shotIndex: 1, startSec: 0, visualDescription: '车厢内。', events: [] }],
  overallSoundscape: '车厢安静。', nonDiegeticMusic: 'N/A',
};
const canonicalShot = {
  id: 'shot-1', index: 1, startSec: 0, endSec: 5,
  space: '地铁车厢', direction: '主角面向立柱',
  camera: '中景', lighting: '车厢顶灯',
} as VideoShot;
const merged = mergeH3VisualSources(performance, validSources, [canonicalShot]);
assert.match(merged.shots[0].visualDescription, /无名主角的左手：托住胸前手机，掌心向上/u);
assert.match(merged.shots[0].events[0].description, /动作结束时，左手托住手机；右手仍握住金属立柱/u);

const next = (left: string[] | null, right: string[] | null): H3VisualTimelineSource => ({
  shotIndex: 2, visibleActors: ['无名主角'],
  handStates: [{ actor: '无名主角', leftHand: '位置按本镜', rightHand: '位置按本镜',
    handContacts: { leftHand: left, rightHand: right } }],
  actions: [],
});
assert.deepEqual(h3VisualHandStateIssues(new Map([...validSources, [2, next(['phone-1'], ['pole-1'])]])), []);
assert.match(h3VisualHandStateIssues(new Map([...validSources, [2, next([], ['phone-1'])]])).join(' '),
  /H3_HAND_CONTACT_DISCONTINUITY/u);
assert.deepEqual(h3VisualHandStateIssues(new Map([...validSources, [2, next(null, ['pole-1'])]])), []);
const occupied = structuredClone(validSources.get(1)!);
occupied.actions!.push({ eventId: 'free-hand', actor: '无名主角', movement: '伸手拾起硬币', handAction: true,
  requiresFreeHands: ['leftHand'], handsAfter: { leftHand: '拿着硬币', rightHand: '握立柱',
    handContacts: { leftHand: ['coin-1'], rightHand: ['pole-1'] } } });
assert.match(h3VisualHandStateIssues(new Map([[1, occupied]])).join(' '), /H3_HAND_OCCUPIED/u);
const passive = structuredClone(validSources.get(1)!);
passive.actions = [
  { eventId: 'phone-vibrate', actor: '手机', movement: '手机振动', handAction: false },
  { eventId: 'look', actor: '无名主角', movement: '保持站姿，低头看屏幕', handAction: false },
];
assert.deepEqual(h3VisualHandStateIssues(new Map([[1, passive]])), []);
assert.deepEqual(h3VisualHandStateIssues(new Map([[1, {shotIndex:1, staging:'远景中的背景人群', visibleActors:[], handStates:[], actions:[]}]])), []);
console.log('h3SharedVisualTimeline: hand-state assertions passed');
