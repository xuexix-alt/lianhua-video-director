import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const { detectorStatus, detectShots } = require('../electron/shotDetect.cjs');
const { resolveMediaBinary } = require('../electron/videoWorkbench.cjs');
const projectRoot = path.resolve(import.meta.dirname, '..');
const run = promisify(execFile);
const options = { projectRoot };
const ffmpeg = resolveMediaBinary('ffmpeg', options)?.path;
const ffprobe = resolveMediaBinary('ffprobe', options)?.path;
const detection = { detector: 'adaptive', threshold: 3, minContent: 15, minShotUs: 500_000, downscale: 'auto' };

async function fixture(t, name, { colors = ['black', 'white', 'red'], seconds = 1, variable = false, offset = false } = {}) {
  assert.ok(ffmpeg && ffprobe, 'Configure the existing FFmpeg / FFprobe media tools to run the real-media tests');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lianhua-shot-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, `${name}.mp4`);
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  for (const color of colors) args.push('-f', 'lavfi', '-i', `color=${color}:s=96x64:r=10:d=${seconds}`);
  if (colors.length > 1) {
    const inputs = colors.map((_, index) => `[${index}:v]`).join('');
    const timestamps = ",settb=1/1000,setpts='if(lt(N,10),N*100,if(lt(N,20),1000+(N-10)*200,3000+(N-20)*70))'";
    args.push('-filter_complex', `${inputs}concat=n=${colors.length}:v=1:a=0${variable ? timestamps : ''}`);
  }
  args.push('-fps_mode', variable ? 'vfr' : 'cfr', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p');
  if (variable) args.push('-enc_time_base', '1/1000');
  if (offset) args.push('-output_ts_offset', '4.25');
  await run(ffmpeg, [...args, inputPath], { windowsHide: true });
  const { stdout } = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-show_frames', '-show_entries', 'stream=start_time,duration:frame=pts_time', '-of', 'json', inputPath], { windowsHide: true });
  const probe = JSON.parse(stdout);
  return {
    inputPath,
    durationUs: Math.round(Number(probe.streams[0].duration) * 1_000_000),
    timelineStartUs: Math.round(Number(probe.streams[0].start_time) * 1_000_000),
    framePtsUs: probe.frames.map((frame) => Math.round(Number(frame.pts_time) * 1_000_000)),
  };
}

test('reports the Python dependency and both detectors find CFR cuts at real frame times', async (t) => {
  const status = await detectorStatus();
  assert.equal(status.available, true, status.message);
  assert.match(status.engine, /PySceneDetect 0\.7\.4/);
  const { inputPath, durationUs, framePtsUs } = await fixture(t, '已知切点 空格');
  const progress = [];
  const adaptive = await detectShots({ inputPath, durationUs, settings: detection, onProgress: (entry) => progress.push(entry) });
  const content = await detectShots({ inputPath, durationUs, settings: { ...detection, detector: 'content', threshold: 27, downscale: 2 } });
  assert.deepEqual(adaptive.cuts, [framePtsUs[10], framePtsUs[20]]);
  assert.deepEqual(content.cuts, adaptive.cuts);
  assert.match(adaptive.engine, /adaptive/);
  assert.match(content.engine, /content/);
  assert.ok(progress.some(({ completed }) => completed > 0 && completed < durationUs));
  assert.deepEqual(progress.at(-1), { completed: durationUs, total: durationUs });
  assert.ok(progress.every(({ completed, total }, index) => completed >= 0 && completed <= total && total === durationUs && (index === 0 || completed >= progress[index - 1].completed)));
});

test('reads true VFR cuts relative to the source timeline with non-zero start PTS', async (t) => {
  const { inputPath, durationUs, timelineStartUs, framePtsUs } = await fixture(t, '变帧率 偏移', { variable: true, offset: true });
  assert.equal(timelineStartUs, 4_250_000);
  assert.ok(new Set(framePtsUs.slice(1).map((value, index) => value - framePtsUs[index])).size > 1);
  const detected = await detectShots({ inputPath, durationUs, settings: detection });
  assert.deepEqual(detected.cuts, [framePtsUs[10] - timelineStartUs, framePtsUs[20] - timelineStartUs]);
  assert.deepEqual(detected.cuts, [1_000_000, 3_000_000]);
});

test('returns one virtual segment for a no-cut source and respects minimum shot duration', async (t) => {
  const flat = await fixture(t, '无切换', { colors: ['black'] });
  assert.deepEqual((await detectShots({ ...flat, settings: detection })).cuts, []);
  const short = await fixture(t, '最小镜头时长');
  const result = await detectShots({ ...short, settings: { ...detection, minShotUs: 1_500_000 } });
  assert.deepEqual(result.cuts, [2_000_000]);
});

test('cancels a live decoder on real progress and supports a new run', async (t) => {
  const video = await fixture(t, '取消再拆镜', { colors: ['black'], seconds: 60 });
  const controller = new AbortController();
  let progressObserved = false;
  await assert.rejects(detectShots({ ...video, settings: detection, signal: controller.signal, onProgress: ({ completed }) => {
    if (completed > 0 && completed < video.durationUs) {
      progressObserved = true;
      controller.abort();
    }
  } }), { name: 'AbortError' });
  assert.ok(progressObserved);
  // Windows will refuse the rename if a cancelled decoder still holds the source open.
  const renamedPath = path.join(path.dirname(video.inputPath), '已关闭源视频.mp4');
  await fs.rename(video.inputPath, renamedPath);
  assert.deepEqual((await detectShots({ ...video, inputPath: renamedPath, settings: detection })).cuts, []);
});

test('reports a broken source and explicitly reports a missing Python dependency', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lianhua-shot-error-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const inputPath = path.join(directory, '损坏视频.mp4');
  await fs.writeFile(inputPath, 'invalid video');
  await assert.rejects(detectShots({ inputPath, durationUs: 2_000_000, settings: detection }), { code: 'UNSUPPORTED_MEDIA' });
  const env = { ...process.env, LIANHUA_SHOT_PYTHON: path.join(directory, 'missing', 'python.exe') };
  const status = await detectorStatus({ env });
  assert.equal(status.available, false);
  assert.equal(status.code, 'DEPENDENCY_MISSING');
  assert.match(status.message, /LIANHUA_SHOT_PYTHON/);
});

test('does not follow references from the authorized media file to a second path', async (t) => {
  const source = await fixture(t, 'referenced', { colors: ['black'] });
  const playlist = path.join(path.dirname(source.inputPath), 'playlist.ffconcat');
  await fs.writeFile(playlist, "ffconcat version 1.0\nfile 'referenced.mp4'\n");
  await assert.rejects(detectShots({ inputPath: playlist, durationUs: source.durationUs, settings: detection }), { code: 'UNSUPPORTED_MEDIA' });
});
