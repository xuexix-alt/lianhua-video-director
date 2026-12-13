import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {importLegacyPreset,exportPreset} from '../src/promptPreset/importer';
import {prepare} from '../src/promptPreset/pipeline';
import {tasks,extensionNames} from '../src/promptPreset/model';
import {buildDirectorInstruction} from '../src/directorInstructions';

const original=JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
const {preset}=importLegacyPreset(original);
assert.equal(preset.sourceFormat,'deepseek-v4.1f-1_1');
assert.equal(original.prompts.length,36);
assert.equal(original.prompt_order[0].order.length,35);
assert.equal(original.extensions.SPreset.RegexBinding.regexes.length,7);
assert.equal(original.extensions.SPreset.LogUpload.enabled,true);
assert.equal(original.prompt_order[0].character_id,preset.prompt_order[0].character_id);
assert.deepEqual(preset.prompt_order[0].order.slice(0,35),original.prompt_order[0].order);
const exported=exportPreset(preset);
const raw:any=preset.rawMetadata!.legacy;
assert.equal(raw.extensions.regex_scripts.length,0);
const settings=JSON.parse(raw.prompts.find((b:any)=>b.identifier==='SPresetSettings').content);
assert.deepEqual(settings,raw.extensions.SPreset);
assert.deepEqual(Object.keys(settings).sort(),[...extensionNames].sort());
assert.equal(settings.RegexBinding.regexes.length,0);
assert.equal(settings.LogUpload.enabled,false);
for(const rule of original.extensions.regex_scripts)assert.ok(!exported.includes(rule.id));
for(const item of original.prompts){
  if(item.identifier==='SPresetSettings')continue;
  const b=preset.prompts.find(x=>x.identifier===item.identifier)!;
  assert.ok(b);
  for(const k of ['enabled','role','injection_order','injection_depth','injection_position','injection_trigger','system_prompt','marker','forbid_overrides'] as const)
    if(k in item)assert.deepEqual(b[k],item[k]);
  if(item.content?.length>20)assert.ok(!exported.includes(JSON.stringify(item.content)));
}
assert.deepEqual(importLegacyPreset(JSON.parse(exported)).preset,preset);
for(const task of tasks)for(const on of [false,true]){
  const system=[buildDirectorInstruction({task}).text,'JSON'];
  const plan=prepare({preset,task,system,user:'纸船靠岸',matureContentEnabled:on,hasDialogue:true,
    scopes:{project:{leadCharacter:'船夫持伞',primarySpeaker:'船夫发言'}},
    history:[{role:'user',content:'前镜靠岸'}],provider:{temperature:0.35,max_tokens:4096}});
  assert.equal(plan.parameters.temperature,0.35);
  assert.equal(plan.parameters.max_tokens,4096);
  for(const line of ['船夫持伞','船夫发言','前镜靠岸','纸船靠岸','JSON'])
    assert.equal(plan.messages.filter(m=>m.content===line).length,1);
  assert.equal(plan.messages.filter(m=>m.sourceBlockId==='mature').length,Number(on));
  assert.doesNotMatch(JSON.stringify(plan.messages),/getChatMessages|<%|SPresetSettings/);
}
console.log('36 definitions, 35 order entries, 10 extensions, 3 regex copies, roundtrip and '+(tasks.length*2)+' task variants passed.');
if(process.argv[3]){
  // Portable copy only carries the adapted modules, never the private archive.
  delete preset.rawMetadata;
  delete (preset.extensions as any).legacySPreset;
  delete (preset.extensions as any).SPresetSettings;
  preset.id='lianhua-director-deepseek-v1';
  const portable=exportPreset(preset);
  assert.deepEqual(importLegacyPreset(JSON.parse(portable)).preset,preset);
  writeFileSync(process.argv[3],portable+'\n');
}
