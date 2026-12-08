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
