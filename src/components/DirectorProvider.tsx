import type {TextApiConfig} from '../types';

export type ReviewProvider='text'|'codex';
export function DirectorProvider({value,change,config,busy,label}:{value:ReviewProvider;change:(v:ReviewProvider)=>void;config:TextApiConfig;busy:boolean;label:string}){
  return <label>{label}<select disabled={busy} value={value} onChange={e=>change(e.target.value as ReviewProvider)}>
    <option value="text">文本 API · {config.enabled?config.model:'未启用'}</option>
    <option value="codex" disabled={!window.lianhuaDesktop?.directorAgent}>Codex · 项目会话</option>
  </select></label>;
}
