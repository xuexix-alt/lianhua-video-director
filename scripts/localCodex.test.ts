import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchAvailableModels, requestImageModel, requestTextModel, requestVisionAnalysis } from '../src/services/llm';
import type { LocalCodexRequest } from '../src/localCodex';
import type { ImageApiConfig, TextApiConfig } from '../src/types';

const samples = JSON.parse(fs.readFileSync(new URL('./fixtures/generatedImageSamples.json', import.meta.url), 'utf8'));
const pixel = 'data:image/png;base64,' + samples.png;
const textApi: TextApiConfig = { enabled: true, provider: 'local_codex', baseUrl: '', apiKey: '', model: '', temperature: 0, maxTokens: 100, vision: true };
const imageApi: ImageApiConfig = { enabled: true, backend: 'local_codex', baseUrl: '', apiKey: '', model: '' };

test('the selected Codex profiles reuse the desktop bridge for models, text, vision and queued images', async () => {
  const requests: LocalCodexRequest[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { lianhuaDesktop: {
    request: () => assert.fail('local profiles must not use the HTTP transport'),
    requestLocalCodex: async (payload: LocalCodexRequest) => {
      requests.push(payload);
      if (payload.kind === 'imageCapability') return {kind:'imageCapability',supported:true};
      if (payload.kind === 'models') return { kind: 'models', models: ['fixture-model'] };
      if (payload.kind === 'image') return { kind: 'image', dataUrl: pixel };
      return { kind: 'text', text: payload.images.length ? '{"name":"蓝色门"}' : '文本回答' };
    },
  } } });
  try {
    assert.deepEqual(await fetchAvailableModels(textApi), ['fixture-model']);
    assert.equal(await requestTextModel(textApi, '系统规则', '文本问题'), '文本回答');
    assert.deepEqual(await requestVisionAnalysis(textApi, 'location', pixel), { fields: { name: '蓝色门' } });
    let started = false;
    assert.equal((await requestImageModel({...imageApi,model:'stale-text-model'}, { prompt: '门廊', referenceImages: [pixel] }, () => { started = true; })).dataUrl, pixel);
    assert.ok(started);
    assert.equal(requests[3].kind==='image'&&requests[3].model,'');
    assert.deepEqual(requests.map(request => request.kind), ['models', 'text', 'text', 'image']);
    assert.deepEqual(requests.slice(2).map(request => 'images' in request ? request.images : []), [[pixel], [pixel]]);
    assert.equal(requests.some(request => Object.hasOwn(request, 'apiKey') || Object.hasOwn(request, 'baseUrl')), false);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});


const require = createRequire(import.meta.url);
const { requestLocalCodex } = require('../electron/localCodex.cjs');

const appServerFixture = String.raw`
const fs = require('node:fs');
const imagePath = process.argv[1];
const mode = process.argv[2];
const send = message => console.log(JSON.stringify(message));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  const reply = result => send({ id, result });
  const event = (method, params) => send({ method, params: { threadId: 'fixture-thread', ...params } });
  switch (method) {
    case 'initialize': reply({ userAgent: 'fixture' }); break;
    case 'account/read': reply({ account: { type: mode === 'api-key' ? 'apiKey' : 'chatgpt' } }); break;
    case 'modelProvider/capabilities/read':
      reply({imageGeneration:mode==='supported',webSearch:true});
      break;
    case 'model/list':
      if (mode==='unsupported') process.exit(1);
      reply({ data: [
        { model: 'text-only', isDefault: true, inputModalities: ['text'] },
        { model: 'vision-model', inputModalities: ['text', 'image'] },
      ], nextCursor: null });
      break;
    case 'config/read':
      reply({ config: {
        mcp_servers: { 'fixture-connector': { enabled: true } },
        ...(mode === 'custom-endpoint' ? { chatgpt_base_url: 'https://example.invalid/backend-api/' } : {}),
      } });
      break;
    case 'thread/start':
      if (params.config.mcp_servers['fixture-connector'].enabled !== false) process.exit(1);
      if (!params.ephemeral || params.sandbox !== 'read-only' || params.approvalPolicy !== 'never') process.exit(1);
      if (['image','inline','supported'].includes(mode) && (params.model!=='vision-model'||!params.baseInstructions.includes('image generation'))) process.exit(1);
      if (mode === 'vision' && params.model !== 'vision-model') process.exit(1);
      reply({ thread: { id: 'fixture-thread' }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' });
      break;
    case 'turn/start':
      reply({ turn: { id: 'fixture-turn' } });
      if (mode === 'supported') process.exit(1);
      if (mode === 'model-error') {
        event('turn/completed',{turn:{status:'failed',error:{message:"The 'private-model' model is not supported when using Codex with a ChatGPT account."}}});
        break;
      }
      if (mode === 'pending') break;
      if (mode === 'vision') {
        const image = params.input[1];
        if (image.type !== 'localImage' || !fs.readFileSync(image.path).subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) process.exit(1);
      }
      event('item/completed', { item: { type: 'agentMessage', phase: 'commentary', text: 'Interim text' } });
      event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: 'Final answer' } });
      event('item/completed', { item: {
        type: 'imageGeneration', status: 'completed',
        ...(mode === 'inline' ? { result: fs.readFileSync(imagePath).toString('base64') } : { savedPath: imagePath }),
      } });
      event('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens: 8, outputTokens: 3, totalTokens: 11, cachedInputTokens: 4 } } });
      event('turn/completed', { turn: { id: 'fixture-turn', status: 'completed', items: [] } });
      break;
  }
});
`;

const launchFixture = (mode: string, imagePath = '') => (cwd: string) =>
  spawn(process.execPath, ['-e', appServerFixture, imagePath, mode], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });

test('app-server catalog, visual input, final answer and usage follow the JSON-RPC protocol', async () => {
  const launch = launchFixture('vision');
  assert.deepEqual(await requestLocalCodex({ kind: 'models', vision: true }, { launch }), { kind: 'models', models: ['vision-model'] });
  assert.deepEqual(await requestLocalCodex({ kind: 'text', prompt: 'Describe the image', images: [pixel] }, { launch }), {
    kind: 'text', text: 'Final answer',
    usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 11, prompt_tokens_details: { cached_tokens: 4 } },
  });
});

test('image support is a provider capability, independent from text and vision models',async()=>{
  for(const supported of [true,false]){
    const result=await requestLocalCodex({kind:'imageCapability'},{launch:launchFixture(supported?'supported':'unsupported')});
    assert.deepEqual(result,{kind:'imageCapability',supported});
  }
});

test('ChatGPT model rejection is actionable without exposing original error',async()=>{
  await assert.rejects(requestLocalCodex({kind:'image',prompt:'A door',width:1024,height:1024,images:[]},{launch:launchFixture('model-error')}),
    (e:Error)=>e.message.includes('不支持本次生图会话模型')&&!e.message.includes('private-model'));
});

test('only verified generated images inside the Codex image directory are imported', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lianhua-codex-test-'));
  const generatedRoot = path.join(root, 'generated_images');
  fs.mkdirSync(generatedRoot);
  const file = path.join(generatedRoot, 'fixture.png');
  const outside = path.join(root, 'outside.png');
  fs.writeFileSync(file, Buffer.from(samples.png, 'base64'));
  fs.copyFileSync(file, outside);
  const request = { kind: 'image', model:'old-text-model', prompt: 'A blue door', width: 1024, height: 1024, images: [] };
  try {
    assert.deepEqual(await requestLocalCodex(request, { launch: launchFixture('image', file), generatedRoot }), { kind: 'image', dataUrl: pixel });
    assert.deepEqual(await requestLocalCodex(request, { launch: launchFixture('inline', file), generatedRoot }), { kind: 'image', dataUrl: pixel });
    await assert.rejects(requestLocalCodex(request, { launch: launchFixture('image', outside), generatedRoot }), /路径越界/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cancelled Codex work rejects and non-ChatGPT credentials are not used', async () => {
  const request = { kind: 'text', prompt: 'Reply', images: [] };
  await assert.rejects(requestLocalCodex(request, { launch: launchFixture('api-key') }), /ChatGPT/u);
  await assert.rejects(requestLocalCodex(request, { launch: launchFixture('custom-endpoint') }), /自定义 OpenAI 服务地址/u);
  const controller = new AbortController();
  const running = requestLocalCodex(request, { signal: controller.signal, launch: launchFixture('pending') });
  controller.abort();
  await assert.rejects(running, error => error instanceof Error && error.name === 'AbortError');
});
