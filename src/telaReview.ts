import type {Project} from './types';
import type {TelaForm} from './telaPlan';
import {telaPlan} from './telaPlan';
import {purpose} from './directorReferences';
import {serializeAuthoredH3Prompt} from './h3DeliverySections';
import {isNsfwPrivateProfileAsset} from './nsfwPrivateAssets';

export function reviewRows(p:Project,f:TelaForm){
  const groups:string[]=[];
  // Honor the explicit view and subject selected in the remix editor, even for unbound uploads.
  const remix=new Map<number,{subject:string;use:string}>();
  for(const line of f.prompt.split('\n')){
    const header=line.match(/^<Subject (\d+)> is one person\. Use (.+)\. Preserve this identity throughout every window\.$/);
    if(header)for(const part of header[2].split('; ')){
      const pic=part.match(/^<Picture (\d+)> for (.+)$/);
      if(pic)remix.set(+pic[1],{subject:'remix:'+header[1],use:pic[2]});
    }
  }
  return f.images.map((id,i)=>{
    const asset=p.assets.find(a=>a.id===id);
    const b=asset?.referenceEntityBinding;
    const owner=b?.kind==='character'?b.entityId:b===undefined?asset?.characterReferenceId:undefined;
    const group=remix.get(i+1)?.subject||(owner&&p.characters?.some(c=>c.id===owner&&!c.dossier?.archivedIntoCharacterId)?owner:'');
    if(group&&!groups.includes(group))groups.push(group);
    const old=f.prompt.split('\n').find(l=>l.startsWith('Reference direction <Picture '+(i+1)+'>: '));
    const use=f.swap?.uses[i]||old?.split('>: ')[1]?.split(' | ')[0]||remix.get(i+1)?.use||purpose(asset);
    return {picture:i+1,person:f.swap?1:group?groups.indexOf(group)+1:null,use,private:!!asset&&isNsfwPrivateProfileAsset(asset)};
  });
}
type Row=ReturnType<typeof reviewRows>[number];
export function referenceLines(rows:Row[]){
  return rows.filter(r=>r.use.trim()).map(r=>{
    const others=rows.filter(x=>x.person&&x.person===r.person&&x.picture!==r.picture);
    return 'Reference direction <Picture '+r.picture+'>: '+r.use.trim()+
      (others.length?' | Same person as '+others.map(x=>'<Picture '+x.picture+'>').join(', ')+'. Preserve one identity across windows.':'');
  }).join('\n');
}
export function fillDirections(prompt:string,rows:Row[]){
  const lines=referenceLines(rows);
  if(!lines||!prompt.trim())return prompt;
  const clean=prompt.replace(/^Reference direction <Picture \d+>: .*\r?\n?/gm,'');
  const full=serializeAuthoredH3Prompt(clean,{mode:'full-reference',language:'en'});
  return full.replace(/^subject_definitions\s*[:：][ \t]*\r?\n?/m,()=>'subject_definitions:\n'+lines+'\n');
}
export function reviewInput(form:TelaForm,rows:Row[]){
  const plan=telaPlan(form);
  return JSON.stringify({seconds:form.seconds,video:!!form.clip,
    windows:plan.windows.map((w,i)=>({start:w.start,firstNew:w.firstNew,end:w.endExclusive,
      pictures:[...new Set([...plan.parts[i]?.matchAll(/<Picture (\d+)>/gi)||[]].map(m=>Number(m[1])))]})),
    pictures:rows.map(({picture,person,use})=>({picture,person,use}))},null,2);
}
export function readReview(answer:string,rows:Row[]){
  const value=JSON.parse(answer);
  if(!value||Object.keys(value).length!==1||!Array.isArray(value.pictures)||value.pictures.length!==rows.length)throw Error('返回内容超出参考用途范围');
  return rows.map((r,i)=>{
    const item=value.pictures[i];
    if(!item||Object.keys(item).length!==2||item.picture!==r.picture||typeof item.use!=='string'||!item.use.trim()||
       item.use.length>180||/[<>\r\n|]/.test(item.use))throw Error('参考编号或用途格式不符，原稿已保留');
    return {...r,use:item.use};
  });
}
export const reviewGuide='草案 · Tela 参考用途校对\nApply the Lianhua H3 reference skill. Return only JSON {"pictures":[{"picture":1,"use":"..."}]} in the original order. Each use is a concise English reference responsibility, up to 160 characters. Use only supplied evidence. Same non-null person means one identity across windows. Keep each view distinct. No labels, markup, commands or other fields. No tools.\n';
