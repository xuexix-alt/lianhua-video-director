import {preview} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const server=await preview({preview:{host:'127.0.0.1',port:0,open:false}});
const url=server.resolvedUrls.local[0];
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1330,height:850}});
 page.setDefaultTimeout(7000);
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack?.slice(0,450));});
 await page.route('**/*',r=>r.request().url().startsWith(url)?r.continue():r.abort());
 await page.goto(url,{waitUntil:'networkidle'});
 const btn=name=>page.getByRole('button',{name,exact:true});
 await btn('提示词预设').click();
 const modal=page.locator('dialog.pp-window');
 await modal.getByText('复制',{exact:true}).click();
 await modal.getByLabel('名称',{exact:true}).first().fill('导演测试');
 await modal.getByText('设为默认',{exact:true}).click();
 await modal.getByText('发送前预览并确认',{exact:true}).click();
 await modal.getByText('试组装',{exact:true}).click();
 await modal.getByPlaceholder('输入测试素材，不会发送').fill('纸船随水流靠岸。');
 await modal.getByText('纸船随水流靠岸。',{exact:true}).last().waitFor();
 if(process.argv[2])await page.screenshot({path:process.argv[2]});
 await btn('保存设置').click();
 await btn('关闭预设').click();
 await page.reload();await btn('提示词预设').click();
 assert.equal(await modal.getByLabel('名称',{exact:true}).first().inputValue(),'导演测试');
 assert.ok(await modal.getByLabel('发送前预览并确认').isChecked());
 if(process.argv[3]){
   await modal.locator('input[type=file]').setInputFiles(process.argv[3]);
   await modal.getByText('显示原预设 35 项').waitFor();
   await modal.getByText('变量与风格',{exact:true}).click();
   await modal.getByLabel('主要角色',{exact:true}).fill('船夫拿着蓝色的伞');
   await modal.getByText('试组装',{exact:true}).click();
   await modal.getByText('船夫拿着蓝色的伞',{exact:true}).last().waitFor();
   await btn('保存设置').click();
   await modal.getByText(/已保存 ·/).waitFor();
   console.log('Original import, character slot, preview and save passed.');
 }
 assert.deepEqual(errors,[]);
 console.log('Production preview, clone, default, opt-in and reload passed.');
}finally{await browser.close();server.httpServer.close();}
