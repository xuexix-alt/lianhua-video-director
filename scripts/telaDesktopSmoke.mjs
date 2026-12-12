// Explicit GPU smoke only: uses a fresh desktop profile and local Tela, no external models.
import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
if(process.env.LIANHUA_TELA_SMOKE!=='1')throw Error('Set LIANHUA_TELA_SMOKE=1 to run real local inference.');
const dataRoot=await fs.mkdtemp(path.resolve('runtime-temp','tela-test-'));
const env={...process.env,LIANHUA_DATA_DIR:dataRoot,LIANHUA_QA_MODE:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_START_URL;
const app=await electron.launch({args:['.'],env});
try {
  const page=await app.firstWindow();
  page.setDefaultTimeout(20000);
  await page.locator('.sidebar').getByText('Tela 本地生成',{exact:true}).click();
  await page.getByText(/sfumato tela/i).waitFor();
  await page.getByRole('button',{name:'H3 生图'}).click();
  await page.getByLabel('输出尺寸').selectOption('512x512');
  await page.getByLabel('Tela 提示词').fill('A tiny handmade red paper boat floating on a calm blue pond, golden light, serene reflection, macro photograph, soft bokeh.');
  await page.getByLabel(/随机种子/).fill('42');
  await page.getByRole('button',{name:/生成图片.*加入队列/}).click();
  const job=page.locator('.tela-page article').first();
  await job.waitFor();
  await job.locator('strong').filter({hasText:/完成|失败/}).waitFor({timeout:300000});
  if((await job.innerText()).includes('失败'))throw Error(await job.locator('pre').textContent());
  await job.locator('img').evaluate(el=>el.decode());
  await job.getByText('加入资产库').click();
  await job.getByText('已加入',{exact:true}).waitFor();
  await page.getByRole('button',{name:'多参考视频',exact:true}).click();
  const options=page.locator('.tela-page select option').filter({hasText:/Tela 图片/});
  assert.ok(await options.count());
  await page.screenshot({path:path.join(dataRoot,'result.png')});
  console.log('PASS',dataRoot);
} finally {await app.close();}
