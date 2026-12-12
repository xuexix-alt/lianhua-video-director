const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Readable}=require('node:stream');
const {createInstaller,url}=require('../electron/telaInstall.cjs');
const {catalog}=require('../electron/tela.cjs');
function fixture(t){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'lianhua-tela-test-'));
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  return {home:path.join(folder,'0.5.19'),tools:path.resolve('build/media-tools/win32-x64')};
}
test('corrupt archive never reaches engine directory',async t=>{
  const p=fixture(t);
  const loader=createInstaller({...p,download:async()=>new Response('missing')});
  await assert.rejects(loader.ensure(),/SHA-256/);
  assert.ok(!fs.existsSync(p.home));
  fs.mkdirSync(p.home);
  fs.writeFileSync(path.join(p.home,'keep'),'keep');
  await assert.rejects(loader.ensure(),/保留/);
  assert.equal(fs.readFileSync(path.join(p.home,'keep'),'utf8'),'keep');
});
test('fresh setup, concurrent requests, offline launch and external models', {skip:!process.env.TELA_TEST_ZIP},async t=>{
  const p=fixture(t);
  let downloads=0;
  const loader=createInstaller({...p,download:async address=>{
    assert.equal(address,url);
    downloads++;
    return {ok:true,body:Readable.toWeb(fs.createReadStream(process.env.TELA_TEST_ZIP))};
  }});
  await Promise.all([loader.ensure(),loader.ensure()]);
  assert.ok(loader.status().installed);
  await loader.ensure();
  assert.equal(downloads,1);
  assert.match(catalog(p.home).version,/0\.5\.19/);
  const folder=path.join(path.dirname(p.home),'model-library');
  fs.mkdirSync(path.join(folder,'diffusion_models'),{recursive:true});
  fs.writeFileSync(path.join(folder,'diffusion_models','test.safetensors'),'');
  fs.writeFileSync(path.join(p.home,'model-directory.txt'),folder);
  assert.deepEqual(catalog(p.home).models,['test.safetensors']);
});
