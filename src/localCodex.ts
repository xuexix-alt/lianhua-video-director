import type { ImageApiConfig, TextApiConfig } from './types';

export type LocalCodexOperation =
  | { kind: 'imageCapability' }
  | { kind: 'models'; vision?: boolean }
  | { kind: 'text'; model: string; system: string; prompt: string; images: string[]; imageDetail?: 'auto' | 'low' | 'high'; outputSchema?: Record<string, unknown> }
  | { kind: 'image'; model: string; prompt: string; images: string[]; width: number; height: number };

export type LocalCodexRequest = LocalCodexOperation & { requestId: string };
export type LocalCodexResult =
  | { kind: 'imageCapability'; supported: boolean | null }
  | { kind: 'models'; models: string[] }
  | { kind: 'text'; text: string; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; prompt_tokens_details?: { cached_tokens: number } } }
  | { kind: 'image'; dataUrl: string };

type TextConnection = Pick<TextApiConfig, 'baseUrl' | 'model'> & Partial<Pick<TextApiConfig, 'provider'>>;

export const isLocalTextProvider = (provider: unknown): boolean =>
  provider === 'local_codex' || provider === 'local_antigravity';

export const hasTextApiConnection = (config: TextConnection): boolean =>
  isLocalTextProvider(config.provider) || Boolean(config.baseUrl.trim() && config.model.trim());

export const hasImageApiAddress = (config: Pick<ImageApiConfig, 'backend' | 'baseUrl'>): boolean =>
  isLocalImageBackend(config.backend) || Boolean(config.baseUrl.trim());

export const isLocalImageBackend = (backend: unknown): backend is 'local_codex' | 'local_antigravity' =>
  backend === 'local_codex' || backend === 'local_antigravity';

export async function requestLocalCodex<K extends LocalCodexOperation['kind']>(
  operation: Extract<LocalCodexOperation, { kind: K }>, signal?: AbortSignal,
): Promise<Extract<LocalCodexResult, { kind: K }>> {
  const desktop = typeof window === 'undefined' ? undefined : window.lianhuaDesktop;
  if (!desktop?.requestLocalCodex) throw new Error('本机 Codex 需要 Windows 桌面版和已登录 ChatGPT 的 Codex CLI。');
  if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
  const requestId = 'local-codex-' + globalThis.crypto.randomUUID();
  const cancel = () => { void desktop.cancelModelRequest?.(requestId).catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await desktop.requestLocalCodex({ ...operation, requestId });
    if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
    if (result.kind !== operation.kind) throw new Error('本机 Codex 返回了不同类型的结果。');
    return result as Extract<LocalCodexResult, { kind: K }>;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
