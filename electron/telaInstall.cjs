const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {pipeline} = require('node:stream/promises');
const {Readable, Transform} = require('node:stream');
const {promisify} = require('node:util');
const yauzl = require('yauzl');

const version = '0.5.19';
const filename = 'tela-windows-x86_64-cu128.zip';
const url = 'https://github.com/sfumato-ai/tela/releases/download/v'+version+'/'+filename;
const digest = '2620c9c69f18b633b248833857f22a7d0c571acc4429e194a728ef8bfcaa9ae4';
const bytes = 656427967;
const legacy = 'G:\\ai\\Lianhua-Tela\\0.5.19';
function defaultHome(){
  if(process.env.LIANHUA_TELA_HOME)return path.resolve(process.env.LIANHUA_TELA_HOME);
  const root=process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
  const fixed=path.join(root,'LianhuaVideoDirector','Tela',version);
  return !fs.existsSync(fixed)&&fs.existsSync(path.join(legacy,'bin','tela.exe'))?legacy:fixed;
}
function installed(home){
  return ['bin/tela.exe','assets/qwen2-tokenizer/vocab.json','assets/qwen2-tokenizer/merges.txt','ffmpeg/ffmpeg.exe']
    .every(name=>fs.existsSync(path.join(home,name)));
}
async function unpack(zipPath,stage){
  const zip=await promisify(yauzl.open)(zipPath,{lazyEntries:true,autoClose:false});
  try{
    await new Promise((resolve,reject)=>{
      zip.once('error',reject);
      zip.once('end',resolve);
      zip.on('entry',async entry=>{
        try{
          const file=path.resolve(stage,entry.fileName);
          if(!file.startsWith(stage+path.sep)||entry.fileName.includes(':'))throw Error('压缩包路径错误');
          if(!entry.fileName.endsWith('/')){
            await fs.promises.mkdir(path.dirname(file),{recursive:true});
            const stream=await promisify(zip.openReadStream.bind(zip))(entry);
            await pipeline(stream,fs.createWriteStream(file,{flags:'wx'}));
          }
          zip.readEntry();
        }catch(err){reject(err);}
      });
      zip.readEntry();
    });
  }finally{zip.close();}
}
async function install({home,tools,download,offline,report}){
  if(installed(home))return;
  if(fs.existsSync(home)&&fs.readdirSync(home).length)throw Error('已有目录缺少组件，已保留原文件。请将不完整的目录改名后再安装。');
  const parent=path.dirname(home);
  await fs.promises.mkdir(parent,{recursive:true});
  const temp=await fs.promises.mkdtemp(path.join(parent,'.install-'));
  try {
    const archive=path.join(temp,filename);
    const stage=path.join(temp,'stage');
    const hash=createHash('sha256');
    let count=0;
    report(offline?'校验本地安装包':'连接 GitHub Releases');
    let source;
    if(offline)source=fs.createReadStream(offline);
    else {
      const response=await download(url,{credentials:'omit',signal:AbortSignal.timeout(1800000)});
      if(!response.ok||!response.body)throw Error('GitHub 下载失败 HTTP '+response.status);
      source=Readable.fromWeb(response.body);
    }
    await pipeline(source,new Transform({transform(chunk,_,done){
      count+=chunk.length;
      if(count>bytes)return done(Error('安装包大小不匹配'));
      hash.update(chunk);
      report((offline?'校验':'下载')+' '+Math.floor(count*100/bytes)+'%');
      done(null,chunk);
    }}),fs.createWriteStream(archive,{flags:'wx'}));
    if(hash.digest('hex')!==digest)throw Error('安装包 SHA-256 不匹配，未安装');
    report('正在解压并配置本机工具');
    await unpack(archive,stage);
    await fs.promises.cp(tools,path.join(stage,'ffmpeg'),{recursive:true});
    if(!installed(stage))throw Error('安装包缺少引擎、分词器或 FFmpeg');
    if(fs.existsSync(home))await fs.promises.rmdir(home);
    await fs.promises.rename(stage,home);
  } finally {await fs.promises.rm(temp,{recursive:true,force:true});}
}
function createInstaller(options){
  let progress='',running;
  return {
    status:()=>({home:options.home,progress,url,installed:installed(options.home)}),
    ensure(offline){
      if(!running)running=install({...options,offline,report:text=>{progress=text;}})
        .finally(()=>{running=undefined;progress='';});
      return running;
    }
  };
}
module.exports={defaultHome,installed,createInstaller,url,version};
