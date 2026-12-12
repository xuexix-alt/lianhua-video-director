import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allowsTool} from '../electron/directorAgent.cjs';
import {applyProposal,instruction,proposal,snapshot,type Inputs} from '../src/directorWorkspace';

const input:Inputs={story:'正文',requirement:'保留',characterId:'c',boardId:'b',
  project:{id:'p',activeChapterId:'a',characters:[{id:'c',name:'甲',nsfwProfile:'private'},{id:'d',name:'private'}],
    storyboards:[{id:'b',shots:[{action:'走',prompt:'private'}]}],generationTasks:[{status:'failed',requestBody:'private'}],assets:['private']} as any,
  jobs:[{id:'abcd',project:'p',log:'private',qa:{frames:97,issues:['private']},review:{note:'private'}},{project:'other',id:'private'}] as any};
test('workspace and unknown modes have no tools while M5 retains only its read tools',()=>{
  for(const mode of ['workspace','unrecognized','chat','rewrite']){
    assert.equal(allowsTool(mode,'list_render_jobs'),['chat','rewrite'].includes(mode));
    assert.equal(allowsTool(mode,'preview_windows'),['chat','rewrite'].includes(mode));
    for(const name of ['submit','delete','review','exec','apply_patch'])assert.equal(allowsTool(mode,name),false);
  }
});
test('opt-in context excludes private fields and other project jobs',()=>{
  assert.equal(snapshot(input,'剧情',[]).data,'{}');
  const s=snapshot(input,'审片',['剧情','分镜','角色资产','生成','审片']);
  assert.doesNotMatch(instruction(s,'检查',false),/private|保留/);
  assert.match(s.data,/97/);
  for(const stage of ['生成','审片'] as const)assert.throws(()=>proposal(snapshot(input,stage,[stage]),'{"text":"通过"}'));
});
test('deny extra operations and stale targets before any write',()=>{
  const s=snapshot(input,'剧情',['剧情']);
  for(const bad of ['{"text":"X","path":"assets"}','{"text":"X","delete":true}','{"text":1}','null','{}'])assert.throws(()=>proposal(s,bad));
  const d=proposal(s,'{"text":"新稿"}');
  let writes=0;
  const write=()=>{writes++;};
  for(const changes of [{story:'新编辑'},{project:{...input.project,id:'p2'}},{project:{...input.project,activeChapterId:'b'}}])
    assert.throws(()=>applyProposal(d,snapshot({...input,...changes},'剧情',['剧情']),write,write));
  assert.equal(writes,0);
  applyProposal(d,s,write,assert.fail);
  assert.equal(writes,1);
});
test('character and shot suggestions append only, preserving the existing requirement',()=>{
  for(const stage of ['角色资产','分镜'] as const){
    const s=snapshot(input,stage,[stage]);
    const d=proposal(s,'{"text":"追加"}');
    applyProposal(d,s,assert.fail,v=>assert.equal(v,'保留\n追加'));
    assert.throws(()=>applyProposal({...d,after:'覆盖'},s,assert.fail,assert.fail),/追加/);
    assert.throws(()=>applyProposal(d,snapshot({...input,requirement:'修改'},stage,[stage]),assert.fail,assert.fail),/变化/);
  }
});
