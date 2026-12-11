import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const { resolveMediaBinary } = require('../electron/videoWorkbench.cjs');
const projectRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ffmpeg = resolveMediaBinary('ffmpeg', { projectRoot })?.path;
const ffprobe = resolveMediaBinary('ffprobe', { projectRoot })?.path;
const nativeTools = { skip: !ffmpeg || !ffprobe };
const colors = ['red', 'green', 'blue', 'white', 'yellow'];
const frequencies = [350, 460, 570, 680, 790];
let folder;
let media;
let input;

const command = (binary, args) => execFileSync(binary, args, {
  encoding: null, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
});
const ff = (...args) => command(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args]);
const sourceFile = (name) => path.join(folder, name);
const outputFile = (name) => sourceFile(`输出 ${name}.mp4`);
const seconds = (value) => value.toFixed(6);
const range = (start, end) => ({ inUs: start, outUs: end });

before(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), '莲华 镜头测试 '));
});
after(async () => {
  if (folder) await rm(folder, { recursive: true, force: true });
});

test('reports a missing configured FFprobe with a stable error code', async () => {
  const { createShotMedia } = require('../electron/shotMedia.cjs');
  const missing = createShotMedia({ projectRoot, ffprobePath: sourceFile('缺少 ffprobe') });
  const status = await missing.status();
  assert.equal(status.available, false);
  assert.equal(status.code, 'DEPENDENCY_MISSING');
  await assert.rejects(missing.probe(sourceFile('无需真的存在.mp4')), { code: 'DEPENDENCY_MISSING' });
});

function fixture() {
  if (input) return;
  const { createShotMedia } = require('../electron/shotMedia.cjs');
  media = createShotMedia({ projectRoot });
  const file = sourceFile('原片 五个颜色.mp4');
  const tracks = colors.map((color) => `color=${color}:size=96x54:rate=25:duration=1`);
  const alternate = frequencies.reduceRight((tail, hz, index) => `if(lt(t,${index + 1}),${hz},${tail})`, '790');
  ff(...tracks.flatMap((track) => ['-f', 'lavfi', '-i', track]),
    '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=5',
    '-f', 'lavfi', '-i', `aevalsrc='0.2*sin(2*PI*(${alternate})*t)':sample_rate=48000:duration=5`,
    '-filter_complex', '[0:v][1:v][2:v][3:v][4:v]concat=n=5:v=1:a=0[v]',
    '-map', '[v]', '-map', '5:a', '-map', '6:a', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-g', '250', '-c:a', 'aac', file);
  input = file;
}

function pixelAt(file, time) {
  return Array.from(ff('-ss', seconds(time), '-i', file, '-frames:v', '1', '-vf', 'scale=2:2',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1').subarray(0, 3));
}

const expectedPixels = {
  red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255],
  white: [255, 255, 255], yellow: [255, 255, 0],
};

function assertPixel(pixel, color) {
  assert.equal(pixel.length, 3);
  assert.ok(expectedPixels[color].every((value, index) => Math.abs(pixel[index] - value) <= 12),
    `Expected ${color}, got RGB(${pixel}).`);
}

function pcm(file) {
  return ff('-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1');
}

function audioWindow(decoded, time, duration = 0.02) {
  const first = Math.round(time * 48000);
  const count = Math.round(duration * 48000);
  let crossings = 0;
  let energy = 0;
  let previous = decoded.readInt16LE(first * 2);
  for (let index = first + 1; index < first + count; index++) {
    const current = decoded.readInt16LE(index * 2);
    energy += current ** 2;
    if (previous < 0 && current >= 0) ++crossings;
    previous = current;
  }
  return { frequency: crossings / duration, rms: Math.sqrt(energy / count) };
}

test('probes media, generates a representative JPEG and makes a playable proxy on Chinese paths', nativeTools, async () => {
  fixture();
  const status = await media.status();
  assert.equal(status.available, true);
  const source = await media.probe(input);
  assert.equal(source.durationUs, 5000000);
  assert.equal(source.width, 96);
  assert.equal(source.height, 54);
  assert.equal(source.frameRate, '25/1');
  assert.equal(source.timeBase, '1/12800');
  assert.deepEqual(source.audioStreams.map(({ index, codec, channels, sampleRate }) =>
    [index, codec, channels, sampleRate]), [[1, 'aac', 1, 48000], [2, 'aac', 1, 48000]]);
  const outputPath = sourceFile('缩略图 一.jpg');
  await media.thumbnail({ inputPath: input, atUs: 2200000, outputPath });
  assertPixel(pixelAt(outputPath, 0), 'blue');
  const proxy = outputFile('浏览代理');
  await media.proxy({ inputPath: input, outputPath: proxy });
  const info = await media.probe(proxy);
  assert.equal(info.durationUs, source.durationUs);
  assert.equal(info.audioStreams[0].codec, 'aac');
  assertPixel(pixelAt(proxy, 4.96), 'yellow');
});

test('renders requested order and preserves selected tones through non-frame-aligned joins', nativeTools, async (t) => {
  fixture();
  const source = await media.probe(input);
  const outputPath = outputFile('精切');
  const selection = [range(4133000, 4799000), range(123000, 791000), range(2123000, 2791000)];
  const events = [];
  const result = await media.render({ inputPath: input, source, selection, audioIndex: 2,
    quality: 'high', outputPath, workDirectory: folder, onProgress: (event) => events.push(event) });
  assert.equal(result.videoCodec, 'h264');
  assert.equal(result.audioCodec, 'aac');
  assert.ok(result.bytes > 0);
  assert.ok(Math.abs(result.durationUs - 2002000) <= 40000);
  assert.deepEqual([...new Set(events.map((event) => event.stage))], ['render', 'concat', 'verify']);
  const frames = ff('-i', outputPath, '-vf', 'scale=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1');
  assert.equal(frames.length / 12, 50);
  const cuts = [0, 17, 33, 50];
  for (const [index, color] of ['yellow', 'red', 'blue'].entries()) {
    for (let frame = cuts[index]; frame < cuts[index + 1]; frame++) {
      assertPixel(Array.from(frames.subarray(frame * 12, frame * 12 + 3)), color);
    }
  }
  const decoded = pcm(outputPath);
  assert.ok(Math.abs(decoded.length / 96000 - result.durationUs / 1000000) <= 1024 / 48000);
  const transitionOffsets = [];
  for (const [index, expected] of [790, 350, 570].entries()) {
    const start = cuts[index] / 25;
    const end = cuts[index + 1] / 25;
    for (const time of [start + 0.027, end - 0.047]) {
      const { frequency, rms } = audioWindow(decoded, time);
      assert.ok(Math.abs(frequency - expected) <= 52, `Tone at ${time}s is ${frequency}, expected ${expected}.`);
      assert.ok(rms > 2500);
    }
    if (index) {
      let largest = null;
      for (let offset = -0.026; offset <= 0.026; offset += 0.001) {
        const before = audioWindow(decoded, start + offset - 0.015, 0.015).frequency;
        const after = audioWindow(decoded, start + offset, 0.015).frequency;
        const previous = [790, 350][index - 1];
        const score = Math.abs(before - previous) + Math.abs(after - expected);
        if (!largest || score < largest.score) largest = { score, offset };
      }
      transitionOffsets.push(Math.round(largest.offset * 1000));
    }
  }
  t.diagnostic(`Decoded audio transition offsets from video joins (ms): ${transitionOffsets.join(', ')}.`);
  assert.ok(transitionOffsets.every((offset) => Math.abs(offset) <= 16));
});

test('renders unvoiced media and fills gaps around a short, offset audio track', nativeTools, async () => {
  fixture();
  const mute = sourceFile('无音轨.mov');
  ff('-i', input, '-map', '0:v', '-c:v', 'copy', mute);
  const silentSource = await media.probe(mute);
  assert.equal(silentSource.audioStreams.length, 0);
  const silentOutput = outputFile('无音轨');
  const result = await media.render({ inputPath: mute, source: silentSource, selection: [range(1680000, 2040000)],
    outputPath: silentOutput, workDirectory: folder });
  assert.equal(result.audioCodec, undefined);
  assert.equal(result.durationUs, 360000);
  assertPixel(pixelAt(silentOutput, 0), 'green');
  assertPixel(pixelAt(silentOutput, 0.32), 'blue');

  const shortAudio = sourceFile('音轨延迟且提前结束.mov');
  ff('-i', mute, '-itsoffset', '0.36', '-f', 'lavfi', '-i', 'sine=frequency=650:sample_rate=48000:duration=0.5',
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'pcm_s16le', shortAudio);
  const offsetOutput = outputFile('静音补位');
  const offsetSource = await media.probe(shortAudio);
  await media.render({ inputPath: shortAudio, source: offsetSource, selection: [range(200000, 1200000), range(1600000, 2080000)],
    outputPath: offsetOutput, workDirectory: folder });
  const samples = pcm(offsetOutput);
  assert.ok(audioWindow(samples, 0.1).rms < 10);
  assert.ok(audioWindow(samples, 0.2).rms > 1500);
  assert.ok(audioWindow(samples, 0.73).rms < 10);
  assert.ok(audioWindow(samples, 1.42).rms < 10);
  assertPixel(pixelAt(offsetOutput, 1.44), 'blue');
});

test('reports VFR, nonzero video PTS, rotated media, HDR, and invalid ranges explicitly', nativeTools, async () => {
  fixture();
  const vfr = sourceFile('帧距变化.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc2=size=96x54:rate=25:duration=1',
    '-vf', 'setpts=if(lt(N\\,10)\\,N\\,10+2*(N-10))', '-fps_mode', 'vfr', '-c:v', 'libx264', vfr);
  const shifted = sourceFile('非零起点.mp4');
  ff('-i', input, '-map', '0:v', '-c:v', 'copy', '-output_ts_offset', '1', shifted);
  const rotated = sourceFile('旋转元数据.mov');
  ff('-display_rotation', '90', '-i', input, '-map', '0:v', '-c:v', 'copy', rotated);
  const hdr = sourceFile('HDR.mkv');
  ff('-i', input, '-map', '0:v', '-t', '0.4', '-vf', 'setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc',
    '-pix_fmt', 'yuv420p10le', '-c:v', 'libx264', '-x264-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc', hdr);
  for (const [file, message] of [[vfr, /可变帧率/], [shifted, /非零/], [rotated, /旋转/], [hdr, /HDR/]]) {
    await assert.rejects(media.probe(file), (error) => error.code === 'UNSUPPORTED_MEDIA' && message.test(error.message),
      `Expected unsupported media error for ${path.basename(file)}.`);
  }
  const source = await media.probe(input);
  await assert.rejects(media.render({ inputPath: input, source, selection: [range(60, 0)],
    outputPath: outputFile('无效'), workDirectory: folder }), { code: 'INVALID_RANGE' });
});

test('reports an occupied output and preserves its existing bytes', nativeTools, async () => {
  fixture();
  const source = await media.probe(input);
  const outputPath = outputFile('已有文件');
  await writeFile(outputPath, '原有文件内容');
  await assert.rejects(media.render({ inputPath: input, source, selection: [range(0, 400000)],
    outputPath, workDirectory: folder }), (error) => error.code === 'EXPORT_FAILED' && /已存在/.test(error.message));
  assert.equal(await readFile(outputPath, 'utf8'), '原有文件内容');
});

test('cancels a running FFmpeg render and leaves the original byte-for-byte intact', nativeTools, async () => {
  fixture();
  const longInput = sourceFile('取消用合成原片.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=75',
    '-preset', 'ultrafast', '-c:v', 'libx264', longInput);
  const controller = new AbortController();
  const source = await media.probe(longInput);
  const original = await readFile(longInput);
  const outputPath = outputFile('取消');
  await assert.rejects(media.render({
    inputPath: longInput, source, selection: [range(0, source.durationUs)], outputPath,
    workDirectory: folder, signal: controller.signal, onProgress: (event) => {
      if (event.stage === 'render' && event.completed > 0 && event.completed < event.total / 2) controller.abort();
    },
  }), { name: 'AbortError' });
  await assert.rejects(readFile(outputPath), { code: 'ENOENT' });
  assert.deepEqual(await readFile(longInput), original);
  assert.ok((await readdir(folder)).every((name) => !name.startsWith('shot-render-')));
});

test('keeps fractional-FPS joins on the frame grid across sixteen nonaligned ranges', nativeTools, async (t) => {
  fixture();
  const ntsc = sourceFile('非整数帧率 音画.mkv');
  ff('-f', 'lavfi', '-i', 'testsrc2=size=96x54:rate=30000/1001:duration=5', '-f', 'lavfi', '-i',
    'sine=frequency=440:sample_rate=48000:duration=5', '-map', '0:v', '-map', '1:a', '-c:v', 'libx264',
    '-c:a', 'pcm_s16le', ntsc);
  const source = await media.probe(ntsc);
  assert.equal(source.frameRate, '30000/1001');
  const selection = Array.from({ length: 16 }, (_, index) => range(index * 260000 + 11111, index * 260000 + 192223));
  const outputPath = outputFile('多段 NTSC');
  const result = await media.render({ inputPath: ntsc, source, selection, quality: 'standard', outputPath, workDirectory: folder });
  const errorUs = Math.abs(result.durationUs - selection.length * 181112);
  t.diagnostic(`Sixteen ranges at 30000/1001: ${result.frameCount} frames, cumulative duration error ${errorUs}µs.`);
  assert.ok(errorUs <= 33367);
  assert.equal(result.frameRate, '30000/1001');
  const duration = pcm(outputPath).length / 96000;
  assert.ok(Math.abs(duration - result.durationUs / 1000000) <= 1024 / 48000);
});
