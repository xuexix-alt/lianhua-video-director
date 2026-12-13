import {createServer} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {installVideoSettingsQa,videoSettingsQaWorkflow} from './videoWorkflowSettingsUiQa.mjs';

const server=await createServer({server:{host:'127.0.0.1',port:0,open:false}});
await server.listen();
const browser=await chromium.launch();
try{
  const page=await browser.newPage({viewport:{width:1300,height:860}});
  page.setDefaultTimeout(9000);
  const click=(name,role='button')=>page.getByRole(role,{name,exact:true}).click();
  await installVideoSettingsQa(page,server.resolvedUrls.local[0]);
  await click('ComfyUI 视频','tab');
  const calls=[];
  await page.route('http://127.0.0.1:8188/**',route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname;
    calls.push(request.method()+path);
    return route.fulfill({json:path==='/system_stats'?{devices:[{name:'Test GPU'}]}:path==='/models'?['checkpoints']:{
      Loader:{input:{required:{ckpt_name:[['new/test.gguf']]}}},
      PrimitiveStringMultiline:{input:{required:{value:['STRING']}},output:['STRING']},
      VHS_VideoCombine:{input:{},output_node:true},LoadImage:{input:{}},KSampler:{input:{}}
    },headers:{'access-control-allow-origin':'*'}});
  });
  await page.getByLabel('计算环境名称').fill('QA');
  await click('保存环境');
  const workflow={...JSON.parse(videoSettingsQaWorkflow),'5':{class_type:'Loader',inputs:{ckpt_name:'old/test.gguf'}}};
  await page.locator('.video-settings-redesign input[type=file]').setInputFiles({name:'qa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(workflow))});
  await click('管理 Workflow');
  await click('环境检查','tab');
  await click('检查兼容性');
  await page.getByText('Test GPU',{exact:false}).waitFor();
  await click('匹配唯一同名文件 (1)');
  assert.equal(await page.getByLabel('模型 5 ckpt_name').inputValue(),'new/test.gguf');
  await click('保存工作流');
  await click('基本信息','tab');
  await click('环境检查','tab');
  await page.getByText(/离线快照/).waitFor();
  assert.equal(await page.getByLabel('模型 5 ckpt_name').inputValue(),'new/test.gguf');
  assert.ok(calls.every(s=>s.startsWith('GET/')));
  await click('完成');
  await page.evaluate(()=>{
    window.lianhuaDesktop={...window.lianhuaDesktop,requestLocalCodex:async req=>{
      if(req.kind!=='imageCapability')throw Error('Unexpected Codex request');
      return {kind:req.kind,supported:true};
    }};
  });
  await click('图片 API','tab');
  await page.locator('.image-api-connection select').first().selectOption('local_codex');
  await click('检测生图能力');
  await page.getByText(/Codex 已报告支持内置生图/).waitFor();
  assert.equal(await page.locator('.image-api-form').getByText('获取模型',{exact:true}).count(),0);
  console.log('PASS Codex image tool capability UI');
  await page.getByText('从 ComfyUI 视频连接新增 Qwen Image 2.1',{exact:true}).click();
  await click('新增并选用 Qwen 2.1');
  await page.getByText('图片工作流兼容性 · 检查节点与模型',{exact:true}).click();
  await page.getByLabel('模拟参考图数量').selectOption('2');
  // The saved QA video endpoint has no Qwen nodes. Its cache must flag them.
  await page.getByText(/TextEncodeQwenImage21.*未注册此节点/).waitFor();
  await page.getByText(/离线快照/).waitFor();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('lianhua_video_director_state_v22')).settings.imageApi.model==='Qwen Image 2.1');
  const state=await page.evaluate(()=>JSON.parse(localStorage.getItem('lianhua_video_director_state_v22')).settings);
  assert.equal(state.imageApi.baseUrl,state.comfyuiVideo.baseUrl);
  assert.equal(state.imageApi.comfyuiWorkflows.length,2);
  assert.ok(state.imageApiProfiles.some(p=>p.backend==='local_codex'));
  assert.ok(calls.every(s=>s.startsWith('GET/')));
  console.log('PASS Qwen profile, adaptive reference count, previous profile preserved');
  console.log('PASS profile, compatibility, explicit mapping, offline cache, no submission');
}finally{await browser.close();await server.close();}
