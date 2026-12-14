import assert from 'node:assert/strict';
import test from 'node:test';
import {requestImageModel} from '../src/services/llm';
import {addQwenProfile} from '../src/qwenImage21';
import {copyEasyH3References} from '../src/videoWorkflowLibrary';
import {withComfyEasyH3Media,bindComfyVideoWorkflow} from '../src/comfyuiVideo';
import {prepareVideoH3ReferenceDraft} from '../src/videoH3ReferenceBinding';
import {diagnose,scanEnvironment} from '../src/comfyEnvironment';

test('Qwen 2.1 request, ordered uploads, history and download via desktop bridge',async()=>{
  const baseUrl='https://example.invalid';
  const source:any={comfyuiVideo:{baseUrl,apiKey:'test'},imageApiProfiles:[{id:'original'}]};
  const s=addQwenProfile(source);
  assert.equal(source.imageApiProfiles.length,1);
  assert.equal(s.imageApiProfiles.length,2);
  assert.equal(addQwenProfile(source,false).imageApi,undefined);
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const imageBytes=Buffer.from(image.split(',')[1],'base64');
  const references=Array.from({length:16},(_,i)=>'data:image/png;base64,'+Buffer.concat([imageBytes,Buffer.from([i])]).toString('base64'));
  const prev=globalThis.window;
  let graph:any,uploads=0,expectedUploads=0;
  let completed:number[]=[];
  const waiting:Array<{index:number,resolve:(value:any)=>void}>=[];
  Object.assign(globalThis,{window:{setTimeout,clearTimeout,lianhuaDesktop:{
    request:async({url,headers,body,multipart}:any)=>{
      assert.equal(headers.Authorization,'Bearer test');
      const ok=(v:any)=>({status:200,body:JSON.stringify(v)});
      if(url===baseUrl+'/upload/image'){
        const index=references.indexOf(multipart.files[0].dataUrl)+1;
        assert.ok(index>0,'upload must retain the input image');
        uploads++;
        return new Promise(resolve=>{
          waiting.push({index,resolve});
          if(waiting.length===expectedUploads){
            for(const item of waiting.splice(0).sort((a,b)=>b.index-a.index)){
              completed.push(item.index);
              item.resolve(ok({name:'r'+item.index+'.png',type:'input'}));
            }
          }
        });
      }
      if(url===baseUrl+'/prompt'){graph=JSON.parse(body).prompt;return ok({prompt_id:'a'});}
      assert.equal(url,baseUrl+'/history/a');
      return ok({a:{status:{completed:true,status_str:'success'},outputs:{468:{images:[{filename:'test.png',type:'output'}]}}}});
    },downloadImage:async(remote:any)=>{assert.match(remote.url||remote,/\/view\?[^ ]*test.png/);return image;}
  }}});
  try{
    for(const n of [0,1,2,16]){
      uploads=0; expectedUploads=n; completed=[];
      const result=await requestImageModel(s.imageApi,{prompt:'blue cup',width:512,height:512,sizeOverride:true,seed:7,preserveReferenceImageOrder:true,referenceImages:references.slice(0,n)});
      assert.equal(result.dataUrl,image);
      assert.equal(uploads,n);
      assert.deepEqual(completed,Array.from({length:n},(_,i)=>n-i));
      assert.equal(graph[409].inputs.seed,7);
      assert.equal(graph[411].inputs.width,512);
      assert.match(graph[408].inputs.prompt,/blue cup/);
      assert.equal(Object.keys(graph[408].inputs).filter(k=>k.startsWith('images.')).length,n);
      assert.equal(!!graph[177],!!n);
      for(let i=1;i<=n;i++)assert.equal(graph[graph[408].inputs['images.image_'+i][0]].inputs.image,'r'+i+'.png');
    }
    uploads=0;
    await assert.rejects(requestImageModel(s.imageApi,{prompt:'cup',referenceImages:Array(17).fill(image),preserveReferenceImageOrder:true}),/16/);
    await assert.rejects(requestImageModel({...s.imageApi,activeComfyuiWorkflowId:s.imageApi.comfyuiWorkflows![1].id},{prompt:'cup',referenceImages:[image]}),/纯文生图/);
    assert.equal(uploads,0);
  }finally{Object.assign(globalThis,{window:prev});}
});
test('asset RefMods shift once, preserve original and protect cross-environment use',()=>{
  const source:any={id:'old',name:'old',mapping:{prompt:[],images:[],outputNodeId:'3'},workflowJson:JSON.stringify({
    1:{class_type:'FeiHouEasyH3Setup',inputs:{h3_media:['2',0],refmods:['4',0],media_1:'old',prompt:'old'}},
    2:{class_type:'FeiHouEasyH3Media',inputs:{}},3:{class_type:'SaveVideo',inputs:{video:['1',0]}},
    4:{class_type:'MiniMaxH3RefModsLoader',inputs:{mod_1:'old'}}})};
  const workflow=withComfyEasyH3Media(copyEasyH3References(source,[source]));
  assert.ok(JSON.parse(source.workflowJson)[4]);
  assert.equal(workflow.mapping.images.length,9);
  const server='https://example.invalid',ctx:any={workflow,backend:'comfyui',server};
  const p:any={characters:[],locations:[],props:[],storyboards:[],assets:['a','b'].map(id=>({id,name:id,tags:[],h3Use:'blue '+id,h3CloudMod:{name:'demo',server,count:2,strength:.8}}))};
  const draft:any={backend:'comfyui',prompt:'subject_definitions:\n<Picture 1>\nintegrated_multimodal_description:\nshot',references:p.assets.map((a:any,i:number)=>({assetId:a.id,slotIndex:1-i,role:'character'})),parameters:{},source:{promptFormat:'h3'}};
  const d=prepareVideoH3ReferenceDraft(p,draft,ctx);
  assert.equal(d.issue,undefined);
  assert.match(d.draft.prompt,/<Picture 4>: blue a/);
  assert.match(d.draft.prompt,/<Picture 3>: blue b/);
  assert.equal(prepareVideoH3ReferenceDraft(p,d.draft,ctx).draft.prompt,d.draft.prompt);
  assert.ok(prepareVideoH3ReferenceDraft(p,draft,{...ctx,server:'other'}).issue);
  assert.equal(prepareVideoH3ReferenceDraft(p,{...draft,reuseTaskId:'x'},ctx).draft.prompt,draft.prompt);
  const graph=bindComfyVideoWorkflow(workflow,d.draft.prompt,['a.png','b.png'],{},draft.references,[],undefined,[],undefined,d.draft.h3Delivery?.mods);
  const loader=graph[String((graph[1].inputs.refmods as string[])[0])].inputs;
  assert.equal(loader.mod_1,'demo');
  assert.equal(loader.mod_2,'(none)');
  assert.equal(loader.components_1,'Visual');
  assert.equal(loader.strength_1,.8);
});
test('M8 distinguishes active nested LoRA and optional autogrow',async()=>{
  const schema={FeiHouEasyH3LoraStack:{input:{required:{prompt:['STRING'],images:['COMFY_AUTOGROW_V3',{template:{min:0,names:['image_1']}}]}},output_node:true}};
  const env=await scanEnvironment(async path=>path==='/object_info'?schema:path==='/models'?['loras']:[],[]);
  const run=(on:boolean)=>diagnose({name:'qa',mapping:{prompt:[{nodeId:'1',inputName:'prompt'}],images:[]},workflowJson:JSON.stringify({1:{class_type:'FeiHouEasyH3LoraStack',inputs:{prompt:'cup',lora_1:{on,lora:'missing'},'+ 添加 LoRA':''}}})} as any,env).issues;
  assert.deepEqual(run(false),[]);
  assert.match(run(true).join(''),/缺少已启用 LoRA/);
});
