const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { decodeReferenceImageDataUrl, readManagedImageDataUrl } = require('./imageReferenceTransport.cjs');

const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_INPUT_IMAGE_BYTES = 96 * 1024 * 1024;
const MAX_MESSAGE_CHARS = 48 * 1024 * 1024;

function installedCodex() {
  if (process.platform !== 'win32') throw new Error('本机 Codex 当前支持 Windows 桌面版。');
  const bin = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
  if (bin && fs.existsSync(bin)) {
    const binaries = fs.readdirSync(bin)
      .map(name => path.join(bin, name, 'codex.exe')).filter(file => fs.existsSync(file));
    binaries.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (binaries.length) return binaries[0];
  }
  const npmRoot = process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex');
  if (npmRoot) {
    const target = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
    const binary = path.join(npmRoot, 'node_modules', '@openai', 'codex-win32-' + process.arch,
      'vendor', target + '-pc-windows-msvc', 'bin', 'codex.exe');
    if (fs.existsSync(binary)) return binary;
  }
  return 'codex.exe';
}

function launchCodex(cwd, kind) {
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  delete env.OPENAI_BASE_URL;
  delete env.CODEX_API_KEY;
  // Starting from Codex itself must not attach the new session to its tools or chat.
  delete env.CODEX_APP_RUNTIME_CLI_PATH;
  delete env.CODEX_APP_TOOLS_PIPE_PATH;
  delete env.CODEX_THREAD_ID;
  delete env.CODEX_SESSION_ID;
  delete env.CODEX_TOOL_CALL_ID;
  delete env.CODEX_INTERNAL_ORIGINATOR_OVERRIDE;
  const disabledFeatures = [
    'shell_tool', 'unified_exec', 'plugins', 'remote_plugin', 'hooks', 'view_image',
    'multi_agent', 'multi_agent_v2', 'shell_snapshot', 'apps', 'code_mode', 'code_mode_only', 'memories',
  ];
  const args = [
    'app-server', '--listen', 'stdio://',
    ...disabledFeatures.flatMap(feature => ['-c', 'features.' + feature + '=false']),
    '-c', 'features.image_generation=' + (kind === 'image' || kind === 'imageCapability'),
    '-c', 'skills.include_instructions=false', '-c', 'cloud.skills.enabled=false',
    '-c', 'notify=[]', '-c', 'otel.log_user_prompt=false',
    '-c', 'web_search="disabled"', '-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"',
  ];
  return spawn(installedCodex(), args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
}

function makeInput(request, cwd) {
  const { kind, prompt, images } = request;
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4_000_000) {
    throw new Error('本机 Codex 提示词为空或超出大小限制。');
  }
  if (!Array.isArray(images) || images.length > 24) throw new Error('本机 Codex 最多接收 24 张参考图。');
  if (kind === 'image' && ![request.width, request.height].every(size => Number.isSafeInteger(size) && size >= 64 && size <= 16_384)) {
    throw new Error('本机 Codex 的图片宽高必须在 64 至 16384 像素之间。');
  }
  const input = [{
    type: 'text', text_elements: [],
    text: kind === 'image' ? [
      '使用内置 image_gen 实际生成一张图片，使用 PNG 输出。以下参考图作为真实图像输入。',
      '请求画布：' + request.width + ' × ' + request.height + ' 像素。',
      prompt,
    ].join('\n\n') : prompt,
  }];
  let bytes = 0;
  for (const [index, image] of images.entries()) {
    if (typeof image !== 'string' || image.length > MAX_MESSAGE_CHARS) throw new Error('本机 Codex 参考图数据无效或过大。');
    const decoded = decodeReferenceImageDataUrl(image, MAX_IMAGE_BYTES);
    bytes += decoded.bytes.length;
    if (bytes > MAX_INPUT_IMAGE_BYTES) throw new Error('本机 Codex 参考图合计超过 96 MB。');
    const file = path.join(cwd, 'reference-' + (index + 1) + decoded.extension);
    fs.writeFileSync(file, decoded.bytes, { flag: 'wx' });
    input.push({ type: 'localImage', path: file, ...(request.imageDetail === 'high' || request.imageDetail === 'low' ? { detail: request.imageDetail } : {}) });
  }
  return input;
}

function readGeneratedImage(item, generatedRoot) {
  if (item?.status === 'completed') {
    if (typeof item.savedPath === 'string' && path.isAbsolute(item.savedPath)) {
      const result = readManagedImageDataUrl({
        assetRoot: generatedRoot,
        relativePath: path.relative(generatedRoot, item.savedPath),
        maxBytes: MAX_IMAGE_BYTES,
      });
      return { kind: 'image', dataUrl: result.dataUrl };
    }
    if (typeof item.result === 'string' && item.result.trim()) {
      const dataUrl = item.result.startsWith('data:') ? item.result : 'data:image/png;base64,' + item.result;
      const decoded = decodeReferenceImageDataUrl(dataUrl, MAX_IMAGE_BYTES);
      return { kind: 'image', dataUrl: 'data:' + decoded.mimeType + ';base64,' + decoded.bytes.toString('base64') };
    }
  }
  if (item?.failure?.type === 'usageLimitExceeded') throw new Error('当前 ChatGPT 登录的 Codex 生图额度已用完。');
  if (item?.status === 'failed') throw new Error('本机 Codex 的生图工具返回失败。');
  if (!item) throw new Error('本机 Codex 没有返回生图工具结果，文字回复不会作为图片保存。');
  if (item.fileId) throw new Error('Codex 仅返回文件标识，缺少可读取的图片数据或本机保存路径。');
  throw new Error('本机 Codex 未返回可读取的生成图。');
}

function codexUsage(usage) {
  if (![usage?.inputTokens, usage?.outputTokens, usage?.totalTokens].every(Number.isSafeInteger)) return undefined;
  return {
    prompt_tokens: usage.inputTokens, completion_tokens: usage.outputTokens, total_tokens: usage.totalTokens,
    ...(Number.isSafeInteger(usage.cachedInputTokens) ? { prompt_tokens_details: { cached_tokens: usage.cachedInputTokens } } : {}),
  };
}

// Only surface known error categories. Raw upstream messages can contain user inputs.
function turnFailure(turn, image) {
  if (turn?.status === 'interrupted') return new Error('本机 Codex 任务已中断。');
  const info = turn?.error?.codexErrorInfo;
  const code = typeof info === 'string' ? info : Object.keys(info || {})[0];
  const status = info?.[code]?.httpStatusCode;
  const message = String(turn?.error?.message || '');
  if (code === 'modelNotFound' || /model_not_found|model_not_in_accessible_catalog|model is not supported|unsupported model/i.test(message)) {
    return new Error(image ? '当前 ChatGPT 账号不支持本次生图会话模型，请重新检测生图能力。' : '当前 ChatGPT 登录无法使用所选 Codex 模型，请重新获取模型列表。');
  }
  if (status === 401 || code === 'unauthorized') return new Error('本机 Codex 登录已失效，请重新登录。');
  if (code === 'usageLimitExceeded' || code === 'sessionBudgetExceeded') return new Error('当前 Codex 可用额度已用完。');
  if (status === 429 || code === 'rateLimitExceeded') return new Error('Codex 请求受到频率限制，请稍后再试。');
  if (code === 'contextWindowExceeded') return new Error('Codex 输入超过上下文上限，请缩短提示词或减少参考图。');
  if (code === 'misalignmentPolicyViolation') return new Error('Codex 服务拒绝了本次内容请求。');
  if (code === 'badRequest') return new Error('Codex 未接受请求参数，请检查输入和客户端版本。');
  if (Number.isInteger(status)) return new Error('Codex 服务请求失败（HTTP '+status+'）。');
  if (/^responseStream|^httpConnection|^responseTooMany/.test(code)) return new Error('本机 Codex 与服务端的连接异常或中断。');
  if (code === 'serverOverloaded' || code === 'internalServerError') return new Error('Codex 服务暂时不可用。');
  return new Error('本机 Codex 未完成本次任务，服务未提供可识别的错误类别。');
}

function session(request, { cwd, generatedRoot, input, signal, launch }) {
  signal?.throwIfAborted();
  const processHandle = launch(cwd, request.kind);
  const lines = createInterface({ input: processHandle.stdout, crlfDelay: Infinity });
  const closed = new Promise(resolve => processHandle.once('close', resolve));
  return new Promise((resolve, reject) => {
    let finished = false;
    let threadId;
    let turnId;
    let text = '';
    let generated;
    let usage;
    let modelRequestId = 4;
    const imageSession = request.kind === 'image' || request.kind === 'imageCapability';
    let disabledMcpServers;
    const models = new Map();
    const respond = (method, params, id) => processHandle.stdin.write(JSON.stringify({
      ...(id !== undefined ? { id } : {}), method, ...(params !== undefined ? { params } : {}),
    }) + '\n');
    const complete = async (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      lines.close();
      processHandle.kill();
      await closed;
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => {
      if (threadId && turnId) respond('turn/interrupt', { threadId, turnId }, 999);
      void complete(signal.reason);
    };
    const timeout = setTimeout(() => {
      void complete(new Error('本机 Codex 请求超时，已结束本次会话。'));
    }, request.kind === 'models' || request.kind === 'imageCapability' ? 30_000 : 300_000);

    const startThread = model => {
      respond('thread/start', {
        model, modelProvider: 'openai', cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
        config: { mcp_servers: disabledMcpServers },
        baseInstructions: imageSession
          ? 'You generate one image for the user using the built-in image generation tool. Use only the supplied prompt and images.'
          : 'You answer the requested text or visual analysis task directly. Use only the supplied content and return the requested format.',
        ...(request.kind === 'text' && request.system ? { developerInstructions: request.system } : {}),
      }, 20);
    };
    const receiveItem = item => {
      if (item?.type === 'agentMessage' && item.phase !== 'commentary' && typeof item.text === 'string') text = item.text.trim();
      if (item?.type === 'imageGeneration' && (item.status === 'completed' || !generated)) generated = item;
    };
    const handleLine = line => {
      if (finished) return;
      if (line.length > MAX_MESSAGE_CHARS) throw new Error('本机 Codex 响应超过大小限制。');
      let message;
      try { message = JSON.parse(line); } catch { throw new Error('本机 Codex 返回了无效的 JSON-RPC 消息。'); }
      const { id, result, error, method, params } = message;
      if (method && id !== undefined) {
        // No renderer interaction or shell permissions are granted to generated prompts.
        processHandle.stdin.write(JSON.stringify({ id, error: { code: -32601, message: 'Interactive request unavailable' } }) + '\n');
        return;
      }
      if (id === 30 && request.kind === 'imageCapability') {
        if (error && error.code !== -32601) throw new Error('本机 Codex 生图能力查询失败，请检查 CLI 版本及登录状态。');
        if (result?.imageGeneration === true) respond('model/list', { limit: 100 }, modelRequestId);
        else void complete(null, { kind: 'imageCapability', supported: result?.imageGeneration === false ? false : null });
        return;
      }
      if (error && id !== undefined) throw new Error('本机 Codex 无法完成请求，请检查 CLI 登录、模型和网络。');
      if (id === 1) {
        respond('initialized');
        respond('config/read', { cwd, includeLayers: false }, 2);
      } else if (id === 2) {
        const config = result?.config;
        if (!config || typeof config !== 'object') throw new Error('无法读取本机 Codex 的会话配置。');
        // ChatGPT login and its inputs should stay on the official service.
        const official = [config.openai_base_url, config.chatgpt_base_url].every(value => !value
          || /^https:\/\/(?:api\.openai\.com|chatgpt\.com)(?:\/[^?#]*)?$/u.test(value));
        if (!official) throw new Error('本机 Codex 使用 ChatGPT 登录，当前 CLI 设置包含自定义 OpenAI 服务地址。');
        // An empty table merges with the user's config, so override each server.
        disabledMcpServers = Object.fromEntries(Object.keys(config.mcp_servers || {}).map(name => [name, { enabled: false }]));
        respond('account/read', { refreshToken: false }, 3);
      } else if (id === 3) {
        if (result?.account?.type !== 'chatgpt') throw new Error('请先在本机运行 codex login，并使用 ChatGPT 账号登录。');
        if (request.kind === 'imageCapability') {
          respond('modelProvider/capabilities/read', {}, 30);
          return;
        }
        // Select the orchestration model from the ChatGPT catalog. Never inherit
        // a custom CLI model or treat a saved image profile as a model override.
        const model = !imageSession && typeof request.model === 'string' ? request.model.trim() : '';
        if (request.kind !== 'models' && model && model !== 'auto') startThread(model);
        else respond('model/list', { limit: 100 }, modelRequestId);
      } else if (id === modelRequestId) {
        const needsImages = imageSession || request.vision === true || Boolean(request.images?.length);
        for (const model of result?.data || []) {
          if (!model.hidden && typeof model.model === 'string' && model.model && model.model !== 'auto' && (!needsImages || model.inputModalities?.includes('image'))) {
            models.set(model.model, model.isDefault === true);
          }
        }
        if (result?.nextCursor && modelRequestId < 12) {
          respond('model/list', { cursor: result.nextCursor, limit: 100 }, ++modelRequestId);
        } else if (request.kind === 'models') {
          void complete(null, { kind: 'models', models: [...models.keys()] });
        } else {
          const preferred = [...models].find(([, isDefault]) => isDefault)?.[0] || models.keys().next().value;
          if (!preferred) throw new Error(imageSession ? '本机 Codex 没有返回支持图片输入的可用会话模型，请检查 ChatGPT 登录及模型目录。' : '本机 Codex 未返回适用模型，请手动选择已开通的模型。');
          startThread(preferred);
        }
      } else if (id === 20) {
        if (result?.sandbox?.type !== 'readOnly' || result.approvalPolicy !== 'never') {
          throw new Error('本机 Codex 未能以只读模式启动会话。');
        }
        threadId = result?.thread?.id;
        if (!threadId) throw new Error('本机 Codex 未返回新会话。');
        if (request.kind === 'imageCapability') {
          void complete(null, { kind: 'imageCapability', supported: true });
          return;
        }
        respond('turn/start', {
          threadId, input,
          ...(request.kind === 'text' && request.outputSchema ? { outputSchema: request.outputSchema } : {}),
        }, 21);
      } else if (id === 21) {
        turnId = result?.turn?.id || turnId;
      } else if (params?.threadId === threadId && threadId) {
        if (method === 'turn/started') turnId = params.turn?.id;
        if (method === 'item/completed') receiveItem(params.item);
        if (method === 'thread/tokenUsage/updated') usage = codexUsage(params.tokenUsage?.total);
        if (method === 'turn/completed') {
          if (params.turn?.status !== 'completed') {
            if (generated?.failure?.type === 'usageLimitExceeded') throw new Error('当前 ChatGPT 登录的 Codex 生图额度已用完。');
            throw turnFailure(params.turn, imageSession);
          }
          for (const item of params.turn.items || []) receiveItem(item);
          if (request.kind === 'image') void complete(null, readGeneratedImage(generated, generatedRoot));
          else if (!text) throw new Error('本机 Codex 已结束，但没有返回最终正文。');
          else void complete(null, { kind: 'text', text, ...(usage ? { usage } : {}) });
        }
      }
    };

    lines.on('line', line => {
      try { handleLine(line); } catch (error) { void complete(error); }
    });
    processHandle.stdin.on('error', () => void complete(new Error('无法向本机 Codex 写入请求。')));
    processHandle.once('error', error => void complete(new Error(error.code === 'ENOENT'
      ? '未找到 Codex CLI，请安装并运行 codex login。' : '无法启动本机 Codex。')));
    processHandle.once('close', () => void complete(new Error('本机 Codex 在返回结果前退出。')));
    signal?.addEventListener('abort', abort, { once: true });
    respond('initialize', { clientInfo: { name: 'lianhua', title: '莲华视频导演台', version: '1' } }, 1);
  });
}

async function requestLocalCodex(request, {
  signal, launch = launchCodex, generatedRoot = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images'),
} = {}) {
  if (!['text', 'image', 'models', 'imageCapability'].includes(request?.kind)) throw new Error('本机 Codex 请求类型无效。');
  signal?.throwIfAborted();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lianhua-codex-'));
  try {
    const input = request.kind === 'models' || request.kind === 'imageCapability' ? undefined : makeInput(request, cwd);
    return await session(request, { cwd, generatedRoot, input, signal, launch });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 2 });
  }
}

module.exports = { requestLocalCodex, installedCodex, launchCodex };
