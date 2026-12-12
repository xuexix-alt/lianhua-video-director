import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MotionUploadCache, motionRange, uploadedVideoPrompt,cloudViewPath} from '../src/comfyVideoUpload';
import {remixDraft} from '../src/videoRemix';
import {createInitialState} from '../src/storage';
import type {FrozenVideoMotionReference} from '../src/videoMotionTypes';

const ref:FrozenVideoMotionReference={assetId:'a',name:'sample',slotIndex:0,bindingId:'x',checksum:'digest',clipStart:35,clipSeconds:7};
test('same project, credentials, source and cut reuse a verified remote file',async()=>{
  const cache=new MotionUploadCache();
  let writes=0,checks=0;
  const send=async()=>({file:'cut'+(++writes)+'.mp4',note:'uploaded'});
  const exists=async()=>{checks++;return true};
  const scope=['project','https://example.invalid','scope'];
  const go=()=>cache.resolve(ref,scope,exists,send);
  await Promise.all([go(),go()]);
  assert.equal((await go()).file,'cut1.mp4');
  assert.equal(writes,1);
  assert.ok(checks>=1);
  await cache.resolve(ref,scope,async()=>false,send);
  assert.equal(writes,2);
  for(const change of [{clipStart:1},{checksum:'other'},{uploadMode:'full' as const},{uploadMode:'original' as const}]){
    await cache.resolve({...ref,...change},scope,exists,send);
  }
  await cache.resolve(ref,[...scope,'changed'],exists,send);
  assert.equal(writes,7);
  const cloud={...ref,uploadMode:'cloud' as const,cloudFile:'clips/my video.mp4'};
  assert.equal((await cache.resolve(cloud,scope,exists,send)).file,cloud.cloudFile);
  await assert.rejects(cache.resolve(cloud,scope,async()=>false,send),/云端/);
  assert.equal(writes,7);
  assert.match(cloudViewPath(cloud.cloudFile),/my\+video.mp4&subfolder=clips/);
  assert.throws(()=>cloudViewPath('../secret.mp4'));
});
test('single shot uses source offset, keeps original timing for full file and never edits authored action',()=>{
  const {project,settings}=createInitialState();
  settings.videoBackend='comfyui';settings.videoSource='comfyui';
  settings.comfyuiVideo={enabled:true,baseUrl:'https://example.invalid',promptPath:'/prompt',activeWorkflowId:'w',workflows:[{id:'w',name:'H3',workflowJson:'{}',mapping:{images:[],videos:[{nodeId:'2',inputName:'video'}],parameters:{duration:{nodeId:'351',inputName:'seconds'}},prompt:[]},createdAt:1,updatedAt:1}]};
  const shot={from:35,seconds:7,action:'Turn around.',sound:'',camera:'',added:false};
  const plan={videoId:'a',brief:'',cast:[],music:'',shots:[shot,{...shot,added:true}]};
  const draft=remixDraft(plan,project,settings,0);
  const video=draft.videoReferences![0];
  assert.deepEqual(motionRange(video),{start:35,seconds:7});
  assert.match(uploadedVideoPrompt(draft.prompt,[video]),/from 0s to 7s. Turn around/);
  assert.match(uploadedVideoPrompt(draft.prompt,[{...video,uploadMode:'full'}]),/from 35s to 42s/);
  assert.equal(remixDraft(plan,project,settings,1).videoReferences!.length,0);
  assert.deepEqual(motionRange(remixDraft(plan,project,settings).videoReferences![0]),{});
});