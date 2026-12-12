export type Entry = {id:string; name:string; text:string; enabled:boolean};
type Row = Record<string,unknown>;
const object = (value:unknown):Row => value && typeof value==='object' ? value as Row : {};
const identifier = (r:Row) => String(r.identifier ?? r.id ?? '').trim();
const label = (v:unknown) => typeof v==='string' ? v.trim() : '';

// Keep the original rewriter's order and enabled flags. Selection is always explicit.
export function parsePreset(data:unknown):Entry[] {
  const root=object(data);
  const rows=[data,root.prompts,root.entries,root.messages].find(Array.isArray);
  if(!rows)throw Error('需要 prompts、entries、messages 或文本列表');
  const entries=rows.flatMap((value,index)=>{
    const r=typeof value==='string'?{content:value} as Row:object(value);
    const text=label(r.content)||label(r.text);
    const key=identifier(r);
    return text?[{id:String(index),key,name:label(r.name)||label(r.title)||key||'条目 '+(index+1),text,enabled:r.enabled!==false}]:[];
  });
  if(!entries.length)throw Error('没有可用词条');
  const keys=new Set(entries.map(e=>e.key).filter(Boolean));
  let order=new Map<string,{rank:number;enabled:unknown}>();
  for(const profile of Array.isArray(root.prompt_order)?root.prompt_order:[]){
    if(!Array.isArray(profile?.order))continue;
    const next:typeof order=new Map();
    for(const value of profile.order){
      const r=object(value),key=identifier(r);
      if(keys.has(key)&&!next.has(key))next.set(key,{rank:next.size,enabled:r.enabled});
    }
    if(next.size&&String(profile.character_id)==='100001'){order=next;break;}
    if(next.size>order.size)order=next;
  }
  if(!order.size)return entries;
  const rank=(key:string)=>order.get(key)?.rank??order.size;
  return entries.sort((a,b)=>rank(a.key)-rank(b.key)).map(e=>{
    const row=order.get(e.key);
    return {...e,enabled:!!row&&(row.enabled==null?e.enabled:row.enabled===true)};
  });
}
