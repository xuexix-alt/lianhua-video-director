import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { _electron as electron } from 'playwright';

const evidence = path.resolve(process.env.LIANHUA_SHOT_QA_EVIDENCE || '');
assert.ok(process.env.LIANHUA_SHOT_QA_EVIDENCE, 'Set LIANHUA_SHOT_QA_EVIDENCE');
const mode = process.argv[2] || 'short';
assert.ok(['short', 'long'].includes(mode), 'Use short or long');
const input = path.resolve(process.env.LIANHUA_SHOT_QA_INPUT || '');
assert.ok(fs.statSync(input).isFile(), 'Set LIANHUA_SHOT_QA_INPUT to a real QA sample');
const root = path.resolve(import.meta.dirname, '..');
const toolExtension = process.platform === 'win32' ? '.exe' : '';
const ffmpeg = path.join(root, 'build', 'media-tools', 'win32-x64', 'ffmpeg' + toolExtension);
const ffprobe = path.join(root, 'build', 'media-tools', 'win32-x64', 'ffprobe' + toolExtension);
const profile = fs.mkdtempSync(path.join(evidence, mode + '-profile-'));
const savedFile = path.join(profile, '精品镜头 另存.mp4');
const report = { mode, input: path.basename(input), profile, jobs: [], consoleErrors: [], screenshots: [], exports: [] };

fs.writeFileSync(path.join(profile, '.qa-isolated-profile'), 'Empty test profile. Disable initial migration.\n');
const hashFile = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sha256 = hashFile(input);
const native = (tool, args) => {
  const result = spawnSync(tool, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.status, 0, result.error?.message || result.stderr?.toString());
  return result.stdout;
};

const env = { ...process.env, LIANHUA_DATA_DIR: profile, LIANHUA_QA_MODE: '1',
  LIANHUA_QA_SHOT_INPUT: input, LIANHUA_QA_SHOT_SAVE: savedFile };
for (const key of ['ELECTRON_START_URL', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[key];

let application;
let page;

async function start() {
  const executablePath = process.env.LIANHUA_SHOT_QA_EXE || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  application = await electron.launch({
    executablePath, args: process.env.LIANHUA_SHOT_QA_EXE ? [] : [root], env, timeout: 40_000,
  });
  page = await application.firstWindow();
  page.setDefaultTimeout(18_000);
  page.on('pageerror', error => report.consoleErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') report.consoleErrors.push(message.text());
  });
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setSize(1536, 960);
  });
  await page.getByRole('button', { name: '镜头工坊', exact: true }).click();
  await page.getByRole('button', { name: '导入原片', exact: true }).or(page.getByRole('button', { name: '更换原片', exact: true })).waitFor();
}

const button = name => page.getByRole('button', { name, exact: true });
const checkbox = index => page.getByRole('checkbox', { name: '选择镜头 #' + String(index).padStart(3, '0'), exact: true });

function state() {
  const directory = path.join(profile, 'shot-workshop');
  const file = fs.readdirSync(directory).find(item => item.endsWith('.json'));
  return JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')).state;
}

async function job(kind, status = 'succeeded', timeout = 20_000) {
  const element = page.locator('.sw-task[data-status="' + status + '"], .sw-task[data-status="failed"], .sw-task[data-status="interrupted"]');
  await element.waitFor({ timeout });
  const previous = state().job;
  assert.equal(previous.kind, kind, 'Job kind mismatch');
  assert.equal(previous.status, status, previous.error);
  report.jobs.push({ kind, status, elapsedMs: previous.finishedAt - previous.startedAt });
}

async function select(index) {
  await checkbox(index).check();
  await page.waitForFunction(label => document.querySelector('[aria-label="' + label + '"]')?.checked, await checkbox(index).getAttribute('aria-label'));
}

async function snapshot(name) {
  const destination = path.join(evidence, mode + '-' + name + '.png');
  await page.screenshot({ path: destination });
  report.screenshots.push(destination);
}

async function preview(index, expectedTime) {
  await button('预览镜头 #' + String(index).padStart(3,'0')).click();
  await button('播放预览').click();
  await page.waitForFunction(time => {
    const video = document.querySelector('.shot-workshop video');
    return video?.readyState >= 2 && !video.paused && Math.abs(video.currentTime - time) < 1.5;
  }, expectedTime);
  await button('暂停预览').click();
  assert.equal(await page.locator('.shot-workshop video').count(), 1);
}

async function exportVideo(destination, durationSec, colors) {
  const previousCount = state().exports.length;
  await button('导出新视频').click();
  await page.waitForFunction(count => document.querySelectorAll('.sw-export-file').length > count, previousCount, { timeout: 60_000 });
  await job('export', 'succeeded', 60_000);
  const item = state().exports[0];
  const storedPath = path.join(profile, 'assets', item.relativePath);
  const info = JSON.parse(native(ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', storedPath]));
  assert.ok(Math.abs(Number(info.format.duration) - durationSec) <= 0.1, JSON.stringify(info.format));
  assert.equal(info.streams.find(stream => stream.codec_type === 'video')?.codec_name, 'h264');
  assert.equal(info.streams.find(stream => stream.codec_type === 'audio')?.codec_name, mode === 'short' ? 'aac' : undefined);
  const samples = [];
  for (const [time, color] of colors) {
    const pixel = native(ffmpeg, ['-v', 'error', '-ss', String(time), '-i', storedPath, '-frames:v', '1',
      '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.equal(pixel.length, 3);
    const expected = { black: [0, 0, 0], white: [255, 255, 255], lime: [0, 255, 0] }[color];
    assert.ok(expected.every((value, index) => Math.abs(pixel[index] - value) < 24), color + ' sampled ' + [...pixel]);
    samples.push({ time, color, rgb: [...pixel] });
  }
  fs.copyFileSync(storedPath, destination, fs.constants.COPYFILE_EXCL);
  report.exports.push({ item, output: destination, samples, probe: info });
  return item;
}

try {
  await start();
  await button('导入原片').click();
  await job('import');
  assert.equal(state().source.durationUs, mode === 'short' ? 10_000_000 : 2_700_000_000);
  if (mode === 'short') {
    const seek = async position => {
      await page.getByLabel('预览播放位置').fill(String(position));
      await page.waitForFunction(us => Math.abs(document.querySelector('.shot-workshop video')?.currentTime * 1e6 - us) < 10_000, position);
    };
    await seek(1_200_000);
    await button('在当前帧拆分').click();
    await checkbox(2).waitFor();
    assert.deepEqual(state().shots.map(shot => shot.endUs), [1_200_000, 10_000_000]);
    await button('撤销').click();
    await checkbox(1).waitFor({ state: 'hidden' });
    assert.equal(state().shots.length, 0);
    await button('重做').click();
    await checkbox(2).waitFor();
    await button('撤销').click();
    await checkbox(1).waitFor({ state: 'hidden' });
    await button('截取').click();
    await seek(400_000);
    await button('设为入点').click();
    await seek(1_600_000);
    await button('设为出点').click();
    const markedDuration = page.getByLabel('截取时长', { exact: true });
    assert.equal(await markedDuration.count(), 1);
    assert.match(await markedDuration.textContent(), /00:00:01\.200/u);
    await snapshot('手动截取控件');
    await button('截取并加入选片').click();
    await page.getByText('截取范围已加入选片序列。').waitFor();
    assert.deepEqual(state().selection.map(item => [item.inUs, item.outUs]), [[400_000, 1_600_000]]);
    await exportVideo(path.join(profile, '自动拆镜前手动截取.mp4'), 1.2, [[0.5, 'black']]);
    await button('撤销').click();
    await checkbox(1).waitFor({ state: 'hidden' });
    assert.equal(state().shots.length, 0);
  }
  await button('自动拆镜').click();
  if (mode === 'long') {
    await page.locator('.sw-task progress[value]').waitFor({ timeout: 40_000 });
    await snapshot('拆镜进行中');
    await button('取消任务').click();
    await job('detect', 'cancelled');
    assert.equal(state().shots.length, 0);
    await button('自动拆镜').click();
  }
  await job('detect', 'succeeded', 280_000);
  const expected = mode === 'short' ? 5 : 540;
  const interval = mode === 'short' ? 2_000_000 : 5_000_000;
  assert.deepEqual(state().shots.map(shot => [shot.startUs, shot.endUs]),
    Array.from({ length: expected }, (_, index) => [index * interval, (index + 1) * interval]));
  await page.waitForFunction(() => !!document.querySelector('.sw-grid-space img')?.naturalWidth);
  const cacheRoot = path.join(profile, 'cache', 'shot-workshop');
  const fileNames = fs.readdirSync(cacheRoot, { recursive: true }).filter(file => path.extname(file));
  assert.ok(fileNames.every(file => file.endsWith('.jpg')), 'No per-shot video before export');
  report.detection = { shots: expected, exactBoundaries: true, cacheFiles: fileNames.length,
    cacheBytes: fileNames.reduce((total, file) => total + fs.statSync(path.join(cacheRoot, file)).size, 0),
    mountedCards: await page.locator('.sw-shot-open').count() };

  if (mode === 'long') {
    assert.ok(report.detection.mountedCards < 120);
    await page.getByRole('textbox', { name: '搜索镜头编号' }).fill('540');
    await select(540);
    await preview(540, 2695);
    await snapshot('长片末镜头');
    await exportVideo(path.join(profile, '长片末镜头.mp4'), 5, [[1, 'white']]);
  } else {
    await button('全选').click();
    assert.equal(state().selection.length, 5);
    await button('反选').click();
    assert.equal(state().selection.length, 0);
    await select(2);
    await button('清空选片').click();
    assert.equal(state().selection.length, 0);
    for (const index of [1, 3, 5]) await select(index);
    await preview(3, 4);
    const currentDuration = page.getByLabel('当前镜头时长', { exact: true });
    assert.match(await currentDuration.textContent(), /00:00:02\.000/u);
    assert.match(await page.getByLabel('选片合计时长', { exact: true }).textContent(), /00:00:06\.000/u);
    await snapshot('三栏选片与预览');
    await exportVideo(path.join(profile, '原片顺序 1-3-5.mp4'), 6, [[1, 'black'], [3, 'lime'], [5, 'white']]);
    await page.getByLabel('导出顺序').selectOption('custom');
    const sequenceRow = index => page.locator('.sw-sequence-item').filter({
      has: page.getByText('镜头 #00' + index, { exact: true }),
    });
    await sequenceRow(5).locator('.sw-grip').dragTo(sequenceRow(1));
    await page.waitForFunction(() => document.querySelector('.sw-sequence-link strong')?.textContent === '镜头 #005');
    await page.getByLabel('选片入点').fill('00:00:04.400');
    await page.getByLabel('选片出点').fill('00:00:05.600');
    assert.match(await page.getByLabel('修剪后时长', { exact: true }).textContent(), /00:00:01\.200/u);
    assert.match(await currentDuration.textContent(), /00:00:02\.000/u);
    await button('应用入出点').click();
    await page.waitForFunction(() => document.querySelector('[aria-label="当前镜头时长"]')?.textContent.includes('00:00:01.200'));
    assert.match(await page.getByLabel('选片合计时长', { exact: true }).textContent(), /00:00:05\.200/u);
    await snapshot('当前镜头时长');
    const expectedSelection = () => state().selection.map(item => [item.inUs, item.outUs]);
    assert.deepEqual(expectedSelection(), [[8e6, 10e6], [0, 2e6], [4.4e6, 5.6e6]]);
    await page.getByText('校正镜头边界', { exact: true }).click();
    await page.getByLabel('要校正的原片边界').selectOption('in');
    await page.getByLabel('新切点时间').fill('00:00:04.200');
    await button('应用切点').click();
    assert.deepEqual(state().shots.slice(1, 3).map(shot => [shot.startUs, shot.endUs]), [[2e6, 4.2e6], [4.2e6, 6e6]]);
    const slider = page.getByLabel('预览播放位置');
    await slider.fill('5000000');
    await page.waitForFunction(() => Math.abs(document.querySelector('.shot-workshop video')?.currentTime - 5) < 0.05);
    await button('在当前帧拆分').click();
    await page.waitForFunction(() => document.querySelectorAll('.sw-export-file').length === 2 &&
      document.querySelectorAll('.sw-shot-open').length === 6);
    const shotAfterSplit = state().shots.find(shot => shot.startUs === 4.2e6);
    assert.equal(shotAfterSplit.endUs, 5e6);
    await button('预览镜头 #003').click();
    await button('与后镜头合并').click();
    await page.waitForFunction(() => document.querySelectorAll('.sw-shot-open').length === 5);
    assert.deepEqual(expectedSelection(), [[8e6, 10e6], [0, 2e6], [4.4e6, 5.6e6]]);
    await button('撤销').click();
    await page.waitForFunction(() => document.querySelectorAll('.sw-shot-open').length === 6);
    await button('重做').click();
    await page.waitForFunction(() => document.querySelectorAll('.sw-shot-open').length === 5);
    await button('预览成片').click();
    await page.waitForFunction(() => {
      const video = document.querySelector('.shot-workshop video');
      return video?.readyState >= 2 && !video.paused && video.currentTime >= 8;
    });
    await button('下一个选片').click();
    await page.waitForFunction(() => document.querySelector('.shot-workshop video')?.currentTime < 1);
    const output = await exportVideo(path.join(profile, '自定义顺序 5-1-3 已修剪.mp4'), 5.2, [[1, 'white'], [3, 'black'], [4.5, 'lime']]);
    await page.getByTitle('预览成品').first().click();
    await page.waitForFunction(() => document.querySelector('.shot-workshop video')?.readyState >= 2);
    assert.equal(await page.locator('.shot-workshop video').count(), 1);
    await page.getByRole('button', { name: '另存为', exact: true }).first().click();
    await page.getByText('视频副本已保存。').waitFor();
    assert.ok(fs.statSync(savedFile).size > 0);
    await page.getByRole('button', { name: '加入素材库', exact: true }).first().click();
    await snapshot('真实成品与导出记录');
    await application.close();
    application = undefined;
    await start();
    await checkbox(1).waitFor();
    assert.deepEqual(expectedSelection(), [[8e6, 10e6], [0, 2e6], [4.4e6, 5.6e6]]);
    assert.equal(state().orderMode, 'custom');
    assert.equal(state().exports.length, 3);
    const projectPath = fs.readdirSync(profile, { recursive: true }).find(file =>
      file.endsWith('.json') && !file.startsWith('shot-workshop') && fs.readFileSync(path.join(profile, file), 'utf8').includes(output.assetId));
    assert.ok(projectPath, 'The exported asset is referenced by persistent app data');
    await snapshot('重启恢复');
  }
  assert.equal(hashFile(input), sha256);
  report.sourceSha256 = sha256;
  assert.deepEqual(report.consoleErrors, []);
  report.passed = true;
} catch (error) {
  report.failure = String(error?.stack || error);
  if (page && !page.isClosed()) await snapshot('失败现场').catch(() => {});
  process.exitCode = 1;
  console.error(report.failure);
} finally {
  await application?.close().catch(() => {});
  const destination = path.join(evidence, mode + '-electron-qa.json');
  fs.writeFileSync(destination, JSON.stringify(report, null, 2));
  console.log(destination);
}
