import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnose,applyEnvironment,environmentId,scanEnvironment} from '../src/comfyEnvironment';
import {resolveComfyVideoWorkflow} from '../src/videoWorkflowSelection';
import {saveVideoWorkflowPreset} from '../src/videoWorkflowLibrary';
const url='https://cloud.example/proxy';
const graph={
  '1':{class_type:'Loader',inputs:{ckpt_name:'old/a.gguf',seed:1}},
  '2':{class_type:'Save',inputs:{model:['1',0],prompt:'scene',steps:4}}
};
const workflow={id:'test',name:'test',createdAt:1,updatedAt:1,workflowJson:JSON.stringify(graph).replace('"seed":1','"seed":18446744073709551614'),mapping:{prompt:[{nodeId:'2',inputName:'prompt'}],images:[]}};
const definitions={
  Loader:{input:{required:{ckpt_name:[['x/a.gguf','b.gguf']],seed:['INT']},optional:{image:[['private-photo.jpg']]}},output:['MODEL']},
  Save:{input:{required:{model:['MODEL'],prompt:['STRING',{default:'private text'}],steps:['INT',{min:1,max:6}]}},output_node:true,output:[]}
};
const read=async(path:string)=>path==='/object_info'?definitions:path==='/models'?['checkpoints']:{devices:[{name:'GPU',vram_total:2**30}]};
test('environment excludes credentials and input defaults',async()=>{
  for(const raw of ['https://token@example.org','file:///root','https://host/?key=X'])assert.equal(environmentId(raw),'');
  const env=await scanEnvironment(read,[]);
  assert.doesNotMatch(JSON.stringify(env),/private/);
  assert.equal(env.gpu,'GPU · 1.0 GiB');
  assert.equal(env.complete,true);
});
test('partial access never means a missing plugin',async()=>{
  const env=await scanEnvironment(async path=>{if(path==='/object_info/Loader')return definitions;throw Error('HTTP 403');},['Loader','Save']);
  assert.equal(env.complete,false);
  assert.match(diagnose(workflow,env).issues.join(),/未覆盖/);
  await assert.rejects(scanEnvironment(async()=>({}),[]),/未读取/);
});
test('mapping frozen once per endpoint, exact preservation of seeds and template',async()=>{
  const env=await scanEnvironment(read,[]);
  const report=diagnose(workflow,env);
  assert.equal(report.issues.length,1);
  const m=report.models[0];
  assert.equal(m.suggestion,'x/a.gguf');
  const saved=saveVideoWorkflowPreset({enabled:true,baseUrl:url+'/',apiKey:'',workflows:[]},{...workflow,environments:{[url]:[{...m,value:m.suggestion!}]}});
  const execution=resolveComfyVideoWorkflow(saved)!;
  assert.deepEqual(diagnose(execution,env).issues,[]);
  assert.match(execution.workflowJson,/18446744073709551614/);
  assert.equal(execution.environments,undefined);
  assert.match(saved.workflows[0].workflowJson,/old\/a/);
  assert.equal(resolveComfyVideoWorkflow({...saved,baseUrl:url+'2'})?.workflowJson,workflow.workflowJson);
  const revised={...saved.workflows[0],workflowJson:workflow.workflowJson.replace('old/a','new/b')};
  assert.equal(applyEnvironment(revised,url).workflowJson,revised.workflowJson);
  const changed=structuredClone(definitions);
  changed.Loader.input.required.ckpt_name=[['a/a.gguf','b/a.gguf']];
  assert.equal(diagnose(workflow,await scanEnvironment(async()=>changed,[])).models[0].suggestion,undefined);
});
test('connections, port types, required inputs and range issues name the node',async()=>{
  const invalid={...workflow,workflowJson:JSON.stringify({
    '1':{class_type:'Loader',inputs:{seed:['2',0]}},
    '2':{class_type:'Save',inputs:{prompt:['1',0],model:['9',2],steps:20}},
    '3':{class_type:'Missing',inputs:{}}
  })};
  const issues=diagnose(invalid,await scanEnvironment(read,[])).issues.join();
  for(const s of ['必填项','循环','找不到上游','端口','连线类型','超出范围','#3 Missing'])assert.ok(issues.includes(s),issues);
});
