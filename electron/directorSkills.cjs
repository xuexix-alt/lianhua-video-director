const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const skills=[
  {id:'feihou',name:'FeiHou 动作迁移',dir:'feihou-h3-motion-ultra',docs:[
    ['使用说明','SKILL.md'],['动作迁移','modes/transfer/GUIDE.md'],['长视频分镜协议','modes/long/references/shot-prompts-md.md'],
    ['长视频换人','modes/long/GUIDE.md'],['短视频换人','modes/short/GUIDE.md'],['上下文窗口','modes/context/GUIDE.md'],
  ]},
  {id:'h3',name:'MiniMax H3',dir:'feihou-auto-drama/references/minimax-h3-official-skills/h3-prompt-writing',docs:[
    ['使用说明','SKILL.md'],['基础模式','references/base-en.txt'],['多参考模式','references/ref-en.txt'],
  ]},
];
// Only opaque registry IDs cross IPC. Neither Markdown nor renderer input supplies a path.
async function readDirectorSkill(request,root=path.join(os.homedir(),'.codex','skills')){
  const skill=skills.find(s=>s.id===request?.id);
  const entry=skill?.docs.find((_,i)=>i===request?.index);
  if(!entry)throw Error('未登记的技能资料');
  const base=await fs.realpath(root);
  const file=path.join(base,skill.dir,entry[1]);
  if(await fs.realpath(file)!==file)throw Error('技能路径已变更');
  const text=await fs.readFile(file,'utf8');
  return {text,source:skill.dir+'/'+entry[1],version:createHash('sha256').update(text).digest('hex').slice(0,12)};
}
async function directorSkills(request){
  if(request?.action==='list')return skills.map(s=>({id:s.id,name:s.name,docs:s.docs.map(d=>d[0])}));
  return readDirectorSkill(request);
}
module.exports={directorSkills,readDirectorSkill};
