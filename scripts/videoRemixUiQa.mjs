import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null } });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1266, height: 792 } });
const key = 'lianhua_video_director_state_v22';
const output = 'output/playwright/video-remix/';
mkdirSync(output, { recursive: true });
const snap = name => page.screenshot({path: output + name + '.png'});
const errors = [];
const calls = [];
const button = name => page.getByRole('button', {name, exact: true});

page.setDefaultTimeout(7500);
page.on('pageerror', e => errors.push(e.message));
try {
  await page.route('**/*', async route => {
    const target = new URL(route.request().url());
    if (target.origin !== new URL(url).origin) return route.abort();
    if (!target.pathname.startsWith('/qa/')) return route.continue();
    const body = route.request().postDataJSON();
    calls.push(body);
    const shots=[{from:0,seconds:1,action:'<Role 1> turns.',camera:'Static',sound:'Wind',added:false}];
    if(calls.length===2)shots.push({seconds:5,action:'The traveler leaves.',camera:'Tilt down',sound:'',added:true});
    return route.fulfill({json:{choices:[{message:{content:JSON.stringify({shots})},finish_reason:'stop'}]}});
  });
  await page.goto(url,{waitUntil:'networkidle',timeout:60000});
  await page.waitForFunction(k=>localStorage.getItem(k),key);
  await page.evaluate(async ({key,url})=>{
    const state=JSON.parse(localStorage.getItem(key));
    const now=Date.now();
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
    const ctx=canvas.getContext('2d');ctx.fillStyle='teal';ctx.fillRect(0,0,320,180);
    const img=canvas.toDataURL();
    const stream=canvas.captureStream(12);
    const recorder=new MediaRecorder(stream,{mimeType:'video/webm'});
    const data=new Promise(resolve=>recorder.ondataavailable=e=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(e.data);});
    recorder.start();
    for(let i=0;i<12;i++){ctx.fillStyle='white';ctx.fillRect(i*10,0,10,60);await new Promise(r=>setTimeout(r,90));}
    recorder.stop();
    const project={...state.project,id:'remix-test',name:'旅途',assets:[
      {id:'v',name:'原片',mediaType:'video',type:'video',role:'motion',dataUrl:await data,mimeType:'video/webm',createdAt:now,updatedAt:now,durationSec:1},
      {id:'p',name:'旅人',mediaType:'image',type:'character',role:'character',dataUrl:img,mimeType:'image/png',createdAt:now,updatedAt:now}]};
    state.project=project;state.projects=[project];state.activeProjectId=project.id;
    state.settings.textApi={...state.settings.textApi,provider:'openai_compatible',baseUrl:url+'qa/v1',model:'qa',enabled:true,apiKey:''};
    state.settings.textApiProfiles=[]; state.settings.activeTextApiProfileId=null;
    state.settings.visionApi={...state.settings.textApi,vision:true};state.settings.visionApiProfiles=[];state.settings.activeVisionApiProfileId=null;
    state.settings.videoBackend='comfyui';state.settings.videoSource='comfyui';
    state.settings.comfyuiVideo={enabled:true,baseUrl:url,activeWorkflowId:'w',workflows:[{id:'w',name:'测试 H3',workflowJson:'{}',mapping:{images:[{nodeId:'1',inputName:'image'}],videos:[{nodeId:'2',inputName:'video'}],parameters:{},prompt:[]},createdAt:now,updatedAt:now}]};
    localStorage.setItem(key,JSON.stringify(state));
  },{key,url});
  const open=()=>page.locator('.sidebar').getByText('视频改编',{exact:true}).click();
  await page.reload({waitUntil:'networkidle',timeout:40000});await open();
  await page.getByLabel('原片角色1').fill('左侧旅人');
  await page.getByLabel('角色图1').selectOption('p');
  await button('视觉拆镜').click();
  await button('采用这组分镜').click({timeout:18000});
  assert.equal(calls[0].messages.find(m=>m.role==='user').content.filter(c=>c.type==='image_url').length,6);
  await page.getByLabel('改编要求').fill('走向站台');
  await button('AI 改编分镜').click();await button('采用这组分镜').click();
  assert.ok(JSON.stringify(calls[1]).includes('左侧旅人'));
  await page.getByLabel('镜头动作2').fill('The traveler enters the station.');
  await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).project.videoRemixes?.[0]?.shots[1]?.action.includes('station'),key);
  await page.reload({waitUntil:'networkidle'});await open();
  await page.waitForSelector('.remix article');await snap('remix');
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);await snap('mobile');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:1266,height:792});await button('整段送到视频导演台').click();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('textarea')).some(t=>t.value.includes('station')&&t.value.includes('<Video 1>')&&t.value.includes('<Picture 1>')));
  assert.equal(await page.getByLabel('本段动作视频 1',{exact:true}).inputValue(),'v');
  assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('textarea')).some(t=>t.value.includes('<Subject 1> turns.')&&t.value.includes('[Shot 2] At 00:01.000'))));
  await snap('handoff');await open();await button('单镜送导演台').last().click();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('textarea')).some(t=>t.value.includes('station')&&!t.value.includes('<Video 1>')&&t.value.includes('<Picture 1>')));
  assert.equal(await page.getByLabel('本段动作视频 1',{exact:true}).inputValue(),'');
  assert.deepEqual(errors,[]);console.log('video remix QA passed');
} catch(e) {
  await snap('failure');
  console.error(errors, (await page.locator('body').innerText()).slice(-600));
  throw e;
} finally { await browser.close(); await server.close(); }
