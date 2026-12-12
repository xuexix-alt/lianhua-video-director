import assert from 'node:assert/strict';
import { h3VisualHandStateIssues, mergeH3VisualSources, type H3VisualTimelineSource } from '../src/h3SharedVisualTimeline';
import type { H3PerformancePlan, VideoShot } from '../src/types';

const validSources = new Map<number, H3VisualTimelineSource>([[1, {
  shotIndex: 1,
  staging: '无名主角站在立柱旁，胸前托住手机。',
  visibleActors: ['无名主角'],
  handStates: [{ actor: '无名主角', leftHand: '托住胸前手机，掌心向上', rightHand: '五指环握金属立柱' }],
  actions: [{
    eventId: 'raise-phone', actor: '无名主角', movement: '左手将手机抬至胸前上方。',
    visibleResult: '手机停在胸前。', handsAfter: { leftHand: '托住手机', rightHand: '仍握住金属立柱' },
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

console.log('h3SharedVisualTimeline: hand-state assertions passed');
