import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFeihou,resolveFeihou} from '../src/feihouPlan';
import {compileDirector,modelInput,selectedSkills} from '../src/directorRuntime';
import {telaDefaults} from '../src/telaPlan';
const md=[
  '@fps 24','@characters','1 = Lead','===== FEIHOU_SHOT 01 =====','@range 00:02.50-00:08.50',
  '@pictures 1,2','@split 00:05.50','@x-secret never-run',
  'subject_definitions:','<Subject 1> from <Picture 1>.','summary:','River','retention_analysis:','Keep <Picture 2>.',
  'detailed_description:','[Shot 1] <Video 1> <d>hello</d>','overall_soundscape:','Water','non_diegetic_music:','N/A',
  '===== FEIHOU_SHOT 02 =====','@range 8.5-12.5','@continue','Move left.',
  '===== FEIHOU_SHOT 03 =====','@range 12.5-17.5','A new scene.',
].join('\n');
const plan=parseFeihou(md,'demo.md');
const mapped=resolveFeihou(plan,{1:'actor',2:'river'},['river'],0);
const brief={...mapped,local:'LOCAL',reference:'',anchors:'',direction:'',imports:[{name:'demo',raw:md}]};
test('absolute split coordinates, cut versus continuation and explicit asset remap',()=>{
  assert.deepEqual(mapped.cuts.map(c=>c.seconds),[3,3,4,5]);
  assert.deepEqual(mapped.cuts.map(c=>c.reset),[false,false,false,true]);
  assert.deepEqual(mapped.images,['river','actor']);
  assert.equal(mapped.cuts[0].fields?.subject_definitions,'<Subject 1> from <Picture 2>.');
  assert.deepEqual(plan.blocks[0].other,['@x-secret never-run']);
  assert.equal(plan.video,true);
  const result=compileDirector(brief,{...telaDefaults(),images:mapped.images,clip:'movie',audio:'generate'});
  assert.equal(result.patch.seconds,15);
  assert.equal(result.plan.parts.join('').match(/hello/g)?.length,1);
  assert.ok(result.plan.parts[0].includes('Keep <Picture 1>.')&&result.plan.parts[0].includes('Water'));
  assert.ok(!result.plan.parts[3].includes('Keep <Picture 1>.')&&!result.plan.parts[3].includes('Water'));
  assert.ok(result.plan.parts.every(part=>!part.includes('@x-secret')));
});
test('only selected skills and mapped reference numbers enter the request',()=>{
  const input=modelInput(brief,141);
  assert.ok(!input.includes('never-run')&&!input.includes('LOCAL')&&!input.includes('actor'));
  assert.ok(selectedSkills(brief).some(s=>s.name.includes('FeiHou')));
  assert.equal(selectedSkills({...brief,superDirector:true}).length,selectedSkills(brief).length+1);
});
test('invalid times and unassigned references give actionable import errors',()=>{
  assert.throws(()=>parseFeihou(md.replace('00:05.50','00:12.00'),'test'),/拆点/);
  assert.throws(()=>parseFeihou(md.replace('8.5-12.5','7-12.5'),'test'),/重叠/);
  assert.throws(()=>resolveFeihou(plan,{1:'one'},[],0),/图卡 2/);
});
