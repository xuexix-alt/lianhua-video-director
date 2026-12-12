export type TelaMode = 'image' | 'ref' | 'frame';
export type TelaSpeed = 'normal' | 'pika' | 'turbo';
export interface TelaForm {
  mode:TelaMode; prompt:string; size:string; seconds:number; window:number; blend:'auto'|'pin';
  speed:TelaSpeed; budget:string; seed:number; images:string[]; clip:string; audio:'none'|'generate';
  checkpoint:string; encoder:string; strength:number; spark:boolean;
}
export type TelaJob = {id:string; project:string; state:string; log:string; started:number; file?:import('./storage').ManagedMediaResult; form:TelaForm};
export type ModelRow={key:string;local:boolean;managed:boolean;size:number;backup:boolean;spec?:string;warning?:string;total?:number;free?:number;match?:'pending'|'different'|'same'|'missing'};
export type Inventory={base:string;rows:ModelRow[];checked:string;notice:string};
export interface TelaBridge {
  manage:{
    (request:{action:'progress'}):Promise<string>;
    (request:{action:'stop'}):Promise<void>;
    (request:{action:'list'|'check'|'verify'|'install'|'restore';key?:string;base?:string}):Promise<Inventory>;
  };
  status:()=>Promise<{home:string;progress:string;url:string;installed:boolean}>;
  offline:()=>Promise<Awaited<ReturnType<TelaBridge['info']>>|undefined>;
  models:()=>Promise<Awaited<ReturnType<TelaBridge['info']>>|undefined>;
  info:()=>Promise<{home:string;modelRoot:string; inventory:Inventory; version:string; models:string[]; encoders:string[]; pika:string; turbo:string}>;
  submit:(value:{project:string; form:TelaForm; prompt:string; frames:number; media:{relativePath?:string;dataUrl?:string}[]})=>Promise<string>;
  jobs:(project:string)=>Promise<TelaJob[]>;
  cancel:(id:string)=>Promise<void>;
}
export const telaDefaults = ():TelaForm=>({mode:'ref',prompt:'',size:'768x432',seconds:6,window:141,blend:'auto',speed:'normal',budget:'8gb',seed:-1,images:[],clip:'',audio:'none',checkpoint:'',encoder:'',strength:1,spark:true});

export function telaWindows(seconds:number,width:number) {
  const target=Math.max(0.1,Math.min(3600,Number(seconds)||1));
  const frames=Math.max(22,Math.ceil((target*24-5)/17)*17+5);
  const step=width>39?Math.max(17,Math.round((width-39)/17)*17):0;
  const starts=[0];
  if(step>0 && width<frames){
    while(starts[starts.length-1]+width<frames)
      starts.push(Math.min(starts[starts.length-1]+step,frames-width));
  }
  let last=0;
  const windows=starts.map(start=>{
    const end=Math.min(frames,start+(width||frames));
    const row={start,overlap:last-start,from:last/24,to:Math.min(target,end/24)};
    last=end;
    return row;
  });
  return {frames,windows};
}
function secondsLabel(seconds:number) {
  const ms=Math.round(seconds*1000);
  return String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0');
}
// A shot belongs to the new part of one window. The tail may overlap more than 39 frames.
export function telaPlan(form:TelaForm) {
  const {frames,windows}=telaWindows(form.seconds,form.mode==='image'?0:form.window);
  const prompt=form.prompt.trim();
  if(windows.length===1 || prompt.includes('||')) return {frames,windows,parts:prompt.split('||').map(x=>x.trim())};
  const split=prompt.match(/^([\s\S]*?^(?:integrated_multimodal_description|detailed_description):[ \t]*)([\s\S]*?)(^overall_soundscape:[\s\S]*)$/m);
  const body=split?.[2]||prompt;
  const matches=[...body.matchAll(/^\s*\[Shot\s*(\d+)\]\s*(?:At\s+(\d+):(\d+(?:\.\d+)?)\s*[,，]?\s*|(\d+(?:\.\d+)?)\s*[–—-]\s*\d+(?:\.\d+)?\s*(?:s|秒)\s*[,，]?\s*)?/gim)];
  const groups=windows.map(()=>[] as {time:number; text:string}[]);
  if(!matches.length)groups[0].push({time:0,text:body.trim()});
  matches.forEach((m,i)=>{
    const time=m[2]?Number(m[2])*60+Number(m[3]):m[4]?Number(m[4]):form.seconds*i/matches.length;
    const owner=windows.reduce((n,w,k)=>time>=w.from?k:n,0);
    groups[owner].push({time,text:body.slice(m.index!+m[0].length,matches[i+1]?.index).trim()});
  });
  const parts=windows.map((w,k)=>{
    const lines:string[]=[];
    if(k)lines.push('Continue the preceding movement with the same cast, positions, lighting and momentum. Only ambient sound carries over.');
    groups[k].forEach(({time,text})=>{
      const cue=lines.length?'At '+secondsLabel(time-w.start/24)+', ':'';
      lines.push(cue+text);
    });
    if(!lines.length)lines.push('Hold the opening composition.');
    const intro=matches.length?body.slice(0,matches[0].index).trim():'';
    return [split?.[1].trim(),intro,...lines.map((line,i)=>'[Shot '+(i+1)+'] '+line),split?.[3]].filter(Boolean).join('\n');
  });
  return {frames,windows,parts};
}
