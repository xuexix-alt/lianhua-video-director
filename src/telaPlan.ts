import {renderH3DeliverySections} from './h3DeliverySections';
export type TelaMode = 'image' | 'ref' | 'frame';
export type TelaSpeed = 'normal' | 'pika' | 'turbo';
export interface TelaForm {
  director?:{windowStates?:Record<string,string>[];imported?:{anchors:string;master:string;fields:(Record<string,string>|undefined)[]};local:string;carries:string[];ends?:string[];sources:string[];ranges?:{start:number;end:number;label:string;reset:boolean}[]};
  mode:TelaMode; prompt:string; size:string; seconds:number; window:number; blend:'auto'|'pin'|'average'|'warmup';
  overlap?:number;rope?:'local'|'global';steps?:number;cfg?:number;sampler?:string;shift?:string;
  swap?:{uses:string[];blur:number;fix:boolean;denoise:number;skipMulti:boolean};
  standard25?:boolean;
  loras?:{name:string;strength:number;method:'fold'|'branch'|'ref'}[];
  refmods?:{name:string;strength:number;copies:number;fromAsset?:boolean}[];
  speed:TelaSpeed; budget:string; seed:number; images:string[]; clip:string; audio:'none'|'generate'|'forced';
  checkpoint:string; encoder:string; strength:number; spark:boolean;
}
export type Retake = {parentId:string;start:number;end:number;prompt:string;seed:number};
export type RenderRequest={project:string;retake:Retake}|{project:string;resumeId:string}|{project:string;form:TelaForm;prompt:string;frames:number;media:{relativePath?:string;dataUrl?:string}[]};
export type RenderPlan={
  id:string;project:string;token?:string;ready?:boolean;resume?:boolean;reuse?:boolean;frames:number;windows:number;
  engine:{version:string;sha256:string};models:{name:string;bytes:number}[];args:string[];seed:number;
  swap?:TelaForm['swap'] & {args?:string[];prompt?:string};
  expected:{image:boolean;size:string;frames:number;audio:boolean};retake?:Retake;
  ranges?:NonNullable<TelaForm['director']>['ranges'];
  prompt:string;promptHash:string;refs:{name:string;sha256:string}[];
};
export type TelaReview={decision:'通过'|'需返工';note:string;at:number};
export type TelaJob = {id:string;original?:import('./storage').ManagedMediaResult;fixNote?:string;checkpoint?:string;recoverable?:boolean;events?:{state:string;time:number}[];
  qa?:{size:string;frames:number;seconds:number;audio:boolean;issues:string[]};review?:TelaReview;retake?:Retake; project:string; state:string; log:string; started:number; file?:import('./storage').ManagedMediaResult; form:TelaForm};
export type ModelRow={key:string;local:boolean;managed:boolean;size:number;backup:boolean;spec?:string;warning?:string;total?:number;free?:number;match?:'pending'|'different'|'same'|'missing'};
export type Inventory={base:string;rows:ModelRow[];checked:string;notice:string};
export type SkillInfo={id:string;name:string;docs:string[]};
export type SkillDocument={text:string;source:string;version:string};
export interface TelaBridge {
  skills?:{
    (request:{action:'list'}):Promise<SkillInfo[]>;
    (request:{id:string;index:number}):Promise<SkillDocument>;
  };
  presets?:()=>Promise<{name:string;data?:unknown}[]>;
  manage:{
    (request:{action:'progress'}):Promise<string>;
    (request:{action:'stop'}):Promise<void>;
    (request:{action:'list'|'check'|'verify'|'install'|'restore';key?:string;base?:string}):Promise<Inventory>;
  };
  status:()=>Promise<{home:string;progress:string;url:string;installed:boolean}>;
  offline:()=>Promise<Awaited<ReturnType<TelaBridge['info']>>|undefined>;
  models:()=>Promise<Awaited<ReturnType<TelaBridge['info']>>|undefined>;
  info:()=>Promise<{home:string;modelRoot:string; inventory:Inventory; version:string; models:string[]; encoders:string[]; loras?:string[];refmods?:string[]; pika:string; turbo:string}>;
  dryRun:(value:RenderRequest)=>Promise<RenderPlan>;
  submit:(value:{project:string;token:string})=>Promise<string>;
  details:(value:{project:string;id:string})=>Promise<RenderPlan|undefined>;
  review:(value:{project:string;id:string;decision:TelaReview['decision'];note:string})=>Promise<TelaReview>;
  jobs:(project:string)=>Promise<TelaJob[]>;
  cancel:(id:string)=>Promise<void>;
}
export const telaDefaults = ():TelaForm=>({mode:'ref',prompt:'',size:'768x448',seconds:6,window:141,blend:'auto',speed:'normal',budget:'8gb',seed:-1,images:[],clip:'',audio:'none',checkpoint:'',encoder:'',strength:1,spark:true});

// A boundary note belongs to one edit and one window layout, never the AI request.
export function boundaryKey(source:string, index:number, range:{start:number;end:number}, width:number, overlap:number|undefined, frame:number){
  return JSON.stringify([source,index,range.start,range.end,width,overlap??39,frame]);
}

export function directorCarry(form:TelaForm,index:number,frame:number){
  const d=form.director,range=d?.ranges?.[index];
  if(!d || !range)return d?.carries[index]||'';
  const key=boundaryKey(d.sources[index],index,range,form.window,form.overlap,frame);
  return d.windowStates?.[index]?.[key]?.trim() || d.carries[index] || '';
}

export function telaWindows(seconds:number,width:number,overlap=39) {
  const target=Math.max(0.1,Math.min(3600,Number(seconds)||1));
  const frames=Math.max(22,Math.ceil((target*24-5)/17)*17+5);
  const step=width>39?Math.max(17,Math.round((width-overlap)/17)*17):0;
  const starts=[0];
  if(step>0 && width<frames){
    while(starts[starts.length-1]+width<frames)
      starts.push(Math.min(starts[starts.length-1]+step,frames-width));
  }
  let last=0;
  const windows=starts.map(start=>{
    const end=Math.min(frames,start+(width||frames));
    const row={start,overlap:last-start,from:last/24,to:Math.min(target,end/24),
      firstNew:last,endExclusive:Math.min(Math.round(target*24),end)};
    last=end;
    return row;
  });
  return {frames,windows};
}
// Compare only tested widths, without raising the memory ceiling or adding a window.
export function tailOption(seconds:number,width:number,overlap=39) {
  const measure=(w:number)=>{
    const {windows}=telaWindows(seconds,w,overlap);
    const last=windows[windows.length-1];
    return {width:w,count:windows.length,added:last.endExclusive-last.firstNew};
  };
  const original=measure(width);
  if(original.count<2||original.added>=24)return;
  return [124,107,73].filter(w=>w<width).map(measure)
    .filter(c=>c.count<=original.count&&c.added>original.added)
    .sort((a,b)=>b.added-a.added||b.width-a.width)[0];
}
function secondsLabel(seconds:number) {
  const ms=Math.round(seconds*1000);
  return String(Math.floor(ms/60000)).padStart(2,'0')+':'+((ms%60000)/1000).toFixed(3).padStart(6,'0');
}
// A shot belongs to the new part of one window. The tail may overlap more than 39 frames.
export function telaPlan(form:TelaForm) {
  const plan=planWindows(form);
  if(!form.swap||form.mode!=='ref')return plan;
  const views=form.swap.uses.map((use,i)=>'<Picture '+(i+1)+'> for '+use.trim()).join('; ');
  const lock='Identity lock: '+views+'. These views show one person. Replace only the single lead in <Video 1>. Keep that same identity across cuts and overlaps. Use the video for movement, timing and framing only.';
  return {...plan,parts:plan.parts.map(part=>{
    if(!part.trim())return part;
    const heading=/^subject_definitions[ \t]*[:：][ \t]*/m;
    return heading.test(part)?part.replace(heading,h=>h+'\n'+lock+'\n'):lock+'\n'+part;
  })};
}
function planWindows(form:TelaForm) {
  const {frames,windows}=telaWindows(form.seconds,form.mode==='image'?0:form.window,form.overlap);
  const prompt=form.prompt.trim();
  const director=form.director;
  if((windows.length===1&&!director) || prompt.includes('||')) return {frames,windows,parts:prompt.split('||').map(x=>x.trim())};
  const split=prompt.match(/^([\s\S]*?^(?:integrated_multimodal_description|detailed_description):[ \t]*)([\s\S]*?)(^overall_soundscape:[\s\S]*)$/m);
  const body=split?.[2]||prompt;
  const matches=[...body.matchAll(/^\s*\[Shot\s*(\d+)\]\s*(?:At\s+(\d+):(\d+(?:\.\d+)?)\s*[,，]?\s*|(\d+(?:\.\d+)?)\s*[–—-]\s*\d+(?:\.\d+)?\s*(?:s|秒)\s*[,，]?\s*)?/gim)];
  const carry=windows.map(()=> '');
  const reset=windows.map(()=>false);
  const groups=windows.map(()=>[] as {time:number; text:string}[]);
  if(!matches.length)groups[0].push({time:0,text:body.trim()});
  matches.forEach((m,i)=>{
    const time=m[2]?Number(m[2])*60+Number(m[3]):m[4]?Number(m[4]):form.seconds*i/matches.length;
    const owner=windows.reduce((n,w,k)=>(director?Math.round(time*24)>=Math.round(w.from*24):time>=w.from)?k:n,0);
    if(director){
      windows.forEach((w,k)=>{
        const start=Math.round(time*24);
        if(k&&start<w.firstNew)carry[k]=directorCarry(form,i,w.firstNew);
        if(k&&start===w.firstNew){
          reset[k]=!!director.ranges?.[i]?.reset;
          carry[k]=reset[k]?'':director.ends?.[i-1]||director.carries[i-1]||'';
        }
      });
    }
    const text=body.slice(m.index!+m[0].length,matches[i+1]?.index).trim();
    const transition=director?.ranges?.[i]?.reset?'Cut to a new scene. ':'';
    groups[owner].push({time,text:transition+text});
  });
  const parts=windows.map((w,k)=>{
    const lines:string[]=[];
    if(k&&reset[k])lines.push('Hold the preceding composition until the cut.');
    else if(k)lines.push(['Continue the preceding movement with the same cast, positions, lighting and momentum. Keep the established wardrobe, gaze, hand contact and props. Resume at the current phase without replaying completed actions. Only ambient sound carries over.',carry[k]].filter(Boolean).join(' '));
    if(k&&!reset[k]&&form.mode==='ref'&&form.clip&&form.images.length&&split?.[1].includes('<Subject ')){
      lines[0]+=' Throughout the overlap, retain the assigned subjects from the pictures. Follow <Video 1> for movement and framing while preserving the same faces, hair and proportions.';
    }
    groups[k].forEach(({time,text})=>{
      const cue=lines.length?'At '+secondsLabel(time-w.start/24)+', ':'';
      lines.push(cue+text);
    });
    if(!lines.length)lines.push('Hold the opening composition.');
    if(director?.local)lines[0]=director.local+'\n'+lines[0];
    const intro=matches.length?body.slice(0,matches[0].index).trim():'';
    const shotText=lines.map((line,i)=>'[Shot '+(i+1)+'] '+line);
    const imported=director?.imported;
    if(imported&&director?.ranges&&imported.master===prompt){
      // A new scene must not inherit another block's subject bindings or soundscape.
      const active=director.ranges.flatMap((r,i)=>r.start<w.endExclusive&&r.end>w.firstNew?[imported.fields[i]]:[]);
      const field=(key:string)=>[...new Set(active.map(section=>section?.[key]).filter(Boolean))].join('\n');
      return renderH3DeliverySections({
        body:[intro,...shotText].filter(Boolean).join('\n'),
        subjectDefinitions:[imported.anchors,field('subject_definitions')].filter(Boolean).join('\n'),
        summary:field('summary'),retentionAnalysis:field('retention_analysis'),
        overallSoundscape:form.audio==='none'?'':field('overall_soundscape'),
        nonDiegeticMusic:form.audio==='none'?'':field('non_diegetic_music'),
      },{mode:form.mode==='ref'&&(form.images.length||form.clip)?'full-reference':'integrated',language:'en',audioMode:form.audio});
    }
    return [split?.[1].trim(),intro,...shotText,split?.[3]].filter(Boolean).join('\n');
  });
  return {frames,windows,parts};
}

export const telaSizes=['384x256','512x512','768x448','448x768','768x768','1024x1024','768x1024','1024x768','1024x576','576x1024','1280x736','736x1280','1536x864','864x1536'];
export function alignTelaSize(size:string){
  const match=typeof size==='string'&&/^([0-9]{1,5})[x×]([0-9]{1,5})$/i.exec(size.trim());
  if(!match||!Number(match[1])||!Number(match[2]))return '768x448';
  return match.slice(1).map(n=>Math.max(1,Math.round(Number(n)/32))*32).join('x');
}
