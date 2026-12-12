// Exercise Lianhua's real request builder and parser with synthetic network responses.
import assert from 'node:assert/strict';
import { requestTextModel } from '../../src/services/llm';
import { telaWindows } from '../../src/telaPlan';
import type { TextApiConfig } from '../../src/types';

const original = globalThis.fetch;
const schema = {
  type: 'object', additionalProperties: false,
  properties: { action: { type: 'string', enum: ['preview'] }, seconds: { type: 'number' } },
  required: ['action', 'seconds'],
};

try {
  for (const provider of ['openai_compatible', 'deepseek', 'gemini', 'claude'] as const) {
    const config: TextApiConfig = {
      enabled: true, provider, model: 'fixture', apiKey: 'fixture', vision: false,
      baseUrl: 'https://fixture.invalid/v1', temperature: 0, maxTokens: 128,
    };
    let calls = 0;
    const compatible = provider !== 'claude';
    globalThis.fetch = async (url, init) => {
      assert.equal(new URL(String(url)).hostname, 'fixture.invalid');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.tools, undefined);
      assert.equal(body.model, config.model);
      assert.ok(++calls <= 2);
      if (calls === 1) {
        assert.equal(body.response_format?.type, compatible ? 'json_schema' : undefined);
        assert.equal(Boolean(body.stream), compatible);
      } else {
        assert.ok(JSON.stringify(body.messages).includes('overlap=124'));
      }
      const content = calls === 1 ? '{"action":"preview","seconds":15}' : 'preview complete';
      if (body.stream) {
        const chunk = JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] });
        return new Response('data: ' + chunk + '\n\ndata: [DONE]\n\n', {
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return Response.json(compatible
        ? { choices: [{ message: { content }, finish_reason: 'stop' }] }
        : { content: [{ type: 'text', text: content }], stop_reason: 'end_turn' });
    };

    let streamed = '';
    const signal = AbortSignal.timeout(3000);
    const result = await requestTextModel(config, 'Synthetic test', 'preview', signal, {
      jsonSchema: { schema, name: 'preview', strict: true },
      onTextDelta: t => { streamed += t; },
    });
    assert.equal(streamed, compatible ? result : '');
    const value = JSON.parse(result);
    assert.deepEqual(value, { action: 'preview', seconds: 15 });
    const overlap = telaWindows(value.seconds, 141).windows.at(-1)?.overlap;
    assert.equal(overlap, 124);
    const answer = await requestTextModel(config, 'Summarize preview', 'overlap=' + overlap, signal);
    assert.equal(answer.trim(), 'preview complete');
    assert.equal(calls, 2);
    console.log({ provider, calls, streamed: Boolean(streamed) });
  }
} finally {
  globalThis.fetch = original;
}
