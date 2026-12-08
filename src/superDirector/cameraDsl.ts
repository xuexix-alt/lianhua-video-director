import registry from './data/cameraGrammar.json';

type CommandSpec = (typeof registry.commands)[number];
export type CameraDiagnostic = { code: string; level: 'error' | 'warning' | 'info'; commands: string[] };
export type ParsedCameraCommand = { id: string; args: Record<string,string>; canonical: string; raw: string };
export type CameraPhase = { start?: number; end?: number; commands: ParsedCameraCommand[] };
export type CameraShot = { label: string; continuous: boolean; phases: CameraPhase[] };
export type CameraParseResult = { shots: CameraShot[]; diagnostics: CameraDiagnostic[]; complete: boolean };
const specs = new Map(registry.commands.map(c=>[c.id,c]));
const aliases: Readonly<Record<string,{id:string;args:string[];ambiguous:boolean}>> = registry.aliases;
const sizes = 'EWS|WS|FS|MFS|COWBOY|MS|MCU|CU|ECU';
const enumSlots: Readonly<Record<string,string>> = {
  dir_lr:'L|R',dir_ud:'UP|DOWN',dir_io:'IN|OUT',dir_rot:'CW|CCW',dir_orbit:'L|R|CW|CCW',
  dir_reveal:'UP|BACK',speed:'IMPERCEPTIBLE|VSLOW|SLOW|STEADY|BRISK|FAST',magnitude:'SMALL|MEDIUM|LARGE|PARTIAL|FULL',
  screen:'L2R|R2L|TOWARD|AWAY',intensity:'SUBTLE|STRONG',angle_intensity:'SLIGHT|STEEP',level:'TIGHT|NORMAL|LOOSE',
  method:'MOVE|NEUTRAL|CUTAWAY|REESTABLISH|BLOCKING',kind:'SHAPE|MOTION|COMPOSITION',side:'L|R|UP|DOWN',
};
function matches(slot:string, value:string):boolean {
  if (enumSlots[slot]) return enumSlots[slot].split('|').includes(value);
  if (slot==='size_range') return new RegExp('^('+sizes+')>('+sizes+')$').test(value);
  if (slot==='percent') return /^\d+(?:\.\d+)?%$/.test(value) && Number(value.slice(0,-1))>0;
  if (slot==='degrees') return /^\d+(?:\.\d+)?(?:DEG)?$/.test(value) && Number(value.replace(/DEG$/,''))>0 && Number(value.replace(/DEG$/,''))<=360;
  if (slot==='distance') return /^\d+(?:\.\d+)?(?:M|CM)$/.test(value) && parseFloat(value)>0;
  if (slot==='mm') return /^\d+(?:\.\d+)?(?:MM)?$/.test(value) && parseFloat(value)>0;
  if (slot==='relation') return /^[A-Z][A-Z0-9_]*>[A-Z][A-Z0-9_]*$/.test(value);
  if (slot==='axis') return /^[A-Z][A-Z0-9_]*-[A-Z][A-Z0-9_]*$/.test(value);
  if (slot==='subject'||slot==='label') return /^[A-Z][A-Z0-9_]*$/.test(value);
  return false;
}
const directions: Readonly<Record<string,string>> = {LEFT:'L',RIGHT:'R',U:'UP',D:'DOWN'};
function normalizeArg(value:string, slot:string):string {
  if (slot.startsWith('dir_')) return directions[value] || value;
  if (slot==='speed' && (value==='MED'||value==='NORMAL')) return 'STEADY';
  return value;
}
function command(token:string, diagnostics:CameraDiagnostic[]):ParsedCameraCommand[] {
  let [id,...args]=token.slice(1).toUpperCase().split(':');
  if (/^LENS\d+$/.test(id)||/^\d+MM$/.test(id)) { args=[id.replace(/^LENS/,'').replace(/MM$/,''),...args];id='LENS'; }
  if (id==='DOLLY'||id==='ZOOM') {
    const dir=({FWD:'IN',BACK:'OUT',LEFT:'L',RIGHT:'R'} as Record<string,string>)[args[0]]||args[0];
    if(dir==='IN'||dir==='OUT') { id+=dir;args=args.slice(1); }
    else if(id==='DOLLY'&&(dir==='L'||dir==='R')) {id='TRUCK';args=[dir,...args.slice(1)];diagnostics.push({code:'ALIAS_DOLLY_SIDE',level:'warning',commands:['TRUCK']});}
  }
  if(id==='HANDHELDFOLLOW') return [...command('/HANDHELD',diagnostics),...command('/FOLLOW'+(args.length?':'+args.join(':'):''),diagnostics)];
  if(!specs.has(id)&&Object.prototype.hasOwnProperty.call(aliases,id)) {
    const a=aliases[id];id=a.id;args=[...a.args,...args];
    if(a.ambiguous) diagnostics.push({code:'AMBIGUOUS_ALIAS',level:'warning',commands:[id]});
  }
  const spec=specs.get(id);
  if(!spec) {diagnostics.push({code:'UNKNOWN_COMMAND',level:'error',commands:[]});return [];}
  const used=new Set<number>();const parsed:Record<string,string>={};
  for(const raw of args){
    // Typed slots first; subject/label is a fallback, not a catch-all for a duplicate speed/direction.
    const candidates=spec.slots.map((slot,index)=>({slot,index,value:normalizeArg(raw,slot)})).filter(x=>matches(x.slot,x.value));
    const typed=candidates.filter(x=>x.slot!=='subject'&&x.slot!=='label');
    const valid=(typed.length?typed:candidates).find(x=>!used.has(x.index));
    if(!valid){diagnostics.push({code:'INVALID_OR_DUPLICATE_ARGUMENT',level:'error',commands:[id]});continue;}
    used.add(valid.index);const key=Object.prototype.hasOwnProperty.call(parsed,valid.slot)?valid.slot+'#2':valid.slot;parsed[key]=valid.value;
  }
  const canonical='/'+id+spec.slots.map((slot,index)=>{if(!used.has(index))return '';const previous=spec.slots.slice(0,index).includes(slot);return ':'+parsed[previous?slot+'#2':slot];}).join('');
  return [{id,args:parsed,canonical,raw:token}];
}
const opposite:Readonly<Record<string,string>>={IN:'OUT',OUT:'IN',L:'R',R:'L',UP:'DOWN',DOWN:'UP',CW:'CCW',CCW:'CW'};
const movementDims=new Set(['move.z','move.x','move.y','rot.yaw','rot.pitch','rot.roll','zoom.dir','orbit.dir','track.mode']);
const travelDims=new Set(['move.z','move.x','move.y','orbit.dir','track.mode']);
const exclusive=new Set(registry.exclusive);
function dimensions(c:ParsedCameraCommand,s:CommandSpec):Record<string,string> {
  const out:Record<string,string>={};
  for(const [key,value] of Object.entries(s.writes)){
    if(typeof value!=='string')continue;
    if(value==='$dir'){const direction=Object.entries(c.args).find(([k])=>k.startsWith('dir_'))?.[1];if(direction)out[key]=direction;}
    else if(!value.startsWith('$'))out[key]=value;
  }
  return out;
}
// Inclusive focal-class boundaries from R03 in the pinned conflict matrix.
const focalRanges: Readonly<Record<string, readonly [number, number]>> = {
  ULTRAWIDE: [0, 18], WIDE: [18, 35], NORMAL: [35, 70],
  PORTRAIT: [70, 110], TELE: [110, Infinity],
};

function semanticConflict(a: ParsedCameraCommand, b: ParsedCameraCommand): string | undefined {
  if (a.id === 'LENS' && a.args.mm) {
    const range = focalRanges[dimensions(b, specs.get(b.id)!)['lens.focal_class']];
    const mm = parseFloat(a.args.mm);
    if (range && (mm < range[0] || mm > range[1])) return 'R03-LENS-CLASS-RANGE';
  }
  if (a.id === 'THIRDS' && b.id === 'LOOKROOM'
    && a.args.dir_lr && a.args.dir_lr === b.args.dir_lr) return 'R04-THIRDS-LOOKROOM';
  if (b.id === 'SCREEN' && b.args.screen) {
    const screen = b.args.screen;
    if (a.id === 'TRACKSIDE' && a.args.dir_lr && screen !== (a.args.dir_lr === 'R' ? 'L2R' : 'R2L')
      || a.id === 'FOLLOW' && screen === 'TOWARD'
      || a.id === 'LEAD' && screen === 'AWAY') return 'R05-TRACK-SCREEN';
  }
  if (a.id === 'POV' && a.args.subject && b.id === 'EYELINE'
    && b.args.relation === a.args.subject + '>CAM') return 'R06-POV-OWNER-LOOKCAM';
}

function checkPair(a:ParsedCameraCommand,b:ParsedCameraCommand):CameraDiagnostic|undefined {
  const sa=specs.get(a.id)!,sb=specs.get(b.id)!;
  if(a.canonical===b.canonical)return;
  const pair=registry.pairs.find(p=>p.commands.includes(a.id)&&p.commands.includes(b.id)&&a.id!==b.id);
  if(pair){
    const level=pair.type==='HARD_CONFLICT'||pair.type==='SEQUENTIAL_ONLY'?'error':pair.type==='SPECIAL_TECHNIQUE'||pair.type==='VALID_COMBINATION'?'info':'warning';
    return {code:pair.type+':'+pair.id,level,commands:[a.id,b.id]};
  }
  if(sa.specializes===b.id||sb.specializes===a.id)return;
  const conflict = semanticConflict(a,b) ?? semanticConflict(b,a);
  if (conflict) return {code: conflict, level: 'error', commands: [a.id,b.id]};
  const da=dimensions(a,sa),db=dimensions(b,sb);
  if((a.id==='STATIC'&&sb.kind==='movement')||(b.id==='STATIC'&&sa.kind==='movement'))return {code:'STATIC_WITH_MOTION',level:'error',commands:[a.id,b.id]};
  if((a.id==='TRIPOD'&&Object.keys(db).some(k=>travelDims.has(k)))||(b.id==='TRIPOD'&&Object.keys(da).some(k=>travelDims.has(k))))return {code:'TRIPOD_WITH_TRAVEL',level:'error',commands:[a.id,b.id]};
  for(const k of Object.keys(da)){
    if(db[k]===undefined||db[k]===da[k])continue;
    if(exclusive.has(k))return {code:'EXCLUSIVE_DIMENSION:'+k,level:'error',commands:[a.id,b.id]};
    if(movementDims.has(k)&&opposite[da[k]]===db[k])return {code:'OPPOSITE_MOTION:'+k,level:'error',commands:[a.id,b.id]};
  }
}
function checkGroup(cs:ParsedCameraCommand[],out:CameraDiagnostic[]):void{
  for(let i=0;i<cs.length;i++)for(let j=i+1;j<cs.length;j++){const d=checkPair(cs[i],cs[j]);if(d)out.push(d);}
  if(cs.filter(c=>specs.get(c.id)?.kind==='movement').length>2)out.push({code:'COMPLEX_MOTION',level:'warning',commands:cs.filter(c=>specs.get(c.id)?.kind==='movement').map(c=>c.id)});
}
/** Parse explicit camera-only DSL. No inferred commands, no rendering/generation gate. */
export function parseCameraDsl(source:string):CameraParseResult {
  const diagnostics:CameraDiagnostic[]=[];const shots:CameraShot[]=[];
  const normalized=source.replace(/／/g,'/').replace(/：/g,':').replace(/＞/g,'>').replace(/％/g,'%').trim();
  let shot:CameraShot={label:'S1',continuous:false,phases:[{commands:[]}]};shots.push(shot);
  let phase=shot.phases[0];
  const pattern=/(^|\n)\s*(S\d+):|\b(CUT|THEN|CONTINUOUS)\b|\bMODE:(?:STRICT|DIRECTOR|IMAGE|VIDEO)\b|(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)s\s*:|(?<![A-Za-z0-9_/])\/[A-Za-z0-9][A-Za-z0-9_-]*(?::[A-Za-z0-9_.>%\-]+)*/gi;
  // Unconsumed syntax may change the intended shot. Keep known definitions,
  // but never attribute evidence to just the recognized fragment.
  const unparsed = normalized.replace(pattern, '').trim();
  if (unparsed) diagnostics.push({code:'UNPARSED_SYNTAX',level:'warning',commands:[]});
  for(const m of normalized.matchAll(pattern)){
    const word=m[3]?.toUpperCase();
    if(m[2]||word==='CUT'){
      const label=m[2]?.toUpperCase()||'S'+(shots.length+1);
      if(shots.length===1&&shot.phases.length===1&&!phase.commands.length){shot.label=label;}
      else {shot={label,continuous:false,phases:[{commands:[]}]};shots.push(shot);phase=shot.phases[0];}
    }else if(word==='CONTINUOUS'){shot.continuous=true;}
    else if(word==='THEN'||m[4]!==undefined){
      phase={commands:[],...(m[4]!==undefined?{start:Number(m[4]),end:Number(m[5])}:{})};shot.phases.push(phase);
      if(phase.start!==undefined&&phase.end!<=phase.start)diagnostics.push({code:'INVALID_TIME_RANGE',level:'error',commands:[]});
    }else if(m[0].startsWith('/')){phase.commands.push(...command(m[0],diagnostics));}
  }
  for(const s of shots){
    let lastEnd:number|undefined;
    for(const p of s.phases){
      if(p.start!==undefined){if(lastEnd!==undefined&&p.start<lastEnd)diagnostics.push({code:'OVERLAPPING_PHASES',level:'error',commands:[]});lastEnd=p.end;}
      checkGroup(p.commands,diagnostics);
    }
    // The leading un-timed commands describe the whole shot only for time-coded phases.
    if(s.phases.slice(1).some(p=>p.start!==undefined))for(const p of s.phases.slice(1)){
      for(const a of s.phases[0].commands)for(const b of p.commands){const d=checkPair(a,b);if(d)diagnostics.push(d);}
    }
  }
  const complete=!unparsed&&shots.some(s=>s.phases.some(p=>p.commands.length))&&!diagnostics.some(d=>d.level==='error');
  return {shots,diagnostics,complete};
}
/** Extract explicit lines from camera controls only; prose and URLs are not parsed. */
export function explicitCameraDsl(terms:readonly string[]=[],requirement=''):string {
  return [...terms,...requirement.split(/\r?\n/)].map(x=>x.trim().replace(/^摄影指令\s*[：:]\s*/, ''))
    .filter(x=>/^(?:[／/][A-Za-z0-9]|S\d+\s*[:：]|\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?s\s*[:：])/i.test(x)).join('\n');
}
export type CameraKnowledge = { ids:string[]; relatedCount:number; ruleText:string; diagnostics:CameraDiagnostic[] };
/** Route just the explicitly selected command definitions, not the whole catalog.
 * User text/arguments remain in the original user-data payload. Only trusted source definitions enter the system rules. */
export function routeCameraKnowledge(source:string,mode?:string):CameraKnowledge {
  if(!source)return {ids:[],relatedCount:0,ruleText:'',diagnostics:[]};
  const parsed=parseCameraDsl(source);
  const ids=[...new Set(parsed.shots.flatMap(s=>s.phases.flatMap(p=>p.commands.map(c=>c.id))))].slice(0,12);
  const rules=ids.map(id=>'/'+id+': '+specs.get(id)!.definition);
  const phases = parsed.shots[0].phases;
  const singlePhase = parsed.complete && parsed.shots.length === 1 && phases.length === 1;
  const dsl = singlePhase ? phases[0].commands.map(command => command.canonical).join(' ') : '';
  const related = mode && dsl ? registry.related.filter(row => row.mode === mode && row.dsl === dsl) : [];
  const dedup=[...new Map(related.map(row=>[row.profile+'/'+row.id,row])).values()];
  const observed=dedup.filter(row=>{const [a,b]=row.passCount.split('/').map(Number);return a<b;});
  if(observed.length)rules.push('相同模式及明确 DSL 的第三方相关实验曾出现未完整通过（'+observed.slice(0,4).map(x=>x.id+' '+x.passCount+'，'+x.profile).join('；')+'）。素材、实际工作流与提示词不匹配，不能视为当前镜头的成功率；只提示核对构图落幅、空间方向及运动机制。');
  if(parsed.diagnostics.length)rules.push('显式摄影指令存在需复核的组合或参数：'+[...new Set(parsed.diagnostics.map(d=>d.code))].join('、')+'。原始指令保留在用户资料中；不要凭规则自动删改用户指令，按宿主现有合同协调可见摄影表达。');
  return {ids,relatedCount:dedup.length,ruleText:rules.length?['【显式摄影语义与相关证据：内部参考】',...rules].join('\n'):'',diagnostics:parsed.diagnostics};
}

/** Exact mappings from the host camera menu. Multiple options are preferences,
 * not simultaneous commands or a guarantee the model executes them. */
const menuCommands: Readonly<Record<string, readonly string[]>> = {
  '缓慢推镜':['DOLLYIN'], '拉远揭示':['DOLLYOUT'], '摇镜头':['PAN','TILT'],
  '升降镜头':['PEDESTAL','CRANE'], '360度环绕':['ORBIT'], '手持呼吸感':['HANDHELD'],
  '希区柯克变焦':['DOLLYZOOM'], 'FPV穿越机':['FPV'], 'POV主观视角':['POV'],
  '斯坦尼康跟随':['STEADICAM','FOLLOW'], '快速甩镜':['WHIPPAN'], '极速急推':['DOLLYIN'],
  '跟踪镜头':['TRACK'], '移焦':['RACKFOCUS'], '航拍':['AERIAL','DRONEVIEW'],
  '微距特写':['MACRO','ECU'], '低角度仰拍':['LOWANGLE'], '高角度俯拍':['HIGHANGLE'], '荷兰角':['DUTCH'],
};
export function routeCameraPreferences(terms:readonly string[],already:readonly string[]=[]):string {
  const ids=[...new Set(terms.flatMap(term=>Object.prototype.hasOwnProperty.call(menuCommands,term)?menuCommands[term]:[]))]
    .filter(id=>!already.includes(id)).slice(0,8);
  if(!ids.length)return '';
  return ['【已选摄影偏好的语义参考】',
    ...ids.map(id=>'/'+id+': '+specs.get(id)!.definition),
    '多选项仅为用户偏好；结合叙事选择适用项，不将所有偏好叠加成同时运镜，不补造未指定方向、幅度、速度或模型可靠率。'].join('\n');
}
