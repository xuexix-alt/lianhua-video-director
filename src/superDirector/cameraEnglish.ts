/** Camera-only draft compiler for already parsed explicit instructions.
 * Source: official H3 base-en section 4.3 at pinned commit, plus host AGENTS.md.
 * This is not a full DSL parser or a replacement for H3 final prompt conversion. */
export interface ExplicitCameraMotion {
  id: string;
  args: Readonly<Record<string, string>>;
}
export interface CameraEnglishDraft {
  text: string;
  unsupported: string[];
}
const directions: Readonly<Record<string,string>> = { L:'left', R:'right', UP:'up', DOWN:'down', CW:'clockwise', CCW:'counterclockwise' };
const speeds: Readonly<Record<string,string>> = { IMPERCEPTIBLE:'at an almost imperceptible speed', VSLOW:'at very slow speed', SLOW:'at slow speed', STEADY:'at a steady speed', BRISK:'at a brisk speed', FAST:'at fast speed' };
const amplitudes: Readonly<Record<string,string>> = { SMALL:'with small amplitude', MEDIUM:'with medium amplitude', LARGE:'with large amplitude', PARTIAL:'through a partial arc', FULL:'through a full arc' };
const sizes: Readonly<Record<string,string>> = { EWS:'extreme wide shot', WS:'wide shot', FS:'full shot', MFS:'medium full shot', COWBOY:'mid-thigh shot', MS:'medium shot', MCU:'medium close-up', CU:'close-up', ECU:'extreme close-up' };
const motion: Readonly<Record<string,string>> = { DOLLYIN:'pushes in', DOLLYOUT:'pulls out', PAN:'pans', TILT:'tilts', TRUCK:'trucks', PEDESTAL:'pedestals', ROLL:'rolls', ZOOMIN:'zooms in', ZOOMOUT:'zooms out', ORBIT:'moves in an arc', FOLLOW:'tracks behind', LEAD:'tracks ahead of', TRACKSIDE:'tracks alongside', TRACK:'tracks', CRANE:'cranes' };
function compileOne(c:ExplicitCameraMotion, names:Readonly<Record<string,string>>):string|undefined {
  const a=c.args;
  const target = (id:string|undefined) => id && Object.prototype.hasOwnProperty.call(names,id) ? names[id] : undefined;
  if(c.id==='STATIC' && !Object.keys(a).length)return 'The camera holds a static shot.';
  if(c.id==='RACKFOCUS') {
    if(Object.keys(a).some(k=>!['relation','speed'].includes(k)))return;
    const planes:Readonly<Record<string,string>>={FG:'the foreground',MG:'the middle ground',BG:'the background'};
    const parts=a.relation?.split('>');
    const from=parts?.[0],to=parts?.[1];
    const p=from&&(planes[from]||target(from)),q=to&&(planes[to]||target(to));
    if(!p||!q||parts?.length!==2||a.speed&&!speeds[a.speed])return;
    return 'The framing remains fixed as focus shifts from '+p+' to '+q+(a.speed?' '+speeds[a.speed]:'')+'.';
  }
  if(!Object.prototype.hasOwnProperty.call(motion,c.id))return;
  if(Object.keys(a).some(k=>!['dir_lr','dir_ud','dir_rot','dir_orbit','speed','magnitude','degrees','percent','distance','size_range','subject','screen'].includes(k)))return;
  const dir=a.dir_lr||a.dir_ud||a.dir_rot||a.dir_orbit;
  if(dir&&!directions[dir]||a.speed&&!speeds[a.speed]||a.magnitude&&!amplitudes[a.magnitude])return;
  if(['PAN','TILT','TRUCK','PEDESTAL','ROLL','CRANE','ORBIT'].includes(c.id)&&!dir)return;
  // Do not guess targets from a DSL subject ID; explicit names are supplied by the caller.
  const who=target(a.subject);
  if(a.subject&&!who)return;
  if(['FOLLOW','LEAD','TRACKSIDE','TRACK'].includes(c.id)&&!who)return;
  // Screen direction is separate from the camera-relative direction.
  const screen:Readonly<Record<string,string>>={L2R:'left to right across the frame',R2L:'right to left across the frame',TOWARD:'toward the camera',AWAY:'away from the camera'};
  if(a.screen&&(!screen[a.screen]||!who))return;
  const amount = [a.magnitude?amplitudes[a.magnitude]:'', a.degrees?`through ${a.degrees.replace(/DEG$/,'')} degrees`:'', a.percent?`with an explicitly requested ${a.percent} amplitude`:'', a.distance?`over ${a.distance.toLowerCase()}`:''].filter(Boolean);
  if(amount.length>1)return; // Avoid inventing how unlike amounts interact.
  if(a.degrees&&!/^\d+(?:\.\d+)?(?:DEG)?$/.test(a.degrees)||a.percent&&!/^\d+(?:\.\d+)?%$/.test(a.percent)||a.distance&&!/^\d+(?:\.\d+)?(?:M|CM)$/.test(a.distance))return;
  const range=a.size_range?.split('>');
  if(range&&(range.length!==2||!sizes[range[0]]||!sizes[range[1]]))return;
  let action='The camera '+motion[c.id];
  if(c.id==='ORBIT')action+=' '+directions[dir!]+(who?' around '+who:' around the subject');
  else if(['FOLLOW','LEAD','TRACKSIDE','TRACK'].includes(c.id))action+=' '+who+(dir?' toward camera-'+directions[dir]:'');
  else if(dir)action+=' '+directions[dir];
  if(amount.length)action+=' '+amount[0];
  if(a.speed)action+=' '+speeds[a.speed];
  if(range)action+=', changing the framing from a '+sizes[range[0]]+' to a '+sizes[range[1]];
  if(a.screen)action+=' as '+who+' moves '+screen[a.screen];
  if(c.id==='ZOOMIN'||c.id==='ZOOMOUT')action+=', with the camera position remaining fixed';
  return action+'.';
}
/** Compiles one phase only. Unsupported semantics remain explicit and are never
 * silently deleted from a final prompt; a caller must decide how to preserve them. */
export function compileCameraEnglish(commands:readonly ExplicitCameraMotion[], names:Readonly<Record<string,string>>={}):CameraEnglishDraft {
  const sentences:string[]=[]; const unsupported:string[]=[];
  for(const command of commands){const s=compileOne(command,names); if(s)sentences.push(s);else unsupported.push(command.id);}
  return {text:sentences.join(' '),unsupported};
}
