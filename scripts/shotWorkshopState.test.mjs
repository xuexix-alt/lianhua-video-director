import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createShotWorkshop } from '../electron/shotWorkshop.cjs';

test('manual edits can be saved before and during auto detection, and survive its completion', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'lianhua-shot-manual-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const source = path.join(home, 'source.mp4');
  await writeFile(source, 'test input');
  let resolveDetection;
  const options = {
    dataRoot: home, cacheRoot: path.join(home, 'cache'), tempRoot: path.join(home, 'temp'),
    assetRoot: path.join(home, 'assets'), mediaDirectory: () => path.join(home, 'assets'),
    media: { probe: async () => ({ durationUs: 10_000_000, width: 320, height: 180, audioStreams: [] }) },
    detectShots: () => new Promise(resolve => { resolveDetection = resolve; }),
  };
  const workshop = createShotWorkshop(options);
  const wait = async (kind, status) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const current = workshop.load('project');
      if (current.job?.kind === kind && current.job.status === status) return current;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.fail('The workshop job did not reach ' + status);
  };
  workshop.importFile('project', source);
  let state = await wait('import', 'succeeded');
  const createShots = (...ends) => ends.map((endUs, index) => ({
    id: 'shot-' + index, index: index + 1, startUs: ends[index - 1] ?? 0, endUs,
    origin: 'manual', ...(index > 0 && { manualStart: true }),
  }));
  state = workshop.update('project', state.revision, { shots: createShots(2e6, 10e6) });
  assert.ok(state.detectionRevision);
  state = workshop.update('project', state.revision, { shots: [] });
  assert.equal(state.shots.length, 0);
  workshop.detect('project', state.settings);
  state = await wait('detect', 'running');
  const selection = [{ id: 'picked', shotId: 'shot-1', inUs: 2.5e6, outUs: 5.5e6 }];
  state = workshop.update('project', state.revision, { shots: createShots(2e6, 6e6, 10e6), selection });
  resolveDetection({ cuts: [1e6, 4e6, 8e6], engine: 'test' });
  state = await wait('detect', 'succeeded');
  assert.deepEqual(state.shots.map(shot => shot.endUs), [1e6, 2e6, 6e6, 8e6, 10e6]);
  assert.deepEqual(state.selection, selection);
  assert.ok(state.shots.find(shot => shot.startUs === 2e6).manualStart);
  assert.deepEqual(createShotWorkshop(options).load('project').shots, state.shots);
});

test('restore, manual bounds, authorized previews and render snapshot use the same source version', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'lianhua-shot-state-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const input = path.join(home, '测试 视频.mp4');
  const inputBytes = 'test-only native picker source';
  await writeFile(input, inputBytes);
  const rendered = [];
  let release;
  const media = {
    probe: async () => ({ durationUs: 5_000_000, width: 320, height: 180, frameRate: '25/1', audioStreams: [] }),
    thumbnail: async ({ outputPath }) => writeFile(outputPath, 'test cover'),
    render: async ({ selection, outputPath, onProgress }) => {
      rendered.push(selection);
      onProgress({ stage: 'render', completed: 1, total: 2 });
      await new Promise(resolve => { release = resolve; });
      await writeFile(outputPath, 'test staged output');
      return { durationUs: 2_000_000, width: 320, height: 180, videoCodec: 'h264', bytes: 18 };
    },
  };
  let mediaDirectory = path.join(home, 'assets', 'video');
  const options = {
    dataRoot: home, cacheRoot: path.join(home, 'cache'), tempRoot: path.join(home, 'temp'),
    assetRoot: path.join(home, 'assets'), mediaDirectory: () => mediaDirectory,
    media, detectShots: async () => ({ cuts: [1_000_000, 2_000_000, 2_000_000, 4_000_000], engine: 'fixture' }),
  };
  const workshop = createShotWorkshop(options);
  const waitFor = async (id, status) => {
    for (let attempt = 0; attempt < 250; attempt += 1) {
      const state = workshop.load('project');
      if (state.job?.id === id && state.job.status === status) return state;
      if (state.job?.id === id && ['failed', 'cancelled'].includes(state.job.status)) throw new Error(state.job.error);
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('job did not reach ' + status);
  };

  const imported = workshop.importFile('project', input);
  let state = await waitFor(imported.jobId, 'succeeded');
  const sourceUrl = new URL(state.source.previewUrl).pathname.slice(1);
  assert.equal(workshop.resolveAsset(sourceUrl), input);
  assert.throws(() => workshop.resolveAsset(sourceUrl + '/../project.json'));
  assert.doesNotMatch(JSON.stringify(state), /test-only native picker source/u);
  assert.ok(!JSON.stringify(state).includes(home));

  const detected = workshop.detect('project', state.settings);
  state = await waitFor(detected.jobId, 'succeeded');
  assert.deepEqual(state.shots.map(({ startUs, endUs }) => [startUs, endUs]),
    [[0, 1_000_000], [1_000_000, 2_000_000], [2_000_000, 4_000_000], [4_000_000, 5_000_000]]);
  const thumbnail = await workshop.thumbnail('project', state.detectionRevision, state.shots[0].id);
  assert.match(thumbnail, /^lianhua-asset:/u);
  const select = shot => ({ id: shot.id, shotId: shot.id, inUs: shot.startUs, outUs: shot.endUs });
  assert.throws(() => workshop.export('project', { revision: state.revision }), { code: 'INVALID_RANGE' });
  assert.throws(() => workshop.update('project', state.revision, {
    selection: [{ ...select(state.shots[0]), outUs: 1_000_001 }],
  }), { code: 'INVALID_RANGE' });
  state = workshop.update('project', state.revision, {
    selection: [select(state.shots[3]), select(state.shots[0])], orderMode: 'custom',
  });
  const saved = createShotWorkshop(options).load('project');
  assert.deepEqual(saved.selection, state.selection);
  assert.equal(saved.orderMode, 'custom');
  assert.throws(() => workshop.update('project', state.revision - 1, {}), { code: 'REVISION_CONFLICT' });
  const exported = workshop.export('project', { revision: state.revision });
  await waitFor(exported.jobId, 'running');
  while (!release) await new Promise(resolve => setTimeout(resolve, 5));
  workshop.update('project', state.revision, { selection: [] });
  release();
  state = await waitFor(exported.jobId, 'succeeded');
  assert.deepEqual(rendered[0].map(({ inUs, outUs }) => [inUs, outUs]), [[4_000_000, 5_000_000], [0, 1_000_000]]);
  assert.equal(state.exports[0].projectRevision, saved.revision);
  assert.equal(state.selection.length, 0);
  assert.equal(await readFile(workshop.exportPath('project', state.exports[0].id), 'utf8'), 'test staged output');
  const priorOutput = workshop.exportPath('project', state.exports[0].id);
  mediaDirectory = path.join(home, 'assets', 'renamed project', 'video');
  await mkdir(mediaDirectory, { recursive: true });
  await rename(priorOutput, path.join(mediaDirectory, path.basename(priorOutput)));
  assert.match(workshop.load('project').exports[0].relativePath, /^renamed project\/video\//u);
  assert.equal(await readFile(workshop.exportPath('project', state.exports[0].id), 'utf8'), 'test staged output');
  await writeFile(input, 'different source version');
  assert.ok(workshop.load('project').sourceWarning);
  assert.throws(() => workshop.detect('project', state.settings), { code: 'SOURCE_CHANGED' });
  const wrong = workshop.importFile('project', input, true);
  await assert.rejects(waitFor(wrong.jobId, 'succeeded'), /内容不同/u);
  const movedInput = path.join(home, '已移动 的原片.mp4');
  await writeFile(movedInput, inputBytes);
  const reconnected = workshop.importFile('project', movedInput, true);
  state = await waitFor(reconnected.jobId, 'succeeded');
  assert.equal(state.sourceWarning, undefined);
  assert.equal(state.shots.length, 4);
  assert.equal(workshop.resolveAsset(sourceUrl), movedInput);
  await workshop.clearCache('project');
  assert.equal(await readFile(movedInput, 'utf8'), inputBytes);
  assert.equal(await readFile(priorOutput).catch(cause => cause.code), 'ENOENT');
  assert.equal(await readFile(workshop.exportPath('project', state.exports[0].id), 'utf8'), 'test staged output');
});
