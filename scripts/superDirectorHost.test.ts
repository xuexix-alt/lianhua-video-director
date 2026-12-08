import assert from 'node:assert/strict';
import { buildHostDirectorPlanningRules, SUPER_DIRECTOR_REVIEW_RULE } from '../src/superDirector/hostAdapter';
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
