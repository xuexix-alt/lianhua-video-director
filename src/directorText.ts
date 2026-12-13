import type {TextApiConfig} from './types';

export const continuityGuide='Preserve shot order, identity, action phase, held props, screen direction, locked state and dialogue. Keep Picture indices stable. Multiple views of one person form one Subject. Preserve facial features, hair and wardrobe across windows. Respect scene changes. Never invent observations of media.';
export async function directorText(config:TextApiConfig,system:string,input:string,signal:AbortSignal,json=false){
  if(!config.enabled)throw Error('请在 API 设置中启用文本 API，或手动选择 Codex。');
  const {requestTextModel}=await import('./services/llm');
  signal.throwIfAborted();
  const answer=await requestTextModel(config,system,input,signal,{disableThinking:true,jsonObject:json});
  signal.throwIfAborted();
  return answer;
}
