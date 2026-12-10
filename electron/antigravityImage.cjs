const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { decodeReferenceImageDataUrl, readManagedImageDataUrl } = require('./imageReferenceTransport.cjs');

const ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'];
const RASTER = /\.(?:png|jpe?g|webp)$/iu;
const SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const sizeLimit = 32 * 1024 * 1024;

function preferredAspect(width, height) {
  const ratio = width / height;
  const distance = (aspect) => {
    const [w, h] = aspect.split(':').map(Number);
    return Math.abs(Math.log(ratio / (w / h)));
  };
  return ASPECTS.reduce((best, aspect) => distance(aspect) < distance(best) ? aspect : best);
}

const validateImageRequest = (request) => {
  if (typeof request.prompt !== 'string' || !request.prompt.trim() || request.prompt.length > 4_000_000) {
    throw new Error('本机 Antigravity 的生图提示词为空或过长。');
  }
  if (!Array.isArray(request.images) || request.images.length > 3) {
    throw new Error('本机 Antigravity 生图最多接收 3 张参考图。');
  }
  if (![request.width, request.height].every(size => Number.isSafeInteger(size) && size >= 64 && size <= 16_384)) {
    throw new Error('本机 Antigravity 的请求宽高必须为 64 至 16384 像素。');
  }
};

function findRaster(brainRoot, sessionId, imageName) {
  if (!SESSION_ID.test(sessionId || '')) return undefined;
  const sessionRoot = path.join(brainRoot, sessionId);
  if (!fs.lstatSync(sessionRoot, { throwIfNoEntry: false })?.isDirectory()) return undefined;
  const folders = [sessionRoot, path.join(sessionRoot, 'artifacts')];
  for (const folder of folders) {
    if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) continue;
    const entry = fs.readdirSync(folder, { withFileTypes: true }).find(file =>
      file.isFile() && (file.name.toLowerCase().startsWith(imageName + '_') || file.name.toLowerCase().replace(RASTER, '') === imageName)
      && RASTER.test(file.name),
    );
    if (!entry) continue;
    return readManagedImageDataUrl({
      assetRoot: brainRoot, relativePath: path.relative(brainRoot, path.join(folder, entry.name)), maxBytes: sizeLimit,
    }).dataUrl;
  }
  return undefined;
}

const isImageTool = (call) => {
  const label = call?._meta?.antigravity?.toolName || call?.toolName || call?.title;
  return typeof label === 'string' && /^(?:generate[_ ]image\b|generat(?:e|ing) (?:an? )?image\b)/iu.test(label);
};
const samePath = (left, right) => {
  if (typeof left !== 'string' || !path.isAbsolute(left)) return false;
  return process.platform === 'win32'
    ? path.normalize(left).toLowerCase() === right.toLowerCase()
    : path.normalize(left) === right;
};

function prepareImageOperation(request, cwd, brainRoot) {
  const imageName = 'lianhua_' + randomUUID().replace(/-/gu, '');
  const references = request.images.map((image, index) => {
    const { bytes, extension } = decodeReferenceImageDataUrl(image, sizeLimit);
    const reference = path.join(cwd, 'reference-' + (index + 1) + extension);
    fs.writeFileSync(reference, bytes, { flag: 'wx' });
    return reference;
  });
  const args = {
    Prompt: request.prompt,
    ImageName: imageName,
    ...(references.length ? { ImagePaths: references } : {}),
    AspectRatio: preferredAspect(request.width, request.height),
  };
  const calls = new Map();
  const matchesReferences = (input) => {
    const paths = input?.ImagePaths ?? [];
    return Array.isArray(paths) && paths.length === references.length
      && references.every((reference, index) => samePath(paths[index], reference));
  };
  return {
    prompt: [{ type: 'text', text: '调用内置 generate_image 一次，按以下工具参数生成真实图片并保存产物。\n' + JSON.stringify(args) }],
    allowPermission(request) {
      const call = request.toolCall;
      if (!isImageTool(call) || call.rawInput?.ImageName !== imageName || !matchesReferences(call.rawInput)) return undefined;
      return request.options?.find(option => option.kind === 'allow_once')?.optionId;
    },
    observe(update) {
      if ((update?.sessionUpdate !== 'tool_call' && update?.sessionUpdate !== 'tool_call_update')
        || typeof update.toolCallId !== 'string') return;
      const known = calls.get(update.toolCallId);
      if (known || isImageTool(update) || update.rawInput?.ImageName === imageName) {
        calls.set(update.toolCallId, { ...known, ...update });
      }
    },
    output(sessionId) {
      const completed = [...calls.values()].find(call => call.status === 'completed');
      if (references.length && !matchesReferences(completed?.rawInput)) {
        throw new Error('本机 Antigravity 未确认使用本次参考图，图片没有导入。');
      }
      const raster = findRaster(brainRoot, sessionId, imageName);
      if (raster) return raster;
      const image = completed?.content?.find(part =>
        part.type === 'content' && part.content?.type === 'image' && typeof part.content.data === 'string',
      )?.content;
      if (!image) throw new Error('本机 Antigravity 没有返回可读取的生图产物。请检查当前账号是否开放生图工具。');
      const { bytes, mimeType } = decodeReferenceImageDataUrl('data:' + image.mimeType + ';base64,' + image.data, sizeLimit);
      return 'data:' + mimeType + ';base64,' + bytes.toString('base64');
    },
  };
}

module.exports = { prepareImageOperation, validateImageRequest };
