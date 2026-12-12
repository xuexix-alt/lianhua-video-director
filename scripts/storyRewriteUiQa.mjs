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
const output = 'output/playwright/story-rewrite/';
mkdirSync(output, { recursive: true });
const snap = name => page.screenshot({path: output + name + '.png'});
const errors = [];
const calls = [];
const button = name => page.getByRole('button', {name, exact: true});
const story = async () => page.locator('.sidebar').getByRole('button', {name:'剧情解析', exact:true}).click();
page.setDefaultTimeout(7500);
page.on('pageerror', e => errors.push(e.message));
try {
  await page.route('**/*', async route => {
    const target = new URL(route.request().url());
    if (target.origin !== new URL(url).origin) return route.abort();
    if (!target.pathname.startsWith('/qa/')) return route.continue();
    const body = route.request().postDataJSON();
    const raw = body.messages.find(m => m.role === 'user').content;
    if (raw.includes('<story_expansion_data>')) {
      const expansion = JSON.parse(raw.split('<story_expansion_data>')[1].split('</story_expansion_data>')[0]);
      calls.push(expansion);
      return route.fulfill({json:{choices:[{message:{content:'林岚将信藏到袖口。'},finish_reason:'stop'}]}});
    }
    const data = JSON.parse(raw.match(/<story_development_data>\s*([\s\S]*?)\s*<\/story_development_data>/)[1]);
    calls.push(data);
    const answer = [
      {events:[{title:'驿站交信',detail:'林岚冒雨将信交给韩竹。',quote:'林岚递出铜印。'}]},
      {findings:[{category:'causality',title:'交信动机',detail:'需要交代为何要信。',eventIds:['event-1']}],
        decisions:[{action:'new_proposal',title:'补写交信的缘由',rationale:'交代她要守住的秘密。',impact:'结尾再揭示真相。',eventIds:['event-1']},
        {action:'remove',title:'去掉铜印',rationale:'减少道具。',eventIds:['event-1']}]},
      '雨落在驿站的屋檐上。林岚递出铜印，把信藏在袖口。'
    ][calls.length - 1];
    await route.fulfill({json:{choices:[{message:{content:typeof answer==='string'?answer:JSON.stringify(answer)},finish_reason:'stop'}]}});
  });
  await page.goto(url,{waitUntil:'networkidle',timeout:60000});
  await page.waitForFunction(k=>localStorage.getItem(k),key);
  await page.evaluate(({key,url})=>{
    const state=JSON.parse(localStorage.getItem(key));
    const now=Date.now();
    const project={...state.project,id:'rewrite-fixture',name:'驿站来信',sourceDocuments:[{id:'a',name:'雨夜',content:'林岚到了驿站。',createdAt:now,updatedAt:now}],activeChapterId:'a',chapterWorkspaces:{},storyDraft:undefined, scenes:[{id:'scene-a',chapterId:'a',title:'驿站',content:'林岚到了驿站。',summary:'林岚到了驿站。',characterIds:[],propIds:[],storyboardIds:[],createdAt:now,updatedAt:now}]};
    state.project=project;state.projects=[project];state.activeProjectId=project.id;
    state.settings.textApi={...state.settings.textApi,provider:'openai_compatible',baseUrl:url+'qa/v1',model:'qa',enabled:true,apiKey:''};
    state.settings.textApiProfiles=[]; state.settings.activeTextApiProfileId=null;
    localStorage.setItem(key,JSON.stringify(state));
  },{key,url});
  await page.reload({waitUntil:'networkidle',timeout:40000});
  await story();
  const editor=page.locator('.story-source-textarea');
  const draft='林岚到了驿站。林岚递出铜印。';
  await editor.fill(draft);
  await button('故事开发').click();
  await button('分析所选章节').click();
  await button('编辑事件').waitFor();
  assert.ok(JSON.stringify(calls[0]).includes(draft));
  await button('下一步 · 诊断与改编').click();
  await button('诊断并提出改编建议').click();
  await button('编辑建议').first().click();
  await page.getByLabel('理由',{exact:true}).fill('保留铜印，补写她藏信的动作。');
  await button('保存并确认').click();
  await button('拒绝建议').last().click();
  await snap('diagnosis');
  await button('去改写正文 →').click();
  await page.getByLabel('本次修改要求').fill('保留雨夜氛围');
  await button('生成改写稿').click();
  const result=page.getByLabel('改写稿正文');
  await page.waitForFunction(()=>document.querySelector('[aria-label="改写稿正文"]')?.value.includes('袖口'));
  assert.equal(calls.length,3);
  assert.equal(calls[2].original,draft);
  assert.equal(calls[2].changes.length,1);
  assert.match(calls[2].changes[0].rationale,/藏信/);
  assert.equal(calls[2].instructions,'保留雨夜氛围');
  await snap('compare');
  const revised=(await result.inputValue())+'韩竹没有回头。';
  await result.fill(revised);
  await button('采用到正文').click();
  assert.equal(await editor.inputValue(),revised);
  await snap('editor');
  await button('还原处理前文本').click();
  assert.equal(await editor.inputValue(),draft);
  await page.getByLabel('扩写带入 1 项改动').waitFor();
  await button('AI扩写').click();
  await page.waitForFunction(()=>document.querySelector('.story-source-textarea')?.value === '林岚将信藏到袖口。');
  assert.equal(calls[3].adaptation.changes.length,1);
  assert.equal(calls[3].adaptation.changes[0].rationale,'保留铜印，补写她藏信的动作。');
  await button('还原处理前文本').click();
  await page.locator('.page-switcher').getByText('场景管理').click();
  await button('编辑').first().click();
  await page.locator('.modal textarea').fill('韩竹在门边等她。');
  await button('保存并带入改写').click();
  await page.getByText('韩竹在门边等她。',{exact:true}).first().waitFor();
  assert.equal(await page.locator('.rewrite-plan details input:checked').count(),1);
  await button('返回剧情解析').click();
  await editor.fill(draft+'风停了。');
  await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)).project.storyDevelopment?.rewrites?.length===2,key);
  await page.waitForFunction(k=>JSON.stringify(JSON.parse(localStorage.getItem(k)).project).includes('风停了'),key);
  await page.reload({waitUntil:'networkidle',timeout:40000});
  await story();
  await page.locator('.rewrite-entry').click();
  assert.equal(await page.locator('.rewrite-choice input:checked').count(),0);
  assert.equal(await result.inputValue(),revised);
  assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).project.sourceDocuments[0].content,key),'林岚到了驿站。');
  await page.setViewportSize({width:390,height:844});
  await page.waitForSelector('.phone-step');
  await page.locator('.rewrite-entry').click();
  await page.waitForSelector('.rewrite-columns');
  await snap('narrow');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
  assert.equal(calls.length,4);
  assert.deepEqual(errors,[]);
  console.log('Rewrite QA passed: live draft, decision edit, rejection, preview, adopt, undo, reload, stale source.',calls.length);
} catch(e) {
  await snap('failure');
  console.error(errors, (await page.locator('body').innerText()).slice(-600));
  throw e;
} finally { await browser.close(); await server.close(); }
