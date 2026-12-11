const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');
const { resolveMediaBinary } = require('./videoWorkbench.cjs');

const formats = { '.mp4': 'mov', '.m4v': 'mov', '.mov': 'mov', '.mkv': 'matroska', '.webm': 'matroska' };
const qualityOptions = { high: ['18', 'medium'], standard: ['21', 'fast'], balanced: ['21', 'fast'], fast: ['23', 'veryfast'] };
const sampleRate = 48000;
const mediaError = (code, message) => Object.assign(new Error(message), { code });
const unsupported = (message) => mediaError('UNSUPPORTED_MEDIA', message);
const cancelled = () => Object.assign(new Error('镜头媒体处理已取消'), { name: 'AbortError' });
const assertActive = (signal) => { if (signal?.aborted) throw cancelled(); };
const seconds = (microseconds) => (microseconds / 1000000).toFixed(6);
const microseconds = (value) => Math.round(Number(value) * 1000000);
const rational = (value) => {
  const [numerator, denominator] = String(value).split('/').map(Number);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator <= 0 || denominator <= 0) return null;
  return { numerator, denominator, ratio: numerator / denominator };
};

const ffmpegArgs = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-xerror', '-n',
  '-filter_threads', '2', '-filter_complex_threads', '2', '-stats_period', '0.25'];
const ffprobeArgs = ['-hide_banner', '-v', 'error', '-protocol_whitelist', 'file'];
const formatFor = (inputPath) => {
  const format = formats[path.extname(inputPath).toLowerCase()];
  if (!format) throw unsupported('镜头工坊支持 MP4、MOV、M4V、MKV 和 WebM 本地视频');
  return format;
};
const inputArgs = (inputPath) => ['-protocol_whitelist', 'file', '-f', formatFor(inputPath), '-i', inputPath];

function run(binary, args, { signal, onLine, cwd, errorCode = 'EXPORT_FAILED' } = {}) {
  assertActive(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const decoder = new StringDecoder('utf8');
    let output = '';
    let stderr = '';
    let failure;
    const stop = () => { if (!child.killed) child.kill('SIGKILL'); };
    const consume = (text) => {
      output += text;
      if (onLine) {
        const lines = output.split('\n');
        output = lines.pop();
        for (const line of lines) if (line.trim()) onLine(line.trim());
      }
      if (output.length > 4 * 1024 * 1024) throw mediaError(errorCode, '本地媒体工具返回内容过大');
    };
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    child.stdout.on('data', (chunk) => {
      if (failure) return;
      try { consume(decoder.write(chunk)); } catch (error) { failure = error; stop(); }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-8192); });
    child.once('error', () => {
      failure = mediaError('DEPENDENCY_MISSING', '无法启动本地媒体工具，请检查 FFmpeg 和 FFprobe 的安装');
    });
    child.once('close', (code) => {
      signal?.removeEventListener('abort', stop);
      try {
        if (signal?.aborted) throw cancelled();
        if (failure) throw failure;
        if (code !== 0) {
          if (/no space left|disk full|not enough space/iu.test(stderr)) throw mediaError('DISK_FULL', '磁盘空间不足，无法完成镜头处理');
          if (/unknown encoder|encoder .*not found|unrecognized option/iu.test(stderr)) throw mediaError('DEPENDENCY_MISSING', '媒体工具版本或编码器不兼容，请使用应用提供的 FFmpeg 与 FFprobe');
          const message = errorCode === 'UNSUPPORTED_MEDIA'
            ? '无法读取视频流，请检查文件是否完整或另存为受支持的视频格式'
            : '本地媒体处理失败，请检查视频文件和目标文件夹';
          throw mediaError(errorCode, message);
        }
        consume(decoder.end());
        if (onLine && output.trim()) onLine(output.trim());
        resolve(output);
      } catch (error) { reject(error); }
    });
  });
}

function videoStream(info) {
  return info.streams?.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
}

function audioStreams(info) {
  return (info.streams ?? []).filter((stream) => stream.codec_type === 'audio'
    && Number.isSafeInteger(stream.index) && Number(stream.channels) > 0 && Number(stream.sample_rate) > 0
    && stream.codec_name && stream.codec_name !== 'unknown').map((stream) => ({
    index: stream.index,
    codec: stream.codec_name,
    channels: stream.channels,
    channelLayout: stream.channel_layout ?? '',
    sampleRate: Number(stream.sample_rate),
  }));
}

function sourceMetadata(probe) {
  const video = videoStream(probe);
  if (!video?.width || !video.height || !video.codec_name || video.codec_name === 'unknown') throw unsupported('文件没有可用的画面轨道');
  const rotation = Number(video.tags?.rotate ?? 0);
  if ((Number.isFinite(rotation) && rotation % 360 !== 0)
    || video.side_data_list?.some((side) => side.rotation || /display matrix/iu.test(side.side_data_type ?? ''))) {
    throw unsupported('首版暂不支持带旋转或显示矩阵的视频，请先将显示方向烘焙进画面');
  }
  if (/^(smpte2084|arib-std-b67)$/u.test(video.color_transfer ?? '')
    || /^(dvh1|dvhe|dva1|dvav)$/u.test(video.codec_tag_string ?? '')
    || video.side_data_list?.some((side) => /dolby vision|dovi|mastering display|content light|hdr/iu.test(side.side_data_type ?? ''))) {
    throw unsupported('首版暂不支持 HDR 视频，请先转换为 SDR');
  }
  if ([video.start_time, probe.format?.start_time].some((value) => Math.abs(microseconds(value)) > 1)) {
    throw unsupported('首版暂不支持非零起始时间戳的视频，请先重新封装并将时间轴归零');
  }
  const rate = rational(video.r_frame_rate);
  const timeBase = rational(video.time_base);
  if (!rate || !timeBase || rate.ratio > 240 || rate.ratio < 1 || rate.numerator > 1000000) {
    throw unsupported('无法建立可靠的固定帧率视频时间轴');
  }
  const videoAspect = /^\d+:[1-9]\d*$/u.test(video.sample_aspect_ratio ?? '') && !video.sample_aspect_ratio.startsWith('0:')
    ? video.sample_aspect_ratio : '1:1';
  const warnings = [];
  const audio = audioStreams(probe);
  if (audio.length > 1) warnings.push('导出时保留一条选定音轨');
  if (audio.some((track) => track.channels > 2)) warnings.push('环绕声轨道导出时会混合成立体声');
  if (audio.length < probe.streams.filter((stream) => stream.codec_type === 'audio').length) warnings.push('部分音轨缺少有效参数，无法用于导出');
  if (probe.streams.some((stream) => stream.codec_type === 'subtitle')) warnings.push('成片不包含字幕轨道');
  if (video.width % 2 || video.height % 2) warnings.push('奇数像素尺寸的画面将补一行或一列到偶数尺寸');
  if (Number(video.bits_per_raw_sample) > 8 || /(?:p(?:9|10|12|14|16)|p010|p012|p016)/u.test(video.pix_fmt ?? '')) {
    warnings.push('高位深 SDR 画面将输出为 8 位 H.264');
  }
  return {
    width: video.width, height: video.height, frameRate: video.r_frame_rate, timeBase: video.time_base,
    audioStreams: audio, videoCodec: video.codec_name, videoIndex: video.index, warnings,
    sampleAspectRatio: videoAspect, bytes: Number(probe.format?.size) || undefined,
  };
}

function packetClock(source) {
  const rate = rational(source.frameRate);
  const timeBase = rational(source.timeBase);
  const ticksPerFrame = 1 / (rate.ratio * timeBase.ratio);
  let frames = 0;
  // Demuxing stays cheap on long videos. A bounded reorder window accepts B-frames.
  const pending = new Set();
  const invalid = () => unsupported('视频包含可变帧率或不连续画面时间戳，请先转换为固定帧率');
  return {
    push(line) {
      const text = line.split(',')[0];
      const pts = Number(text);
      const frame = Math.round(pts / ticksPerFrame);
      if (!/^-?\d+$/u.test(text) || !Number.isSafeInteger(pts) || frame < frames || pending.has(frame)
        || Math.abs(pts - frame * ticksPerFrame) > 0.501) throw invalid();
      if (frame === frames) {
        frames += 1;
        while (pending.delete(frames)) frames += 1;
      } else {
        pending.add(frame);
        if (pending.size > 512) throw invalid();
      }
    },
    finish() {
      if (!frames || pending.size) throw invalid();
      return frames;
    },
  };
}

function planSegments(source, selection) {
  if (!Array.isArray(selection) || !selection.length) throw mediaError('INVALID_RANGE', '请至少选择一个镜头');
  const rate = rational(source.frameRate);
  const frameUs = 1000000 / rate.ratio;
  let requestedUs = 0;
  let totalFrames = 0;
  const segments = selection.map(({ inUs, outUs }, index) => {
    if (!Number.isSafeInteger(inUs) || !Number.isSafeInteger(outUs) || inUs < 0 || outUs > source.durationUs
      || outUs <= inUs || outUs - inUs < Math.floor(frameUs)) {
      throw mediaError('INVALID_RANGE', '选片区间必须位于原片范围内，且至少保留一帧');
    }
    requestedUs += outUs - inUs;
    // Round the running total so off-grid cuts never accumulate a frame per clip.
    const cumulativeFrames = Math.round(requestedUs / frameUs);
    const frameCount = cumulativeFrames - totalFrames;
    const firstFrame = Math.floor((inUs + 0.51) / frameUs);
    const firstSample = Math.round(totalFrames / rate.ratio * sampleRate);
    const samples = Math.round(cumulativeFrames / rate.ratio * sampleRate) - firstSample;
    if (!frameCount || firstFrame + frameCount > source.frameCount) {
      throw mediaError('INVALID_RANGE', '选片区间超出可剪切的画面范围');
    }
    totalFrames = cumulativeFrames;
    return { name: 'segment-' + index + '.mov', inUs, outUs, firstFrame, frameCount, samples,
      durationUs: Math.round(cumulativeFrames * frameUs) - Math.round((cumulativeFrames - frameCount) * frameUs) };
  });
  return { rate, frameUs, segments, totalFrames, durationUs: Math.round(totalFrames * frameUs) };
}

const videoSize = (source) => ({ width: source.width + source.width % 2, height: source.height + source.height % 2 });

function previewScale(source, maxWidth, maxHeight) {
  const [horizontal, vertical] = source.sampleAspectRatio.split(':').map(Number);
  const width = source.width * horizontal / vertical;
  const ratio = Math.min(1, maxWidth / width, maxHeight / source.height);
  const even = (size) => Math.max(2, Math.floor(size * ratio / 2) * 2);
  return 'scale=' + even(width) + ':' + even(source.height) + ',setsar=1';
}

function progress(send) {
  return (row) => {
    if (row.startsWith('out_time_us=')) {
      const time = Number(row.slice('out_time_us='.length));
      if (Number.isFinite(time) && time >= 0) send(time);
    }
  };
}

async function checkSpace(directory, source, durationUs, track) {
  const { bsize, bavail } = await fs.promises.statfs(directory);
  const { width, height } = videoSize(source);
  const modeledVideoRate = width * height * rational(source.frameRate).ratio * 0.18 / 8;
  const sourceRate = source.bytes ? source.bytes / (source.durationUs / 1000000) : 0;
  const estimated = Math.ceil(durationUs / 1000000 * (Math.max(modeledVideoRate, sourceRate) * 2
    + (track ? 4 * sampleRate + 24000 : 0))) + 16 * 1024 * 1024;
  if (bavail * bsize < estimated) throw mediaError('DISK_FULL', '磁盘可用空间低于导出和临时文件的估算用量');
}

function createShotMedia(options = {}) {
  const locate = (name) => resolveMediaBinary(name, options);
  const binary = (name) => {
    const tool = locate(name);
    if (!tool) {
      throw mediaError('DEPENDENCY_MISSING', '缺少 ' + name + '，请安装应用自带的媒体工具或设置 LIANHUA_' + name.toUpperCase() + '_PATH');
    }
    return tool;
  };
  const verified = new Map();
  const verifyTool = (name) => {
    const tool = binary(name);
    const key = name + ':' + tool.path;
    if (!verified.has(key)) {
      const task = (async () => {
        const versionOutput = await run(tool.path, ['-version'], { errorCode: 'DEPENDENCY_MISSING' });
        const version = versionOutput.match(new RegExp('^' + name + ' version ([^\\s]+)', 'u'))?.[1];
        const release = version?.match(/^n?(\d+)\.(\d+)/u);
        if (!version || (release && (Number(release[1]) < 5
          || (Number(release[1]) === 5 && Number(release[2]) < 1)))) {
          throw mediaError('DEPENDENCY_MISSING', '请使用 5.1 或更新版本的 ' + name);
        }
        if (name === 'ffmpeg') {
          const encoders = await run(tool.path, ['-hide_banner', '-encoders'], { errorCode: 'DEPENDENCY_MISSING' });
          if (!['libx264', 'aac', 'mjpeg'].every((encoder) => new RegExp('\\s' + encoder + '\\s', 'u').test(encoders))) {
            throw mediaError('DEPENDENCY_MISSING', 'FFmpeg 缺少 libx264、AAC 或 MJPEG 编码器，请使用应用提供的媒体工具');
          }
        }
        return { ...tool, version };
      })();
      verified.set(key, task);
      task.catch(() => verified.delete(key));
    }
    return verified.get(key);
  };

  const status = async () => {
    const names = ['ffmpeg', 'ffprobe'];
    const results = await Promise.allSettled(names.map(async (name) => verifyTool(name)));
    const tools = Object.fromEntries(results.map((result, index) => {
      const info = result.status === 'fulfilled'
        ? { available: true, version: result.value.version, source: result.value.source }
        : { available: false, message: result.reason.message };
      return [names[index], info];
    }));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) return { available: false, ...tools, code: 'DEPENDENCY_MISSING', message: failure.reason.message };
    return { available: true, ...tools };
  };

  const readProbe = async (inputPath, signal, errorCode = 'UNSUPPORTED_MEDIA') => {
    assertActive(signal);
    const tool = await verifyTool('ffprobe');
    const format = formatFor(inputPath);
    const output = await run(tool.path, [...ffprobeArgs, '-f', format, '-show_streams', '-show_format',
      '-of', 'json', inputPath], { signal, errorCode });
    try { return JSON.parse(output); } catch { throw mediaError(errorCode, '本地媒体探测返回了无效数据'); }
  };

  const countFrames = async (inputPath, source, signal, errorCode = 'UNSUPPORTED_MEDIA') => {
    const tool = await verifyTool('ffprobe');
    const clock = packetClock(source);
    await run(tool.path, [...ffprobeArgs, '-f', formatFor(inputPath), '-select_streams', String(source.videoIndex),
      '-show_entries', 'packet=pts', '-of', 'csv=p=0', inputPath], { signal, onLine: clock.push, errorCode });
    return clock.finish();
  };

  const probe = async (inputPath, { signal } = {}) => {
    const metadata = sourceMetadata(await readProbe(inputPath, signal));
    const frameCount = await countFrames(inputPath, metadata, signal);
    return { ...metadata, frameCount, timelineStartUs: 0,
      durationUs: Math.round(frameCount * 1000000 / rational(metadata.frameRate).ratio) };
  };

  const thumbnail = async ({ inputPath, atUs, outputPath, signal, source }) => {
    assertActive(signal);
    const tool = await verifyTool('ffmpeg');
    const metadata = source ?? sourceMetadata(await readProbe(inputPath, signal));
    const rate = rational(metadata.frameRate);
    const firstFrame = Math.floor((atUs + 0.51) / (1000000 / rate.ratio));
    const tickUs = rational(metadata.timeBase).ratio * 1000000;
    const seekUs = Math.max(0, firstFrame * 1000000 / rate.ratio - tickUs * 0.52 - 1);
    await run(tool.path, [...ffmpegArgs, '-ss', seconds(seekUs), ...inputArgs(inputPath), '-map', '0:' + metadata.videoIndex,
      '-frames:v', '1', '-vf', previewScale(metadata, 320, 240),
      '-c:v', 'mjpeg', '-threads:v', '1', '-q:v', '4', '-f', 'image2', '-update', '1', outputPath], { signal });
    if (!(await fs.promises.stat(outputPath)).size) throw mediaError('EXPORT_FAILED', '未找到可生成封面的画面');
  };

  const proxy = async ({ inputPath, outputPath, signal, onProgress, source }) => {
    assertActive(signal);
    const tool = await verifyTool('ffmpeg');
    const metadata = source ?? await probe(inputPath, { signal });
    const track = metadata.audioStreams[0];
    const rate = rational(metadata.frameRate);
    onProgress?.({ stage: 'proxy', completed: 0, total: metadata.durationUs });
    const audioOptions = track ? ['-map', '0:' + track.index, '-af',
      'aresample=48000:async=1:first_pts=0,apad=whole_dur=' + seconds(metadata.durationUs),
      '-c:a', 'aac', '-ac', String(track.channels === 1 ? 1 : 2), '-b:a', '128k'] : [];
    await run(tool.path, [...ffmpegArgs, '-progress', 'pipe:1', ...inputArgs(inputPath), '-map', '0:' + metadata.videoIndex,
      '-vf', previewScale(metadata, 1280, 720),
      '-c:v', 'libx264', '-threads:v', '4', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-video_track_timescale', String(rate.numerator), ...audioOptions, '-t', seconds(metadata.durationUs),
      '-map_metadata', '-1', '-map_chapters', '-1', '-movflags', '+faststart', '-f', 'mp4', outputPath],
    { signal, onLine: progress((time) => onProgress?.({ stage: 'proxy', completed: Math.min(time, metadata.durationUs), total: metadata.durationUs })) });
    const output = await readProbe(outputPath, signal, 'EXPORT_FAILED');
    if (!videoStream(output) || Math.abs(microseconds(output.format?.duration) - metadata.durationUs) > 1000000 / rate.ratio + 22000) {
      throw mediaError('EXPORT_FAILED', '预览代理校验失败，请检查原视频');
    }
  };

  const render = async ({ inputPath, source, selection, audioIndex, quality = 'high',
    outputPath, workDirectory, signal, onProgress }) => {
    assertActive(signal);
    const tool = await verifyTool('ffmpeg');
    const plan = planSegments(source, selection);
    const track = audioIndex === null ? undefined : audioIndex === undefined
      ? source.audioStreams[0] : source.audioStreams.find((stream) => stream.index === audioIndex);
    if (audioIndex !== undefined && audioIndex !== null && !track) throw mediaError('INVALID_RANGE', '所选音轨不存在');
    const [crf, preset] = Object.hasOwn(qualityOptions, quality) ? qualityOptions[quality] : qualityOptions.high;
    await checkSpace(workDirectory, source, plan.durationUs, track);
    assertActive(signal);
    const directory = await fs.promises.mkdtemp(path.join(workDirectory, 'shot-render-'));
    try {
      const { width, height } = videoSize(source);
      const channels = track?.channels === 1 ? 'mono' : 'stereo';
      const tickUs = rational(source.timeBase).ratio * 1000000;
      const toleranceUs = tickUs * 0.52 + 1;
      const timeline = [];
      onProgress?.({ stage: 'render', completed: 0, total: plan.segments.length });
      for (const [index, segment] of plan.segments.entries()) {
        const videoStart = segment.firstFrame * plan.frameUs;
        const seekUs = Math.max(0, videoStart - 250000);
        const sourceEnd = Math.max(videoStart + segment.frameCount * plan.frameUs, segment.outUs);
        const sourceDuration = sourceEnd - seekUs + plan.frameUs;
        const videoFilter = '[0:' + source.videoIndex + ']trim=start=' + seconds(Math.max(0, videoStart - toleranceUs))
          + ',trim=end_frame=' + segment.frameCount + ',settb=' + plan.rate.denominator + '/' + plan.rate.numerator
          + ',setpts=N,pad=' + width + ':' + height + ':0:0,setsar=' + source.sampleAspectRatio.replace(':', '/') + '[v]';
        // Start from silence so the selected track can arrive late, end early, or be absent across this whole cut.
        const audioFilter = track
          ? ';[1:a]atrim=end_sample=' + segment.samples + '[silence]'
            + ';[0:' + track.index + ']atrim=start=' + seconds(segment.inUs) + ':end=' + seconds(segment.outUs)
            + ',asetpts=PTS-' + seconds(segment.inUs) + '/TB,aresample=48000:async=1:min_hard_comp=0.001:first_pts=0'
            + ',aformat=sample_rates=48000:channel_layouts=' + channels + '[original]'
            + ';[silence][original]amix=inputs=2:duration=first:normalize=0,asetpts=N/SR/TB[a]'
          : '';
        const silentInput = track ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=' + channels] : [];
        const audioOutput = track ? ['-map', '[a]', '-c:a', 'pcm_s16le'] : [];
        await run(tool.path, [...ffmpegArgs, '-progress', 'pipe:1', '-copyts', '-ss', seconds(seekUs),
          '-t', seconds(sourceDuration), ...inputArgs(inputPath), ...silentInput,
          '-filter_complex', videoFilter + audioFilter, '-map', '[v]', '-c:v', 'libx264', '-threads:v', '4', '-preset', preset,
          '-crf', crf, '-bf', '0', '-pix_fmt', 'yuv420p', '-video_track_timescale', String(plan.rate.numerator),
          '-enc_time_base:v', plan.rate.denominator + '/' + plan.rate.numerator, '-fps_mode:v', 'passthrough',
          ...audioOutput, '-map_metadata', '-1', '-map_chapters', '-1', '-f', 'mov', segment.name],
        { cwd: directory, signal, onLine: progress((time) => onProgress?.({
          stage: 'render', completed: index + Math.min(time / segment.durationUs, 1), total: plan.segments.length,
        })) });
        timeline.push('file ' + segment.name + '\nduration ' + seconds(segment.durationUs));
        onProgress?.({ stage: 'render', completed: index + 1, total: plan.segments.length });
      }
      const concatName = 'segments.ffconcat';
      const combinedName = 'combined.mp4';
      const combinedPath = path.join(directory, combinedName);
      await fs.promises.writeFile(path.join(directory, concatName), 'ffconcat version 1.0\n' + timeline.join('\n') + '\n');
      onProgress?.({ stage: 'concat', completed: 0, total: plan.durationUs });
      // Encode AAC once after concatenating PCM. Per-cut AAC would add encoder delay at each join.
      const audioOutput = track ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k',
        '-af', 'aresample=48000:async=1:min_hard_comp=0.001:first_pts=0'] : [];
      await run(tool.path, [...ffmpegArgs, '-progress', 'pipe:1', '-protocol_whitelist', 'file',
        '-f', 'concat', '-safe', '1', '-i', concatName, '-map', '0:v:0', '-c:v', 'copy',
        '-video_track_timescale', String(plan.rate.numerator), ...audioOutput, '-movflags', '+faststart', '-f', 'mp4', combinedName],
      { cwd: directory, signal, onLine: progress((time) => onProgress?.({
        stage: 'concat', completed: Math.min(time, plan.durationUs), total: plan.durationUs,
      })) });
      onProgress?.({ stage: 'verify' });
      const verifiedOutput = await readProbe(combinedPath, signal, 'EXPORT_FAILED');
      const video = videoStream(verifiedOutput);
      const audio = audioStreams(verifiedOutput);
      const resultDuration = microseconds(verifiedOutput.format?.duration);
      const audioDuration = microseconds(verifiedOutput.streams.find((stream) => stream.codec_type === 'audio')?.duration);
      const near = (measured, expected, tolerance) => Number.isFinite(measured) && Math.abs(measured - expected) <= tolerance;
      if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height
        || Number(video.nb_frames) !== plan.totalFrames || !near(microseconds(video.duration), plan.durationUs, 2)
        || !near(resultDuration, plan.durationUs, 1000)
        || (track ? audio.length !== 1 || audio[0].codec !== 'aac' || !near(audioDuration, plan.durationUs, 22000) : audio.length)) {
        throw mediaError('EXPORT_FAILED', '导出校验未通过，成片的画面帧数、时长或音轨与选片不符');
      }
      try {
        const frames = await countFrames(combinedPath, { ...source, videoIndex: video.index, timeBase: video.time_base }, signal, 'EXPORT_FAILED');
        if (frames !== plan.totalFrames) throw mediaError('EXPORT_FAILED', '导出校验未通过，成片可读取的帧数量与选片不符');
      } catch (error) {
        if (error.code === 'UNSUPPORTED_MEDIA') throw mediaError('EXPORT_FAILED', '导出校验未通过，成片的画面时间戳不连续');
        throw error;
      }
      const { size: bytes } = await fs.promises.stat(combinedPath);
      assertActive(signal);
      await fs.promises.link(combinedPath, outputPath).catch((error) => {
        if (!['EXDEV', 'ENOTSUP', 'EPERM'].includes(error.code)) throw error;
        return fs.promises.copyFile(combinedPath, outputPath, fs.constants.COPYFILE_EXCL);
      });
      if (signal?.aborted) {
        await fs.promises.unlink(outputPath);
        throw cancelled();
      }
      return { durationUs: resultDuration, width, height, videoCodec: video.codec_name, audioCodec: audio[0]?.codec,
        bytes, frameCount: plan.totalFrames, frameRate: source.frameRate };
    } catch (error) {
      if (error.code === 'ENOSPC') throw mediaError('DISK_FULL', '磁盘空间不足，无法完成镜头导出');
      if (error.code === 'EEXIST') throw mediaError('EXPORT_FAILED', '目标文件已存在，无法写入成片');
      throw error;
    } finally {
      await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  };
  return { status, probe, thumbnail, proxy, render };
}

module.exports = { createShotMedia };
