/** OpenAI-compatible SSE. Expose only actual answer content, never reasoning. */
export function isTextEventStream(type: string): boolean {
  return /^text\/event-stream(?:\s*;|\s*$)/i.test(type.trim());
}
export function createTextStreamDecoder(onDelta?: (delta: string) => void) {
  let pending = '', data: string[] = [], text = '', finish: string | null = null;
  let usage: unknown, model: unknown, refusal = false, done = false, invalid = false, error = false, reasoning = false;
  const dispatch = () => {
    if (!data.length) return;
    const value = data.join('\n'); data = [];
    if (done) return;
    if (value.trim() === '[DONE]') { done = true; return; }
    let packet: any;
    try { packet = JSON.parse(value); } catch { invalid = true; return; }
    if (!packet || typeof packet !== 'object' || Array.isArray(packet)) { invalid = true; return; }
    if (packet.error) { error = true; return; }
    if (packet.usage && typeof packet.usage === 'object') usage = packet.usage;
    if (typeof packet.model === 'string') model = packet.model;
    const choice = Array.isArray(packet.choices) ? packet.choices.find((item: any) => item?.index === 0) ?? packet.choices[0] : undefined;
    if (!choice || (choice.index !== undefined && choice.index !== 0)) return;
    if (typeof choice.finish_reason === 'string') finish = choice.finish_reason;
    const delta = choice.delta;
    if (!delta || typeof delta !== 'object') return;
    if (typeof delta.refusal === 'string' && delta.refusal) refusal = true;
    if ((typeof delta.reasoning_content === 'string' && delta.reasoning_content) || (typeof delta.reasoning === 'string' && delta.reasoning)) reasoning = true;
    if (typeof delta.content === 'string' && delta.content && !refusal && !error) {
      text += delta.content;
      try { onDelta?.(delta.content); } catch { /* observer only */ }
    }
  };
  const line = (value: string) => {
    if (!value) { dispatch(); return; }
    if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
  };
  return {
    push(chunk: string) {
      pending += chunk;
      for (;;) {
        const i = pending.indexOf('\n'); if (i < 0) break;
        line(pending.slice(0, i).replace(/\r$/, '')); pending = pending.slice(i+1);
      }
    },
    finish() {
      if (pending) line(pending.replace(/\r$/, ''));
      pending = ''; dispatch();
      if (invalid || error || (!done && finish === null)) {
        return { error: { message: '流式响应未完整结束或协议异常；请检查接口，或关闭实时正文后手动重试。' } };
      }
      return { model, usage, choices: [{ index: 0, finish_reason: finish,
        message: { content: text, ...(refusal ? { refusal: 'refusal' } : {}), ...(reasoning ? { reasoning_content: 'present' } : {}) } }] };
    },
  };
}
export function decodeTextEventStream(raw: string) {
  const decoder = createTextStreamDecoder(); decoder.push(raw); return decoder.finish();
}
