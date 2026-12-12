// Checks real catalog metadata in an isolated profile. No model downloads.
import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
if(process.env.LIANHUA_MODEL_CHECK!=='1')throw Error('Set LIANHUA_MODEL_CHECK=1 to query ModelScope.');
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
  await page.getByText('模型管理中心',{exact:true}).click();
  const center=page.locator('.tl-center');
  console.log('Local',await center.locator('.tl-model').count());
  await center.getByText('检查更新',{exact:true}).click();
  await center.locator('[role=status]').filter({hasText:/发现|失败/}).waitFor({timeout:40000});
  console.log(await center.locator('[role=status],[role=alert]').allTextContents());
  await page.screenshot({path:path.join(dataRoot,'center.png')});
  console.log(dataRoot);
  assert.ok(await center.locator('.tl-model').filter({hasText:'可下载'}).count());
  assert.ok(await center.getByText(/核验 SHA/).count());
  const audio=center.locator('.tl-model').filter({hasText:'声音解码器'});
  await audio.getByText('核验 SHA-256').click();
  await audio.getByText(/已与发布版一致|与发布版不同/).waitFor();
  console.log(await audio.innerText());
  await center.getByText('返回生成').click();
  await page.getByLabel(/主模型/).first().waitFor();
  console.log('Selected',await page.getByLabel(/主模型/).first().inputValue());
} finally {await app.close();}
