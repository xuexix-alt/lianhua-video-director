import type {Project} from '../types';
import type {TelaForm,TelaBridge} from '../telaPlan';
import {reviewRows} from '../telaReview';
type Props={form:TelaForm;info:Awaited<ReturnType<TelaBridge['info']>>;project:Project;patch:(p:Partial<TelaForm>)=>void};
export function TelaSwap({form,info,project,patch}:Props){
  const rows=reviewRows(project,{...form,swap:undefined});
  const people=new Set(rows.map(r=>r.person).filter(Boolean));
  const s=form.swap;
  const lora=info.loras?.find(n=>/^h3_character_swap/i.test(n))||info.loras?.find(n=>/character_swap/i.test(n));
  const uses=rows.map((r,i)=>r.use.trim().replace(/[<>|\r\n]/g,' ').slice(0,160)||(i?'同一人的其他角度，保持五官和发型':'目标人物的五官、发型与服装'));
  const update=(v:Partial<NonNullable<TelaForm['swap']>>)=>s&&patch({swap:{...s,...v}});
  const eligible=form.images.length>0&&!!form.clip&&people.size<=1;
  const supportsFix=/ref2va/i.test(form.checkpoint)&&!/w4a8/i.test(form.checkpoint);
  return <details open={!!s} className="tl-review">
    <summary>单人替换 · {s?'已开启 · 每窗锁定同一人':'身份、原脸与修复'}</summary>
    <small>仅用于单人镜头。把同一人的不同视角作为参考图，移除其他人物、场景和物品图。所有图都将作为同一人的身份参考。</small>
    <label><input type="checkbox" checked={!!s} disabled={!s&&!eligible} onChange={e=>patch({swap:e.target.checked?{uses,blur:0,fix:false,skipMulti:false,denoise:0.65}:undefined})}/>确认全部参考图属于同一人</label>
    {!eligible&&<small>{people.size>1?'存在多个主体，请先核对角色关联。':'请先添加人物图和动作参考片。'}</small>}
    {s&&<>
      {s.uses.map((value,i)=><label key={i}>Picture {i+1} · 参考用途<input value={value} maxLength={160} onChange={e=>update({uses:s.uses.map((v,j)=>j===i?e.target.value:v)})}/></label>)}
      <div className="tl-tabs">
        <button className="btn small" onClick={()=>update({uses})}>重置为原稿用途</button>
        <button className="btn small" disabled={form.blend==='pin'} onClick={()=>patch({blend:'pin'})}>多窗用 Pin 接续</button>
        {lora&&<button className="btn small" disabled={!!form.loras?.some(m=>/character_swap/i.test(m.name))} onClick={()=>patch({loras:[...(form.loras||[]),{name:lora,method:'branch',strength:0.6}]})}>添加换人 LoRA · 0.6</button>}
      </div>
      <small>接续和 LoRA 独立保存，关闭身份锁后仍生效。权重可在模型区调整。</small>
      <label>原片脸部弱化<select value={s.blur} onChange={e=>update({blur:+e.target.value})}>
        {['关闭','轻','中','强'].map((name,i)=><option key={i} value={i}>{name}</option>)}</select></label>
      <label><input type="checkbox" disabled={!supportsFix} checked={s.fix} onChange={e=>update({fix:e.target.checked})}/>生成后自动修复面部 · 额外一次渲染</label>
      {!supportsFix&&<small>二次修复需要 Ref2VA INT8 或 BF16。</small>}
      {s.fix&&<label>修复强度 · {s.denoise}<input type="range" min="0.1" max="1" step="0.05" value={s.denoise} onChange={e=>update({denoise:+e.target.value})}/></label>}
      {!!(s.blur||s.fix)&&<>
        <label><input type="checkbox" checked={s.skipMulti} onChange={e=>update({skipMulti:e.target.checked})}/>多人帧跳过脸部处理，继续任务</label>
        <small>本机按帧检测，不追踪身份。漏检帧不做脸部处理。默认多人时停止当前阶段，修复失败保留首版。弱化仅处理临时参考片。</small>
      </>}
    </>}
  </details>;
}
