import assert from 'node:assert/strict';
import { buildHostDirectorPlanningRules, DIRECTOR_CAMERA_DRAFT_RULE, SUPER_DIRECTOR_REVIEW_RULE } from '../src/superDirector/hostAdapter';
import { requestShotRecommendation } from '../src/services/llm';
import type { TextApiConfig } from '../src/types';
import { directorStylePresets, filterDirectorStylePresets, resolveDirectorStylePreset } from '../src/directorStyles';

const style = 'super_director_h3';
for (const input of [{}, {targetPromptFormat:'h3' as const}, {targetPromptFormat:'seedance' as const,directorStyleId:style}, {directorStyleId:style}, {targetPromptFormat:'h3' as const,directorStyleId:'standard_cinema'}, {targetPromptFormat:'h3' as const,directorStyleId:'__proto__'}]) {
  assert.equal(buildHostDirectorPlanningRules(input),'');
}
const direct = (id:string, requiredShotCount?:number) => buildHostDirectorPlanningRules({targetPromptFormat:'h3',directorStyleId:id,requiredShotCount});
assert.equal(direct(style), direct(style));
assert.match(direct(style),/智能分镜/);
assert.match(direct(style,1),/连续摄影设计/);
assert.match(direct('super_director_h3_longtake',3),/镜头数量及时间合同优先/);
assert.match(direct('super_director_h3_transition'),/转场设计/);
assert.match(direct('super_director_h3_mv'),/音乐资料缺失时不猜节拍/);
assert.match(SUPER_DIRECTOR_REVIEW_RULE,/保留有效摄影/);
assert.equal(directorStylePresets[0].id,'standard_cinema');
const presets=filterDirectorStylePresets('超级导演');
assert.equal(presets.length,4);
for (const preset of presets) {
  assert.equal(resolveDirectorStylePreset(preset.id).id,preset.id);
  assert.ok(direct(preset.id));
}
console.log('super director host adapter checks passed');

// Capture the host's serialized request at the desktop transport boundary.
const config: TextApiConfig = {
  enabled: true, provider: 'openai_compatible', baseUrl: 'https://host.invalid/v1',
  apiKey: 'fixture', model: 'fixture', temperature: 0, maxTokens: 8192, vision: false,
};
const story = '门边的人说：“请进。”';
const shot = {
  startSec: 0, endSec: 5, sourceExcerpt: story, purpose: '招呼来客', subject: '门边的人',
  action: '开口招呼', camera: '静止中景', transition: '连续', lighting: '窗光', sound: '环境声',
  result: '留在门边', space: '门边', direction: '面向来客', performance: '开口说话', dialogue: '请进。',
};
const fixture = JSON.stringify({ shots: [shot], reason: '完整呈现招呼', breakdown: [] });
type Message = { role: string; content: string };
let requests: Message[][] = [];
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
Object.defineProperty(globalThis, 'window', { configurable: true, value: { lianhuaDesktop: {
  request: async ({ body }: { body: string }) => {
    requests.push(JSON.parse(body).messages);
    return { status: 200, body: JSON.stringify({ choices: [{ message: { content: fixture } }] }) };
  },
} } });
try {
  async function capture(targetPromptFormat?: 'h3' | 'seedance', superDirectorEnabled?: boolean, extraRequirement = '摄影指令：/TOPDOWN /GROUNDLEVEL', fiveStagePlanning = false) {
    requests = [];
    const result = await requestShotRecommendation(config, {
      durationSec: 5, requiredShotCount: 1, workflow: 'drama', pace: 'standard', story,
      extraRequirement, targetPromptFormat, superDirectorEnabled, fiveStagePlanning,
    }, { reviewWithAi: true });
    assert.equal(requests.length, 2);
    assert.equal(result.shots[0].dialogue, shot.dialogue);
    return requests;
  }
  const baseline = await capture();
  assert.deepEqual(await capture('h3', false), baseline);
  assert.deepEqual(await capture('seedance', true), baseline);
  const enabled = await capture('h3', true);
  for (const [index, messages] of enabled.entries()) {
    const system = messages.find(m => m.role === 'system')!.content;
    assert.equal(system.includes('连续摄影设计'), index === 0);
    assert.equal(system.includes('P70-TOPDOWN-GROUND'), index === 0);
    assert.equal(system.includes(SUPER_DIRECTOR_REVIEW_RULE), index === 1);
    assert.deepEqual(messages.find(m => m.role === 'user'), baseline[index].find(m => m.role === 'user'));
  }
  const five = await capture('h3', true, undefined, true);
  assert.equal(five.length, enabled.length);
  assert.equal(JSON.stringify(five[0]).split('吃猪侠五项规划').length,2);
  assert.deepEqual(five[1],enabled[1]);
  assert.doesNotMatch(JSON.stringify(enabled),/吃猪侠五项规划/);
  assert.deepEqual(await capture('seedance',true,undefined,true),baseline);
  assert.deepEqual(await capture('h3',false,undefined,true),baseline);
  const explicit = '摄影指令：/MS /STATIC';
  const explicitOff = await capture('h3', false, explicit);
  assert.deepEqual(await capture('seedance', true, explicit), explicitOff);
  const explicitOn = await capture('h3', true, explicit);
  for (const [index, messages] of explicitOn.entries()) {
    const system = messages.find(m => m.role === 'system')!.content;
    const user = messages.find(m => m.role === 'user')!.content;
    const baselineUser = explicitOff[index].find(m => m.role === 'user')!.content;
    assert.ok(system.includes(DIRECTOR_CAMERA_DRAFT_RULE));
    assert.ok(user.includes('directorCameraEnglishDraft'));
    assert.ok(user.includes('The camera holds a static shot.'));
    assert.ok(user.includes('The framing is a medium shot.'));
    assert.ok(!baselineUser.includes('directorCameraEnglishDraft'));
    assert.ok(!system.includes('The camera holds a static shot.'));
  }
  requests = [];
  const framed = await requestShotRecommendation(config, { durationSec: 5, requiredShotCount: 1,
    workflow: 'drama', pace: 'standard', story, targetPromptFormat: 'h3',
    superDirectorEnabled: true, extraRequirement: '摄影指令：/CU /STATIC' }, { reviewWithAi: true });
  assert.equal(framed.shots[0].directorFraming, 'CU', 'the explicit close-up remains authoritative even when the reviewed camera says medium shot');
  assert.equal(requests.length, 2, 'framing preservation uses the existing planning and review requests');
} finally {
  if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}
console.log('super director host request and review checks passed');
