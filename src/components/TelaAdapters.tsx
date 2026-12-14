import type {TelaBridge,TelaForm} from '../telaPlan';
import {modelWarning} from './TelaModelCenter';

type Info=Awaited<ReturnType<TelaBridge['info']>>;
const leaf=(s:string)=>s.split(/[\\/]/).pop()||s;
export function TelaAdapters({info,form,patch}:{info:Info;form:TelaForm;patch:(p:Partial<TelaForm>)=>void}){
  const {loras=[],refmods=[]}=form;
  const choices=(dir:'loras'|'refmods')=>{
    const selected=form[dir]||[];
    const list=(info[dir]||[]).filter(n=>dir==='refmods'||!/turbo|pika_h3|fl2v/i.test(n))
      .sort((a,b)=>a.length-b.length);
    const seen=new Set(selected.map(m=>leaf(m.name).toLowerCase()));
    return list.filter(n=>{
      const id=leaf(n).toLowerCase();
      if(seen.has(id))return false;
      seen.add(id);return true;
    }).map(n=>{
      const warning=modelWarning(info.inventory,dir,n);
      return <option key={n} disabled={!!warning} value={n}>{leaf(n)}{warning?' · '+warning:''}</option>;
    });
  };
  const options=choices('loras'),refs=choices('refmods');
  return <details open={!!(loras.length+refmods.length)}>
    <summary>人物与风格 LoRA · {loras.length}　RefMod · {refmods.length}</summary>
    <small>加速模型在采样方案里选择。人物 LoRA 可与 Pika 叠加，首次建议固定种子做短片对照。</small>
    <label>附加 LoRA<select value="" disabled={!options.length||loras.length>=8} onChange={e=>patch({loras:[...loras,{name:e.target.value,method:'branch',strength:1}]})}>
      <option value="">{options.length?'选择本机模型':'没有更多可选模型'}</option>{options}</select></label>
    {loras.map((m,i)=>{
      const change=(v:Partial<typeof m>)=>patch({loras:loras.map(x=>x===m?{...x,...v}:x)});
      return <div key={m.name}><small>{leaf(m.name)}</small><div className="tl-fields">
        <label>权重<input type="number" min="0" max="2" step="0.05" value={m.strength} onChange={e=>change({strength:+e.target.value})}/></label>
        <label>加载方式<select value={m.method} onChange={e=>change({method:e.target.value as typeof m.method})}>
          <option value="branch">分支 · Branch</option><option value="fold">合并 · Fold</option><option value="ref">参考 · Ref</option></select></label>
        <button className="btn small" onClick={()=>patch({loras:loras.filter((_,j)=>j!==i)})}>移除 LoRA</button>
      </div></div>;
    })}
    <label>预编码参考 · RefMod<select value="" disabled={!refs.length||refmods.length>=8} onChange={e=>patch({refmods:[...refmods,{name:e.target.value,strength:1,copies:1}]})}>
      <option value="">{refs.length?'从 refmods 目录选择':'没有更多可选参考'}</option>{refs}</select></label>
    {refmods.map((m,i)=>{
      const change=(v:Partial<typeof m>)=>patch({refmods:refmods.map(x=>x===m?{...x,...v}:x)});
      return <div key={m.name}><small>{leaf(m.name)}</small><div className="tl-fields">
        <label>参考强度<input type="number" min="0" max="1" step="0.05" value={m.strength} onChange={e=>change({strength:+e.target.value})}/></label>
        <label>份数<input type="number" min="1" max="10" value={m.copies} onChange={e=>change({copies:+e.target.value})}/></label>
        <button className="btn small" onClick={()=>patch({refmods:refmods.filter((_,j)=>j!==i)})}>移除 RefMod</button>
      </div></div>;
    })}
    <small>同一张图避免重复挂载。更换主模型、新导入任务或切换模式会清空附加模型。</small>
  </details>;
}
