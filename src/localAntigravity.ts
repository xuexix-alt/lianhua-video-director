import type { LocalCodexOperation, LocalCodexResult } from './localCodex';

type Operation = Exclude<LocalCodexOperation,{kind:'imageCapability'}>;
type Result = Exclude<LocalCodexResult,{kind:'imageCapability'}>;
export type LocalAntigravityRequest = Operation & { requestId: string; streamText?: boolean };
export type LocalAntigravityResult = Result;

export async function requestLocalAntigravity<K extends Operation['kind']>(
  operation: Extract<Operation, { kind: K }>, signal?: AbortSignal, onTextDelta?: (text: string) => void,
): Promise<Extract<Result, { kind: K }>> {
  const desktop = typeof window === 'undefined' ? undefined : window.lianhuaDesktop;
  if (!desktop?.requestLocalAntigravity) throw new Error('本机 Antigravity 需要莲华 Electron 桌面版与 Google 官方 agy。');
  if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
  const requestId = 'local-antigravity-' + globalThis.crypto.randomUUID();
  const cancel = () => { void desktop.cancelModelRequest?.(requestId).catch(() => undefined); };
  const unsubscribe = onTextDelta ? desktop.onModelResponseChunk?.(({ requestId: id, chunk }) => {
    if (id === requestId && !signal?.aborted) onTextDelta(chunk);
  }) : undefined;
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await desktop.requestLocalAntigravity({ ...operation, requestId, streamText: Boolean(unsubscribe) });
    if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
    if (result.kind !== operation.kind) throw new Error('本机 Antigravity 返回了不同类型的结果。');
    return result as Extract<Result, { kind: K }>;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('操作已取消', 'AbortError');
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    unsubscribe?.();
  }
}
