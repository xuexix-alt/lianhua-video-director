// Local-only desktop smoke. No user media or cloud requests.
import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const data=await fs.mkdtemp(path.resolve('runtime-temp','upload-qa-'));
const server=createServer((req,res)=>{
  if(req.method==='HEAD'){
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':86999798}); res.end();return;
  }
  let bytes=0;
  req.on('data',chunk=>bytes+=chunk.length);
  req.on('end',()=>res.end(JSON.stringify({name:'clip.mp4',bytes})));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const env={...process.env,LIANHUA_QA_MODE:'1',LIANHUA_DATA_DIR:data,LIANHUA_ALLOW_PRIVATE_NETWORK:'1'};
delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_START_URL;
let app;
try {
  const tools='build/media-tools/win32-x64/';
  const source=path.join(data,'assets','video','sample.mp4');
  await fs.mkdir(path.dirname(source),{recursive:true});
  execFileSync(tools+'ffmpeg.exe',['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=24:d=4','-c:v','libx264',source]);
  app=await electron.launch({args:['.','--disable-gpu'],env});
  const page=await app.firstWindow();
  await page.locator('.sidebar').waitFor();
  const result=await page.evaluate(async base=>{
    const api=window.lianhuaDesktop;
    const request={requestId:'clip1',assetId:'sample',relativePath:'video/sample.mp4'};
    const full=await api.prepareVideoUpload(request);
    const cut=await api.prepareVideoUpload({...request,start:1,seconds:2});
    const send=await api.videoRequest({requestId:'send1',url:base+'/upload/image',method:'POST',
      multipart:{fields:{type:'input'},files:[{fieldName:'image',fileName:'clip.mp4',dataUrl:cut.dataUrl}]}});
    const head=await api.videoRequest({requestId:'view1',method:'HEAD',url:base+'/view?filename=clip.mp4&type=input'});
    return {full,bytes:cut.sizeBytes,duration:cut.durationSec,uploaded:JSON.parse(send.body).bytes,status:head.status,body:head.body};
  },base);
  assert.equal(result.full,null);
  assert.equal(result.duration,2);
  assert.ok(result.uploaded>result.bytes && result.bytes>0);
  assert.equal(result.status,200);
  assert.equal(result.body,'');
  console.log(result);
}finally{
  await app?.close();server.close();
  await fs.rm(data,{recursive:true,force:true,maxRetries:3});
}