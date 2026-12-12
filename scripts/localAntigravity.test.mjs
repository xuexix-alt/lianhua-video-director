import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { prepareImageOperation } from '../electron/antigravityImage.cjs';
import { requestLocalAntigravity } from '../electron/localAntigravity.cjs';
import { fetchAvailableModels, requestImageModel, requestTextModel, requestVisionAnalysis } from '../src/services/llm.ts';
import { imageApiChoiceLabel } from '../src/imageApiSelection.ts';
import { createInitialState, normalizeState } from '../src/storage.ts';
import { formatUserFacingError } from '../src/userFacingError.ts';

const samples = JSON.parse(readFileSync(new URL('./fixtures/generatedImageSamples.json', import.meta.url), 'utf8'));
const image = 'data:image/png;base64,' + samples.png;
const textRequest = { kind: 'text', model: 'gemini-test', system: '只返回对象', prompt: '识别参考图', images: [image] };
const modelConfig = { id: 'model', category: 'model', currentValue: 'default', options: [{ value: 'default' }, { group: 'Gemini', options: [{ value: 'gemini-test' }] }] };

function fixture(promptHandler, { authenticationRequired = false, generateImage = false, sessionId = 'local-test-session' } = {}) {
  const sent = [];
  const launch = (cwd) => {
    const customAgent = readFileSync(path.join(cwd, '.agents', 'agents', 'lianhua-response.md'), 'utf8');
    assert.match(customAgent, generateImage ? /tools: \[generate_image\]/u : /tools: \[\]/u);
    assert.match(customAgent, /inheritMcp: false/u);
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    child.kill = () => { child.stdout.end(); queueMicrotask(() => child.emit('close', null)); return true; };
    child.stdin.once('finish', child.kill);
    const send = (message) => child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    const lines = createInterface({ input: child.stdin });
    lines.on('line', (line) => {
      const msg = JSON.parse(line);
      sent.push(msg);
      if (msg.method === 'initialize') {
        assert.deepEqual(msg.params.clientCapabilities, {});
        send({id: msg.id, result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true },
          _meta: { antigravity: { systemPrompt: { append: true } } } } }});
      } else if (msg.method === 'session/new') {
        assert.deepEqual(msg.params.mcpServers, []);
        if (authenticationRequired) send({id: msg.id, error: {code: -32000, message: 'Authentication required'}});
        else send({id: msg.id, result: {sessionId, configOptions: [modelConfig]}});
      } else if (msg.method === 'session/set_config_option') {
        assert.equal(msg.params.configId, 'model');
        assert.equal(msg.params.value, 'gemini-test');
        send({id: msg.id, result: {configOptions: [{...modelConfig, currentValue: msg.params.value}]}});
      } else if (msg.method === 'session/prompt') {
        promptHandler?.(msg, send);
      }
    });
    return child;
  };
  return { sent, launch };
}

test('lists actual model identifiers from grouped configuration without a model prompt', async () => {
  const harness = fixture();
  const result = await requestLocalAntigravity({kind: 'models'}, harness);
  assert.deepEqual(result, {kind: 'models', models: ['default', 'gemini-test']});
  assert.ok(!harness.sent.some(msg => msg.method === 'session/prompt'));
});

test('sends images as media blocks, uses the selected model and forwards only visible text', async () => {
  const deltas = [];
  const harness = fixture((message, send) => {
    assert.deepEqual(message.params.prompt, [
      {type: 'text', text: '识别参考图'},
      {type: 'image', data: image.split(',')[1], mimeType: 'image/png'},
    ]);
    const update = (sessionId, sessionUpdate, text) => send({method: 'session/update',
      params: {sessionId, update: {sessionUpdate, content: {type: 'text', text}}}});
    update('foreign', 'agent_message_chunk', 'foreign');
    update('local-test-session', 'agent_thought_chunk', 'hidden');
    update('local-test-session', 'agent_message_chunk', '{"颜色":');
    update('local-test-session', 'agent_message_chunk', '"蓝"}');
    send({id: message.id, result: {stopReason: 'end_turn'}});
  });
  const result = await requestLocalAntigravity(textRequest, {...harness, onTextDelta: value => deltas.push(value)});
  assert.equal(result.text, '{"颜色":"蓝"}');
  assert.deepEqual(deltas, ['{"颜色":', '"蓝"}']);
  assert.match(JSON.stringify(harness.sent.find(msg => msg.method === 'session/new')), /只返回对象/u);
});

test('reports a missing Google login without sending a model request', async () => {
  const harness = fixture(undefined, {authenticationRequired: true});
  await assert.rejects(requestLocalAntigravity({kind: 'models'}, harness), (error) => {
    assert.match(error.message, /agy acp --login/u);
    const wrapped = "Error invoking remote method 'lianhua:local-antigravity': Error: " + error.message;
    assert.equal(formatUserFacingError(wrapped), error.message);
    return true;
  });
  assert.ok(!harness.sent.some(msg => msg.method === 'session/prompt'));
});

test('interrupts the same turn on abort and rejects partial responses', async () => {
  const controller = new AbortController();
  const pending = fixture(() => controller.abort());
  await assert.rejects(requestLocalAntigravity(textRequest, {...pending, signal: controller.signal}), {name: 'AbortError'});
  assert.ok(pending.sent.some(msg => msg.method === 'session/cancel' && msg.params.sessionId === 'local-test-session'));
  const stopped = fixture((msg, send) => send({id: msg.id, result: {stopReason: 'max_tokens'}}));
  await assert.rejects(requestLocalAntigravity(textRequest, stopped), /max_tokens/u);
});

test('the saved provider routes model listing, streamed text and visual analysis through the selected desktop bridge', async () => {
  const originalWindow = globalThis.window;
  const config = { enabled: true, provider: 'local_antigravity', baseUrl: '', apiKey: '', model: '', vision: true, temperature: 0, maxTokens: 100 };
  const requests = [];
  const deltas = [];
  let onChunk;
  globalThis.window = { lianhuaDesktop: {
    onModelResponseChunk(callback) { onChunk = callback; return () => { onChunk = undefined; }; },
    async requestLocalAntigravity(operation) {
      requests.push(operation);
      if (operation.kind === 'models') return { kind: 'models', models: ['gemini-test'] };
      if (operation.streamText) {
        onChunk({ requestId: 'old-request', chunk: 'ignored' });
        onChunk({ requestId: operation.requestId, chunk: '正文' });
      }
      return { kind: 'text', text: operation.images.length ? '{"name":"蓝色门"}' : '正文' };
    },
  } };
  try {
    const initial = createInitialState();
    const normalized = normalizeState({ ...initial, settings: { ...initial.settings, textApi: config, visionApi: config } });
    assert.equal(normalized.settings.textApi.provider, 'local_antigravity');
    assert.equal(normalized.settings.visionApi.provider, 'local_antigravity');
    assert.deepEqual(await fetchAvailableModels(config, true), ['gemini-test']);
    assert.equal(await requestTextModel(config, '导演规则', '现有故事', undefined, { onTextDelta: text => deltas.push(text) }), '正文');
    assert.deepEqual(deltas, ['正文']);
    assert.equal(onChunk, undefined);
    assert.deepEqual(await requestVisionAnalysis(config, 'location', image), { fields: { name: '蓝色门' } });
    assert.deepEqual(requests.map(operation => operation.kind), ['models', 'text', 'text']);
    assert.deepEqual(requests[2].images, [image]);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

const imageRequest = { kind: 'image', model: '', prompt: '一座蓝色门', images: [image], width: 1024, height: 1024 };

test('reports Google account verification instead of accepting the banner as text or reporting a missing image', async () => {
  const sessionId = 'local-test-session';
  for (const request of [textRequest, imageRequest]) {
    const harness = fixture((message, send) => {
      for (const text of ['\n⚠ Verification', ' Required\n']) {
        send({ method: 'session/update', params: {
          sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
        } });
      }
      send({ id: message.id, result: { stopReason: 'end_turn' } });
    }, { generateImage: request.kind === 'image', sessionId });
    await assert.rejects(requestLocalAntigravity(request, harness), (error) => {
      assert.match(error.message, /额外账号验证/u);
      const wrapped = "Error invoking remote method 'lianhua:local-antigravity': Error: " + error.message;
      assert.equal(formatUserFacingError(wrapped), error.message);
      return true;
    });
  }
});

test('grants ACP permission only to the requested image tool and references', t => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'lianhua-image-permission-'));
  t.after(() => fsFixtureCleanup(folder));
  const operation = prepareImageOperation(imageRequest, folder, folder);
  const args = JSON.parse(operation.prompt[0].text.split('\n')[1]);
  const options = [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }];
  assert.equal(operation.allowPermission({ toolCall: { title: 'Generate image', rawInput: args }, options }), 'once');
  assert.equal(operation.allowPermission({ toolCall: { title: 'run_command', rawInput: args }, options }), undefined);
  assert.equal(operation.allowPermission({ toolCall: { title: 'Generate image', rawInput: { ...args, ImagePaths: [] } }, options }), undefined);
});

function toolGeneration({ message, send, sessionId, content, change }) {
  const text = message.params.prompt[0].text;
  const args = JSON.parse(text.slice(text.indexOf('\n') + 1));
  assert.match(args.Prompt, /一座蓝色门/u);
  assert.equal(args.AspectRatio, '1:1');
  assert.equal(readFileSync(args.ImagePaths[0]).toString('base64'), samples.png);
  send({method: 'session/update', params: {sessionId, update: {
    sessionUpdate: 'tool_call', toolCallId: 'image', title: 'generate_image',
    status: 'in_progress', rawInput: change ? change(args) : args,
  }}});
  send({method: 'session/update', params: {sessionId, update: {
    sessionUpdate: 'tool_call_update', toolCallId: 'image', status: 'completed', content,
  }}});
  return args;
}

test('image generation uses the account tool, verifies reference paths and imports its inline image', async () => {
  const sessionId = 'c836b41a-e615-424d-83be-af0cb4abb195';
  const content = [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: samples.png } }];
  const completed = fixture((message, send) => {
    toolGeneration({ message, send, sessionId, content });
    send({id: message.id, result: {stopReason: 'end_turn'}});
  }, { generateImage: true, sessionId });
  assert.deepEqual(await requestLocalAntigravity({ ...imageRequest, model: 'gemini-4-hydrogen' }, completed), {kind: 'image', dataUrl: image});
  assert.ok(!completed.sent.some(message => message.method === 'session/set_config_option' || message.method === 'session/set_model'));
  const omitted = fixture((message, send) => {
    toolGeneration({ message, send, sessionId, content, change: args => ({ ...args, ImagePaths: [] }) });
    send({id: message.id, result: {stopReason: 'end_turn'}});
  }, { generateImage: true, sessionId });
  await assert.rejects(requestLocalAntigravity(imageRequest, omitted), /参考图/u);
});

test('prefers the full artifact of the current session over a preview and ignores files outside the session', async t => {
  const sessionId = '10c836b4-e615-424d-83be-af0cb4abb195';
  const brainRoot = mkdtempSync(path.join(os.tmpdir(), 'lianhua-image-fixture-'));
  t.after(() => fsFixtureCleanup(brainRoot));
  const artifacts = path.join(brainRoot, sessionId, 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  const content = [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: samples.png } }];
  const harness = fixture((message, send) => {
    const args = toolGeneration({ message, send, sessionId, content });
    writeFileSync(path.join(artifacts, args.ImageName + '_1.webp'), Buffer.from(samples.webp, 'base64'));
    writeFileSync(path.join(brainRoot, args.ImageName + '_2.png'), Buffer.from(samples.png, 'base64'));
    send({id: message.id, result: {stopReason: 'end_turn'}});
  }, { generateImage: true, sessionId });
  assert.equal((await requestLocalAntigravity(imageRequest, {...harness, brainRoot})).dataUrl, 'data:image/webp;base64,' + samples.webp);
  const foreign = fixture((message, send) => {
    const args = toolGeneration({ message, send, sessionId, content: [] });
    writeFileSync(path.join(brainRoot, args.ImageName + '.png'), Buffer.from(samples.png, 'base64'));
    send({id: message.id, result: {stopReason: 'end_turn'}});
  }, { generateImage: true, sessionId });
  await assert.rejects(requestLocalAntigravity(imageRequest, {...foreign, brainRoot}), /没有返回可读取的生图产物/u);
});

function fsFixtureCleanup(directory) {
  if (path.dirname(directory) === path.resolve(os.tmpdir())) rmSync(directory, { recursive: true, force: true });
}

test('the picture workbench uses the Antigravity backend with no address or API key', async () => {
  const originalWindow = globalThis.window;
  const config = { enabled: true, backend: 'local_antigravity', baseUrl: '', apiKey: '', model: '' };
  globalThis.window = { lianhuaDesktop: {
    async requestLocalAntigravity(request) {
      assert.equal(request.kind, 'image');
      assert.equal(request.model, '');
      assert.equal(request.prompt, '画一座门');
      assert.deepEqual(request.images, [image]);
      return {kind: 'image', dataUrl: image};
    },
  } };
  try {
    assert.equal((await requestImageModel(config, { prompt: '画一座门', referenceImages: [image] })).dataUrl, image);
    assert.equal((await requestImageModel({ ...config, model: 'gemini-4-hydrogen' }, {
      prompt: '画一座门', referenceImages: [image],
    })).dataUrl, image);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('old Antigravity picture profiles and labels do not treat the agent as the image model', () => {
  const initial = createInitialState();
  const model = 'gemini-4-hydrogen';
  const imageApi = { ...initial.settings.imageApi, enabled: true, backend: 'local_antigravity', model };
  const profile = { ...initial.settings.imageApiProfiles[0], ...imageApi };
  const normalized = normalizeState({ ...initial, settings: {
    ...initial.settings,
    textApi: { ...initial.settings.textApi, provider: 'local_antigravity', model },
    imageApi, imageApiProfiles: [profile],
  } });
  assert.equal(normalized.settings.imageApi.model, '');
  assert.equal(normalized.settings.imageApiProfiles[0].model, '');
  assert.equal(normalized.settings.textApi.model, model);
  assert.equal(imageApiChoiceLabel(imageApi), '本机 Antigravity · 内置生图工具');
});
