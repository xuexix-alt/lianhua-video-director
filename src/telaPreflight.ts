import {telaWindows,type RenderPlan} from './telaPlan';

// Read the frozen execution plan only. Warnings never rewrite approved prompts.
export function reviewTelaContinuity(p:RenderPlan):string[]{
  if(p.expected.image||p.retake)return [];
  const notes:string[]=[];
  const arg=(key:string, fallback:number)=>{
    const i=p.args.indexOf(key);
    return i<0?fallback:Number(p.args[i+1]);
  };
  const parts=p.prompt.split('||');
  const {windows}=telaWindows(p.expected.frames/24,arg('--window-frames',0),arg('--window-overlap',39));
  const ranges=p.ranges||[];
  if(ranges.length&&ranges[ranges.length-1].end!==p.expected.frames)
    notes.push('分镜总时长与本次输出不一致，请检查是否沿用了上次时长。');
  const hashes=new Map<string,number>();
  p.refs.forEach(({sha256},i)=>{
    if(!sha256)return;
    const prev=hashes.get(sha256);
    if(prev!==undefined)notes.push('素材 '+(prev+1)+' 和 '+(i+1)+' 是同一份文件，请确认是否需要重复使用。');
    else hashes.set(sha256,i);
  });
  if(parts.length!==p.windows||windows.length!==p.windows)
    notes.push('提示词、分窗参数与执行窗数不一致，请核对手动分窗。');
  let prior=new Set<string>();
  parts.forEach((part,i)=>{
    const w=windows.length===parts.length?windows[i]:undefined;
    const label='第 '+(i+1)+' 窗'+(w?'（'+(w.firstNew/24).toFixed(2)+' 秒）':'')+' · ';
    if(i&&w&&i===parts.length-1&&w.endExclusive-w.firstNew<24)
      notes.push(label+'尾窗新增画面不足 1 秒，建议检查收尾动作。');
    if(!part.trim())notes.push(label+'提示词为空。');
    p.swap?.uses.forEach((use,n)=>{
      if(!use.trim()||!part.includes('<Picture '+(n+1)+'>'))
        notes.push(label+'请补齐 Picture '+(n+1)+' 的引用和用途。');
    });
    const lines=new Set(Array.from(part.matchAll(/<d>([\s\S]*?)<\/d>/gi),m=>m[1].trim()).filter(Boolean));
    if([...lines].some(line=>prior.has(line)))notes.push(label+'与上一窗有相同对白，请确认是否需要重复。');
    prior=lines;
  });
  return notes;
}
