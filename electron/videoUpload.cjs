const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { resolveManagedSource, resolveMediaBinary } = require('./videoWorkbench.cjs');

const LIMIT = 90 * 1024 ** 2;
const run = (tool, args, signal) => execFile(tool.path, args, {
  windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 1024 * 1024, signal,
});

async function prepareVideoUpload(options, request, signal) {
  const source = await resolveManagedSource(options.assetRoot, request);
  const { start = 0, seconds } = request;
  const clipped = seconds !== undefined;
  if (!clipped && source.stat.size <= LIMIT) return null;
  if (clipped && (!Number.isFinite(start) || start < 0 || !Number.isFinite(seconds) || seconds <= 0))
    throw Error('请设置有效的参考片起点和片段时长。');
  const probe = resolveMediaBinary('ffprobe', options);
  const encoder = resolveMediaBinary('ffmpeg', options);
  if (!probe || !encoder) throw Error('缺少 FFmpeg 或 FFprobe，请使用随莲华提供的媒体工具。');
  const input = ['-v','error','-protocol_whitelist','file,pipe','-f',source.format];
  const {stdout} = await run(probe, [...input,'-show_entries','format=duration:stream=codec_type','-of','json',source.path],signal);
  const info = JSON.parse(stdout);
  const total = Number(info.format?.duration);
  if (!Number.isFinite(total) || total <= start) throw Error('截取起点超出原片或无法读取视频时长。');
  const length = clipped ? Math.min(seconds,total-start) : total;
  if (source.stat.size <= LIMIT && start === 0 && length >= total - 0.001) return null;
  const audio = info.streams.some(stream=>stream.codec_type==='audio');
  // Allow for AAC, the MP4 index and peak-rate buffer. Keep source resolution and frame cadence.
  const kbps = Math.min(24000,Math.floor(LIMIT * 8 * .94 / (length+1) / 1000) - (audio ? 128 : 0));
  if (kbps < 100) throw Error('原片过长，请在智能处理里选取需要的片段。');
  const dir = await fs.mkdtemp(path.join(options.tempRoot,'motion-'));
  const out = path.join(dir,'reference.mp4');
  try {
    await run(encoder,['-nostdin',...input,'-ss',String(start),'-i',source.path,'-t',String(length),
      '-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1',
      '-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-threads','4','-preset','veryfast',
      '-pix_fmt','yuv420p','-crf','18','-maxrate',kbps+'k','-bufsize',kbps+'k',
      '-c:a','aac','-b:a','112k','-movflags','+faststart',out],signal);
    const size = (await fs.stat(out)).size;
    if (size > LIMIT || size < 512) throw Error('参考片无法在 90 MiB 内完整导出，请缩短截取时长。');
    return {dataUrl:'data:video/mp4;base64,'+await fs.readFile(out,'base64'),sizeBytes:size,durationSec:length};
  } finally {
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
module.exports = {prepareVideoUpload};
