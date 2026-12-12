const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { decodeReferenceImageDataUrl } = require('./imageReferenceTransport.cjs');
const { prepareImageOperation, validateImageRequest } = require('./antigravityImage.cjs');

const agentName = 'lianhua-response';
const agent = (image) => [
  '---', 'name: ' + agentName, 'description: Returns the requested text or analyzes supplied images.',
  'mainAgent: true', 'subagent: false', image ? 'tools: [generate_image]' : 'tools: []', 'commandExecutionPolicy: "off"',
  'inheritMcp: false', 'inheritCustomizations: false', '---',
  image ? 'Use the built-in generate_image tool only once per request, with the exact image name and reference paths provided. The desired pixels are determined by the image tool.'
    : 'Respond directly to the request. Only use facts from the prompt and explicitly supplied images.',
].join('\n');
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 48 * 1024 * 1024;
const cancelled = () => new DOMException('操作已取消', 'AbortError');

function launchAntigravity(cwd) {
  const executable = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const installed = process.platform === 'win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA, 'agy', 'bin', executable) : '';
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.AGY_ADC_AUTH;
  return spawn(installed && fs.existsSync(installed) ? installed : executable, [
    'acp', '--agent', agentName, '--include-default-customizations=false', '--disable-telemetry=true',
    '--log-file', path.join(cwd, 'antigravity.log'),
  ], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
}

function promptContent(request) {
  if (typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > 4_000_000
    || typeof request.system !== 'string' || request.system.length > 4_000_000) {
    throw new Error('本机 Antigravity 的提示词为空或过长。');
  }
  if (!Array.isArray(request.images) || request.images.length > 24) throw new Error('本机 Antigravity 最多接收 24 张参考图。');
  let bytes = 0;
  const images = request.images.map(image => {
    if (typeof image !== 'string' || image.length > MAX_RESPONSE_BYTES) throw new Error('Antigravity 参考图数据无效或过大。');
    const { mimeType, bytes: buffer } = decodeReferenceImageDataUrl(image, MAX_IMAGE_BYTES);
    bytes += buffer.length;
    if (bytes > 96 * 1024 * 1024) throw new Error('Antigravity 参考图合计超过 96 MB。');
    return { type: 'image', data: buffer.toString('base64'), mimeType };
  });
  return [{ type: 'text', text: request.prompt }, ...images];
}

function responseError(method, error) {
  if (error.code === -32000 && /auth|sign.in|login/iu.test(String(error.message))) {
    return new Error('本机 Antigravity 未登录，请先运行 agy acp --login 完成 Google 登录。');
  }
  if (method === 'session/set_config_option' || method === 'session/set_model') {
    return new Error('本机 Antigravity 无法切换到这个模型，请重新获取模型列表。');
  }
  return new Error(`本机 Antigravity 请求失败（状态码：${Number(error.code) || '未返回'}）。`);
}

function connect(child, onUpdate, allowPermission) {
  const pending = new Map();
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let closed = false;
  let error;
  let nextId = 0;
  let bytes = 0;
  const reject = (reason) => {
    if (error) return;
    error = reason;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  const exited = new Promise(resolve => child.once('close', () => {
    closed = true;
    reject(new Error('本机 Antigravity CLI 提前退出。'));
    resolve();
  }));
  child.once('error', (reason) => reject(new Error(reason.code === 'ENOENT'
    ? '未找到本机 Antigravity CLI，请安装 Google 官方 agy。' : '无法启动本机 Antigravity CLI。')));
  child.stdin.on('error', () => reject(new Error('本机 Antigravity CLI 已断开连接。')));
  const send = (message) => {
    if (!closed && !child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  };
  child.stdout.on('data', (buffer) => {
    bytes += buffer.length;
    if (bytes > MAX_RESPONSE_BYTES) reject(new Error('本机 Antigravity 的响应超过大小限制。'));
  });
  lines.on('line', (line) => {
    if (error || !line.trim()) return;
    let message;
    try { message = JSON.parse(line); }
    catch { reject(new Error('本机 Antigravity 返回了无效的 ACP 响应。')); return; }
    if (message?.method && message.id !== undefined) {
      if (message.method === 'session/request_permission') {
        const optionId = allowPermission?.(message.params || {});
        send({ id: message.id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } });
      } else {
        send({ id: message.id, error: { code: -32601, message: 'Client tools are unavailable' } });
      }
    } else if (message?.method === 'session/update') {
      onUpdate(message.params);
    } else if (pending.has(message?.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(responseError(item.method, message.error));
      else item.resolve(message.result);
    }
  });
  return {
    send, reject,
    call(method, params) {
      if (error) return Promise.reject(error);
      const id = ++nextId;
      return new Promise((resolve, rejectCall) => {
        pending.set(id, { method, resolve, reject: rejectCall });
        send({ id, method, params });
      });
    },
    async stop() {
      if (!closed) {
        child.stdin.end();
        const timer = setTimeout(() => child.kill(), 800);
        try { await exited; } finally { clearTimeout(timer); }
      }
      lines.close();
    },
  };
}

function modelOptions(session) {
  const option = session.configOptions?.find(item => item.category === 'model');
  const values = option?.options?.flatMap(item => Array.isArray(item.options) ? item.options.map(value => value.value) : [item.value])
    ?? session.models?.availableModels?.map(item => item.modelId) ?? [];
  return { option, ids: [...new Set(values.filter(value => typeof value === 'string' && value))] };
}

async function requestLocalAntigravity(request, { signal, onTextDelta, launch = launchAntigravity,
  brainRoot = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain') } = {}) {
  if (signal?.aborted) throw cancelled();
  if (request?.kind !== 'models' && request?.kind !== 'text' && request?.kind !== 'image') throw new Error('本机 Antigravity 不支持该操作。');
  if (request.kind === 'image') validateImageRequest(request);
  const content = request.kind === 'text' ? promptContent(request) : undefined;
  const parent = path.resolve(os.tmpdir());
  const cwd = fs.mkdtempSync(path.join(parent, 'lianhua-antigravity-'));
  let client;
  let sessionId;
  let supportsClose;
  let text = '';
  const abort = () => {
    if (sessionId) client.send({ method: 'session/cancel', params: { sessionId } });
    client.reject(cancelled());
  };
  let timeout;
  try {
    const agents = path.join(cwd, '.agents', 'agents');
    fs.mkdirSync(agents, { recursive: true });
    fs.writeFileSync(path.join(agents, agentName + '.md'), agent(request.kind === 'image'), { flag: 'wx' });
    const image = request.kind === 'image' ? prepareImageOperation(request, cwd, brainRoot) : undefined;
    client = connect(launch(cwd), ({ sessionId: id, update } = {}) => {
      if (!sessionId || id !== sessionId) return;
      image?.observe(update);
      if (update?.sessionUpdate !== 'agent_message_chunk'
        || update.content?.type !== 'text' || typeof update.content.text !== 'string') return;
      text += update.content.text;
      try { onTextDelta?.(update.content.text); } catch { /* UI observers do not affect the result. */ }
    }, image?.allowPermission);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    timeout = setTimeout(() => client.reject(new Error('等待本机 Antigravity 响应超时。')), 5 * 60_000);
    const initialized = await client.call('initialize', { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: 'lianhua-video-director', version: '1.0.0' } });
    const capabilities = initialized?.agentCapabilities;
    if (initialized?.protocolVersion !== 1) throw new Error('本机 Antigravity 的 ACP 协议不兼容，请更新 agy。');
    if ((request.vision || (request.kind === 'text' && request.images?.length)) && !capabilities?.promptCapabilities?.image) {
      throw new Error('当前本机 Antigravity 不支持图片输入，请更新 agy。');
    }
    const schema = request.outputSchema ? '\n\n仅返回符合以下 JSON Schema 的单个 JSON 对象。\n' + JSON.stringify(request.outputSchema) : '';
    const system = request.kind === 'text' ? request.system + schema : '';
    if (system && !capabilities?._meta?.antigravity?.systemPrompt?.append) {
      throw new Error('本机 Antigravity 无法接收系统提示词，请更新 agy。');
    }
    supportsClose = Boolean(capabilities?.sessionCapabilities?.close);
    const session = await client.call('session/new', { cwd, mcpServers: [],
      ...(system ? { _meta: { antigravity: { systemPrompt: { append: system } } } } : {}),
    });
    sessionId = session?.sessionId;
    if (!sessionId) throw new Error('本机 Antigravity 未建立 ACP 会话。');
    const { option, ids } = modelOptions(session);
    if (request.kind === 'models') {
      if (!ids.length) throw new Error('本机 Antigravity 没有返回可用模型。');
      return { kind: 'models', models: ids };
    }
    const selectedModel = request.kind === 'text' && typeof request.model === 'string' ? request.model.trim() : '';
    if (selectedModel && selectedModel !== (option?.currentValue ?? session.models?.currentModelId)) {
      if (!ids.includes(selectedModel)) throw new Error('所填模型不在当前 Antigravity 列表中，请重新获取模型或留空使用默认模型。');
      if (option) await client.call('session/set_config_option', { sessionId, configId: option.id, value: selectedModel });
      else await client.call('session/set_model', { sessionId, modelId: selectedModel });
    }
    const result = await client.call('session/prompt', { sessionId, prompt: image?.prompt ?? content });
    if (/^⚠\uFE0F?\s*Verification Required$/iu.test(text.trim())) {
      throw new Error('本机 Antigravity 需要完成 Google 登录后的额外账号验证，请在官方验证页面完成后重试。');
    }
    if (result?.stopReason !== 'end_turn') throw new Error(`本机 Antigravity 未正常完成（${result?.stopReason || 'unknown'}）。`);
    if (image) return { kind: 'image', dataUrl: image.output(sessionId) };
    if (!text.trim()) throw new Error('本机 Antigravity 没有返回正文。');
    return { kind: 'text', text };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
    if (client) {
      if (supportsClose && sessionId && !signal?.aborted) client.send({ id: 0, method: 'session/close', params: { sessionId } });
      await client.stop();
    }
    if (path.dirname(cwd) === parent) fs.rmSync(cwd, { recursive: true, force: true });
  }
}

module.exports = { requestLocalAntigravity };
