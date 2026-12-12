import {useState} from 'react';
import type {SkillDocument,SkillInfo} from '../telaPlan';

export default function SkillReader({add}:{add:(s:string)=>void}){
  const api=window.lianhuaDesktop?.tela?.skills;
  const [list,show]=useState<SkillInfo[]>([]);
  const [doc,open]=useState<SkillDocument>();
  const [snippet,edit]=useState('');
  const [status,note]=useState('');
  const [loading,busy]=useState(false);
  if(!api)return null;
  async function read(id:string,index:number){
    busy(true);note('');open(undefined);edit('');
    try{
      const file=await api!({id,index});
      open(file);
    }catch{note('未找到本机技能文件，请核对安装目录。内置规则仍可使用。');}
    finally{busy(false);}
  }
  return <details className="ld-presets" onToggle={e=>{
    if(e.currentTarget.open&&!list.length)void api({action:'list'}).then(show).catch(()=>note('读取失败，请检查桌面端版本。'));
  }}>
    <summary>本机技能资料 · 选段引用</summary>
    {list.map(s=><details key={s.id}><summary>{s.name}</summary>
      <div className="ld-row">{s.docs.map((name,i)=><button className="btn small" disabled={loading} key={name} onClick={()=>void read(s.id,i)}>{name}</button>)}</div>
    </details>)}
    {doc&&<>
      <small>{doc.source} · SHA256 {doc.version}</small>
      <textarea aria-label="技能原文" readOnly value={doc.text} onSelect={e=>{
        const el=e.currentTarget;edit(el.value.slice(el.selectionStart,el.selectionEnd));
      }}/>
      <button className="btn small" disabled={!snippet.trim()} onClick={()=>{add(snippet);note('已加入 AI 改写参考，尚未发送。');}}>加入选中的 {snippet.length} 字</button>
    </>}
    <small>{status||'选中原文片段后加入改写参考。仅点击 AI 改写时才会发送。'}</small>
  </details>;
}
