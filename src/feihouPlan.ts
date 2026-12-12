import type {Cut} from './directorRuntime';

function seconds(value:string){
  if(!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(value))throw Error('不能识别时间 '+value);
  const fields=value.split(':').map(Number);
  if(fields.slice(1).some(n=>n>=60))throw Error('时间超出范围 '+value);
  return fields.reduce((total,n)=>60*total+n,0);
}
export type ImportedBlock={
  start:number;end:number;split:number[];pictures:number[];continued:boolean;
  fields:Record<string,string>;other:string[];body:string;
};
export type FeihouPlan={name:string;raw:string;header:string;blocks:ImportedBlock[];notes:string[];slots:number[];video:boolean};
export function parseFeihou(raw:string,name:string):FeihouPlan{
  const text=raw.replace(/^\uFEFF/,'').replace(/\r/g,'');
  const marks=[...text.matchAll(/^=+\s*FEIHOU_SHOT[ \t]+(\d+)[ \t]*=+[ \t]*$/gmi)];
  if(!marks.length)throw Error('没有找到 ===== FEIHOU_SHOT 01 =====');
  const header=text.slice(0,marks[0].index).trim();
  const notes:string[]=[],slots=new Set<number>();
  let previous=0,video=false;
  const blocks=marks.map((m,i)=>{
    const n=i+1;
    if(+m[1]!==n)throw Error('分镜编号不连续，预期第 '+n+' 块');
    const lines=text.slice(m.index!+m[0].length,marks[i+1]?.index).trim().split('\n');
    const meta=new Map<string,string>(),other:string[]=[],body:string[]=[];
    for(const line of lines){
      const tag=line.trim().match(/^@(\S+)(?:\s+(.*))?$/);
      if(!tag){if(!line.trim().startsWith('```'))body.push(line);continue;}
      const key=tag[1].toLowerCase();
      if(!['range','continue','split','pictures'].includes(key)){other.push(line);continue;}
      if(meta.has(key))throw Error('块 '+n+' 重复 @'+key);
      meta.set(key,tag[2]||'');
    }
    const pair=meta.get('range')?.split(/\s*[-–—]\s*/);
    if(pair?.length!==2)throw Error('块 '+n+' 缺少有效 @range');
    const [start,end]=pair.map(seconds);
    if(!(end>start)||start<previous-0.00001)throw Error('块 '+n+' 时间倒置或与前段重叠');
    if(start>previous+0.00001)notes.push('块 '+n+' 前的原片空档不计入成片');
    previous=end;
    const split=(meta.get('split')||'').split(',').map(x=>x.trim()).filter(Boolean).map(seconds);
    if(split.some((t,k)=>t<=(k?split[k-1]:start)||t>=end))throw Error('块 '+n+' 拆点必须在原片区间内递增');
    const source=body.join('\n').trim();
    if(!source)throw Error('块 '+n+' 无画面正文。原片直出块需在剪辑台处理。');
    const tags=[...source.matchAll(/^(subject_definitions|summary|retention_analysis|detailed_description|integrated_multimodal_description|overall_soundscape|non_diegetic_music)[ \t]*[:：]/gm)];
    const fields:Record<string,string>={};
    tags.forEach((t,j)=>{fields[t[1]]=source.slice(t.index!+t[0].length,tags[j+1]?.index).trim();});
    const description=fields.detailed_description||fields.integrated_multimodal_description||(tags.length?'':source);
    if(!description)throw Error('块 '+n+' 缺少画面描述');
    const pictures=(meta.get('pictures')||'').split(',').filter(x=>x.trim()).map(Number);
    for(const match of source.matchAll(/<Picture\s+(\d+)>/gi)){
      if(!pictures.includes(+match[1])){pictures.push(+match[1]);notes.push('块 '+n+' 已补列正文引用图 '+match[1]);}
    }
    for(const p of pictures){
      if(!Number.isInteger(p)||p<1||p>9)throw Error('图卡编号应为 1–9');
      slots.add(p);
    }
    if(/<Video\s+1>/i.test(source))video=true;
    if(/<Video\s+(?!1>)\d+>|<Audio\s+\d+>/i.test(source))throw Error('当前 Tela 接口只接收一条参考视频，暂不支持独立音频卡。');
    return {start,end,split,pictures:[...new Set(pictures)],continued:meta.has('continue'),fields,other,body:description};
  });
  return {name,header,raw,blocks,notes,slots:[...slots].sort((a,b)=>a-b),video};
}

export function resolveFeihou(plan:FeihouPlan,bindings:Record<number,string>,existing:string[],offset:number){
  const images=[...existing];
  for(const slot of plan.slots){
    const asset=bindings[slot];
    if(!asset)throw Error('请为图卡 '+slot+' 选择资产');
    if(!images.includes(asset))images.push(asset);
  }
  const map=(s:string)=>s.replace(/<Picture\s+(\d+)>/gi,(_,id)=>'<Picture '+(images.indexOf(bindings[+id])+1)+'>');
  const cuts:Cut[]=[];
  plan.blocks.forEach((b,i)=>{
    const points=[b.start,...b.split,b.end];
    const body=map(b.body).replace(/\[Shot\s+\d+\]\s*/gi,' ').trim();
    const refs=b.pictures.map(p=>images.indexOf(bindings[p])+1);
    const state=map(b.fields.summary||'').replace(/<d>[\s\S]*?<\/d>/gi,'').trim();
    for(let k=0;k<points.length-1;k++){
      const from=points[k],to=points[k+1];
      cuts.push({
        label:plan.name+' · '+(i+1)+' · '+from+'–'+to+'s',
        source:'feihou:'+plan.name+':'+i+':'+k,
        seconds:to-from,reset:!k&&!b.continued&&!!(offset+i),
        text:k?'Continue the ongoing motion and preserve the same subjects and direction. '+state:body,
        carry:state, pictures:refs,origin:{start:from,end:to,block:i+1},
        fields:Object.fromEntries(Object.entries(b.fields).filter(([key])=>!key.endsWith('description')).map(([key,value])=>[key,map(value)])),
      });
    }
  });
  return {cuts,images};
}
