import assert from 'node:assert/strict';
import { parseCameraDsl, explicitCameraDsl, routeCameraKnowledge, routeCameraPreferences } from '../src/superDirector/cameraDsl';
import { buildHostDirectorPlanningRules, buildHostCameraKnowledgeRules } from '../src/superDirector/hostAdapter';

const commands = (s:string) => parseCameraDsl(s).shots.flatMap(shot=>shot.phases.flatMap(p=>p.commands.map(c=>c.canonical)));
assert.deepEqual(commands('/MS /PANRIGHT:SLOW'), ['/MS','/PAN:R:SLOW']);
assert.deepEqual(commands('/DOLLYIN:SLOW:20%'), ['/DOLLYIN:20%:SLOW']);
assert.deepEqual(commands('/LENS50 /35MM'), ['/LENS:50','/LENS:35']);
assert.deepEqual(commands('/DOLLY:L'), ['/TRUCK:L']);
assert.deepEqual(commands('/HANDHELDFOLLOW:A'), ['/HANDHELD','/FOLLOW:A']);
for (const s of ['/STATIC /PAN:R','/TRIPOD /TRUCK:L','/PAN:R:L','/PAN:L /PAN:R','0-3s: /PAN:L 2-4s: /PAN:R','/NOTREAL']) {
  assert.equal(parseCameraDsl(s).complete,false,s);
}
for (const s of ['/DOLLYIN /ZOOMOUT','/STATIC /RACKFOCUS:FG>BG','/PAN:L THEN /PAN:R','0-2s: /PAN:L 2-4s: /PAN:R','S1: /MS /PAN:R\nS2: /CU /STATIC']) {
  assert.equal(parseCameraDsl(s).complete,true,s);
}
for (const [dsl, code, level] of [
  ['/TOPDOWN /GROUNDLEVEL', 'HARD_CONFLICT:P70-TOPDOWN-GROUND', 'error'],
  ['/GROUNDLEVEL /TOPDOWN', 'HARD_CONFLICT:P70-TOPDOWN-GROUND', 'error'],
  ['/HANDHELD /GIMBAL', 'SOFT_CONFLICT:P40-HANDHELD-STABILIZER', 'warning'],
  ['/AERIAL /SHOULDER', 'CONTEXT_DEPENDENT:P30-AERIAL-HANDHELD', 'warning'],
]) {
  assert.ok(parseCameraDsl(dsl).diagnostics.some(d => d.code === code && d.level === level), dsl);
}
assert.equal(parseCameraDsl('/TOPDOWN THEN /GROUNDLEVEL').complete, true);
assert.equal(routeCameraKnowledge('/MFS /FOLLOW CUT /MS', 'REF2VA').relatedCount, 0);
for (const dsl of ['/LENS50 /WIDEANGLE', '/THIRDS:L /LOOKROOM:L',
  '/TRACKSIDE:R /SCREEN:R2L', '/FOLLOW /SCREEN:TOWARD', '/LEAD /SCREEN:AWAY',
  '/POV:A /EYELINE:A>CAM', '/LENS50 0-2s: /WIDEANGLE']) {
  assert.equal(parseCameraDsl(dsl).complete, false, dsl);
}
for (const dsl of ['/LENS35 /WIDEANGLE', '/LENS35 /NORMAL', '/THIRDS:L /LOOKROOM:R',
  '/TRACKSIDE:R /SCREEN:L2R', '/POV:A /EYELINE:B>CAM', '/LENS50 THEN /WIDEANGLE']) {
  assert.equal(parseCameraDsl(dsl).complete, true, dsl);
}
assert.equal(routeCameraKnowledge('/MFS /FOLLOW: unsupported', 'REF2VA').relatedCount, 0);
assert.match(parseCameraDsl('/DOLLYIN /ZOOMOUT').diagnostics[0].code,/SPECIAL_TECHNIQUE/);
assert.equal(explicitCameraDsl(['普通跟拍'],'https://example.com/a\n摄影指令：/MS /PAN:R'),'/MS /PAN:R');
assert.equal(routeCameraKnowledge('/MFS /FOLLOW','REF2VA').relatedCount,1);
assert.equal(routeCameraKnowledge('/MFS /FOLLOW').relatedCount,0);
assert.equal(routeCameraKnowledge('0-2s: /MFS /FOLLOW','REF2VA').relatedCount,0);
assert.match(routeCameraKnowledge('/MFS /FOLLOW','REF2VA').ruleText,/不能视为当前镜头的成功率/);
assert.match(routeCameraPreferences(['缓慢推镜','摇镜头']),/DOLLYIN/);
assert.equal(routeCameraPreferences(['子弹时间','分屏效果']),'');
assert.equal(routeCameraPreferences(['缓慢推镜'],['DOLLYIN']),'');
assert.equal(buildHostDirectorPlanningRules({targetPromptFormat:'h3',directorStyleId:'standard_cinema'}),'');
assert.equal(buildHostDirectorPlanningRules({targetPromptFormat:'seedance',directorStyleId:'standard_cinema',superDirectorEnabled:true}),'');
assert.match(buildHostDirectorPlanningRules({targetPromptFormat:'h3',directorStyleId:'standard_cinema',superDirectorEnabled:true}),/智能分镜/);
const route = await buildHostCameraKnowledgeRules({cameraTerms:['移焦'],extraRequirement:'摄影指令：/MFS /FOLLOW',generationMode:'reference'});
assert.match(route,/MM_02_FOLLOW/);
assert.match(route,/RACKFOCUS/);
console.log('camera DSL, routing, and overlay checks passed');
