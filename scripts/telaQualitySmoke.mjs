// Isolated desktop preflight. Uses installed local weights, never submits.
import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {defaultHome} from '../electron/telaInstall.cjs';
const data=await fs.mkdtemp(path.resolve('runtime-temp','tl-quality-'));
const home=path.join(data,'engine');
await fs.mkdir(home);
for(const name of ['assets','bin','ffmpeg'])await fs.symlink(path.join(defaultHome(),name),path.join(home,name),'junction');
await fs.writeFile(path.join(home,'model-directory.txt'),(await import('../electron/tela.cjs')).modelDirectory(defaultHome()));
const env={...process.env,LIANHUA_TELA_HOME:home,LIANHUA_DATA_DIR:data,LIANHUA_QA_MODE:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_START_URL;
const app=await electron.launch({args:['.'],env});
try{
 const page=await app.firstWindow();
 page.setDefaultTimeout(10000);
 await page.locator('.sidebar').getByText('Tela 本地生成',{exact:true}).click();
 await page.getByText(/sfumato tela/i).waitFor();
 const root=page.locator('.tela-page');
 await root.getByLabel('采样方案').selectOption('std25');
 await root.getByLabel('Tela 提示词').fill('A handmade paper boat on a lake');
 await root.getByLabel('目标秒数').fill('1');
 await root.locator('summary').filter({hasText:'人物与风格'}).click();
 await root.getByLabel('附加 LoRA').selectOption({index:1});
 await root.getByLabel('预编码参考').selectOption({index:1});
 await root.getByRole('button',{name:/生成视频.*预检/}).click();
 const dialog=page.getByRole('dialog',{name:'执行确认'});
 await dialog.waitFor();
 const text=await dialog.textContent();
 assert.match(text,/25 步/);
 assert.match(text,/--refmod/);
 assert.match(text,/:1:branch/);
 await dialog.getByText('返回',{exact:true}).click();
 await root.getByRole('button',{name:'文生 / 首尾帧'}).click();
 assert.equal(await root.getByLabel('采样方案').inputValue(),'normal');
 console.log('PASS isolated desktop preflight and mode reset');
}finally{await app.close();}
