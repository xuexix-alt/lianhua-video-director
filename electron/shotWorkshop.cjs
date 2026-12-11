const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const DEFAULT_SETTINGS = Object.freeze({ detector: 'adaptive', threshold: 3, minContent: 15, minShotUs: 500_000, downscale: 'auto' });
const busy = (job) => job?.status === 'queued' || job?.status === 'running';
const error = (code, message) => Object.assign(new Error(message), { code });
const hash = value => createHash('sha256').update(value).digest('hex');
const idPattern = /^[a-zA-Z0-9_-]{1,140}$/u;
const videoExtension = /\.(?:mp4|m4v|mov|mkv|webm|avi|mts|ts|m2ts|mpg|mpeg)$/iu;
const assetUrl = relative => 'lianhua-asset://local/' + relative.split('/').map(encodeURIComponent).join('/');
const createState = () => ({ version: 1, revision: 0, settings: { ...DEFAULT_SETTINGS }, shots: [], selection: [], orderMode: 'source', exports: [] });
const slash = value => value.split(path.sep).join('/');

function within(base, target) {
  const relative = path.relative(path.resolve(base), path.resolve(target));
  return Boolean(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function fileStamp(file) {
  const info = fs.statSync(file);
  if (!info.isFile()) throw error('UNSUPPORTED_MEDIA', '请选择本地视频文件。');
  return { size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, ino: info.ino };
}

function sameStamp(left, right) {
  return left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs && left.ino === right.ino;
}

function checkedSource(record) {
  if (!record) throw error('SOURCE_CHANGED', '请先导入原片。');
  try {
    const actual = fs.realpathSync(record.path);
    if (actual !== record.path || !sameStamp(record.stamp, fileStamp(actual))) throw new Error();
    return actual;
  } catch {
    throw error('SOURCE_CHANGED', '原片已移动或修改。请重新关联原片或导入新版本后再检测。');
  }
}

async function fingerprint(file, stamp, signal, progress) {
  const digest = createHash('sha256');
  let read = 0;
  for await (const chunk of fs.createReadStream(file, { signal })) {
    digest.update(chunk);
    read += chunk.length;
    progress({ stage: 'fingerprint', completed: read, total: stamp.size });
  }
  return digest.digest('hex');
}

function settingsFor(raw) {
  const value = { ...DEFAULT_SETTINGS, ...raw };
  const bounded = (item, minimum, maximum) => Number.isFinite(item) && item >= minimum && item <= maximum;
  if (!['adaptive', 'content'].includes(value.detector) || !bounded(value.threshold, 0.1, 100)
    || !bounded(value.minContent, 0, 100) || !Number.isSafeInteger(value.minShotUs) || !bounded(value.minShotUs, 100_000, 60_000_000)
    || (value.downscale !== 'auto' && (!Number.isInteger(value.downscale) || !bounded(value.downscale, 1, 16)))) {
    throw error('INVALID_RANGE', '检测阈值、最短镜头或缩放参数超出有效范围。');
  }
  return { detector: value.detector, threshold: value.threshold, minContent: value.minContent, minShotUs: value.minShotUs, downscale: value.downscale };
}

function cleanEdits(state, edit = {}) {
  const shots = edit.shots ?? state.shots;
  const selection = edit.selection ?? state.selection;
  const orderMode = edit.orderMode ?? state.orderMode;
  if (!Array.isArray(shots) || !Array.isArray(selection) || !['source', 'custom'].includes(orderMode)) {
    throw error('INVALID_RANGE', '镜头清单格式无效。');
  }
  if (!shots.length && !selection.length) return { shots: [], selection: [], orderMode };
  let last = 0;
  const seen = new Map();
  const nextShots = shots.map((shot, index) => {
    if (!shot || typeof shot.id !== 'string' || !idPattern.test(shot.id) || seen.has(shot.id)
      || !Number.isSafeInteger(shot.startUs) || !Number.isSafeInteger(shot.endUs) || shot.startUs !== last
      || shot.endUs <= shot.startUs || shot.endUs > state.source.durationUs || !['manual', 'detected'].includes(shot.origin)) {
      throw error('INVALID_RANGE', '镜头边界需要按原片时间连续且互不重叠。');
    }
    const entry = { id: shot.id, index: index + 1, startUs: shot.startUs, endUs: shot.endUs, origin: shot.origin };
    if (shot.manualStart === true && index > 0) entry.manualStart = true;
    last = shot.endUs;
    seen.set(entry.id, entry);
    return entry;
  });
  if (last !== state.source.durationUs) throw error('INVALID_RANGE', '最后一个原片镜头应到达原片末尾。');
  const selected = new Set();
  const selectionIds = new Set();
  const nextSelection = selection.map(item => {
    const shot = seen.get(item?.shotId);
    if (!shot || typeof item.id !== 'string' || !idPattern.test(item.id) || selectionIds.has(item.id) || selected.has(shot.id)
      || !Number.isSafeInteger(item.inUs) || !Number.isSafeInteger(item.outUs) || item.inUs < shot.startUs
      || item.outUs > shot.endUs || item.outUs <= item.inUs) throw error('INVALID_RANGE', '选片入点和出点必须在对应镜头内，且一个镜头只能选一次。');
    selectionIds.add(item.id);
    selected.add(shot.id);
    return { id: item.id, shotId: shot.id, inUs: item.inUs, outUs: item.outUs };
  });
  return { shots: nextShots, selection: nextSelection, orderMode };
}

function detectionEdits(state, detectedCuts, startingRevision) {
  const duration = state.source.durationUs;
  const manualStarts = new Set(state.shots.filter(shot => shot.manualStart).map(shot => shot.startUs));
  // Ordinary redetection can replace the old automatic list. Keep geometry
  // when the user has manually cut the source or edited while detection ran.
  const keepEdits = manualStarts.size > 0 || state.revision !== startingRevision
    || state.shots.some(shot => shot.origin === 'manual');
  const selection = keepEdits ? state.selection : [];
  const selectedIds = new Set(selection.map(item => item.shotId));
  const lockedShots = state.shots.filter(shot => selectedIds.has(shot.id));
  const originalByStart = new Map(state.shots.map(shot => [shot.startUs, shot]));
  const cuts = new Set([0, duration, ...manualStarts]);
  for (const shot of lockedShots) {
    cuts.add(shot.startUs);
    cuts.add(shot.endUs);
  }
  const candidates = detectedCuts.filter(time => Number.isSafeInteger(time) && time > 0 && time < duration).sort((a, b) => a - b);
  let cursor = 0;
  for (const time of candidates) {
    while (lockedShots[cursor]?.endUs <= time) cursor += 1;
    if (!(lockedShots[cursor]?.startUs < time)) cuts.add(time);
  }
  const boundaries = [...cuts].sort((a, b) => a - b);
  const shots = boundaries.slice(1).map((endUs, index) => {
    const startUs = boundaries[index];
    const previous = originalByStart.get(startUs);
    if (previous?.endUs === endUs) return { ...previous, index: index + 1 };
    const manualStart = manualStarts.has(startUs);
    return {
      id: randomUUID(), index: index + 1, startUs, endUs, origin: manualStart ? 'manual' : 'detected',
      ...(manualStart && { manualStart: true }),
    };
  });
  return { shots, selection };
}

function createShotWorkshop(options) {
  const directory = path.join(options.dataRoot, 'shot-workshop');
  const cache = path.join(options.cacheRoot, 'shot-workshop');
  const temporary = path.join(options.tempRoot, 'shot-workshop');
  const media = options.media || require('./shotMedia.cjs').createShotMedia(options);
  const detectShots = options.detectShots || require('./shotDetect.cjs').detectShots;
  const records = new Map();
  const jobs = new Map();
  const covers = new Map();
  const coverQueue = [];
  let runningCovers = 0;

  const safeEmit = event => {
    try { options.emit?.(event); } catch { /* A closed renderer does not stop processing. */ }
  };
  const persist = record => {
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, record.key + '.json');
    const draft = target + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(draft, JSON.stringify({ id: record.id, state: record.state, local: record.local }), { flag: 'wx' });
      fs.renameSync(draft, target);
    } finally { if (fs.existsSync(draft)) fs.unlinkSync(draft); }
  };
  const recordForKey = (key, projectId) => {
    if (records.has(key)) return records.get(key);
    const file = path.join(directory, key + '.json');
    let record;
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (hash(raw.id) !== key || raw.state?.version !== 1) throw error('STATE_INVALID', '选片项目记录无法读取。');
      record = { id: raw.id, key, state: raw.state, local: raw.local };
    } else {
      if (!projectId) throw error('INVALID_SOURCE', '找不到选片项目。');
      record = { id: projectId, key, state: createState() };
    }
    if (busy(record.state.job)) {
      const job = record.state.job;
      record.state.job = { ...job, status: 'interrupted', finishedAt: Date.now(), error: '上次处理被中断，可重新发起。' };
      if (/^[a-f0-9-]{36}$/u.test(job.id)) {
        const abandoned = path.join(temporary, job.id);
        if (within(temporary, abandoned)) fs.rmSync(abandoned, { recursive: true, force: true });
      }
      persist(record);
    }
    records.set(key, record);
    return record;
  };
  const get = projectId => {
    if (typeof projectId !== 'string' || !idPattern.test(projectId)) throw error('INVALID_PROJECT', '当前项目标识无效。');
    return recordForKey(hash(projectId), projectId);
  };
  const previewUrl = record => assetUrl('__shot/' + record.key + '/source/' + record.state.source.id);
  const cacheUrl = (record, name) => assetUrl('__shot/' + record.key + '/cache/' + name);
  const cacheDirectory = record => path.join(cache, record.key);
  const proxyName = record => hash(record.state.source.fingerprint + ':proxy-v1') + '.mp4';
  const currentExportPath = (projectId, item) => {
    const original = path.join(options.assetRoot, item.relativePath);
    const relocated = path.join(options.mediaDirectory('video', projectId), item.id + '.mp4');
    for (const candidate of [original, relocated]) {
      if (!within(options.assetRoot, candidate)) continue;
      try {
        const actual = fs.realpathSync(candidate);
        if (within(options.assetRoot, actual) && fs.statSync(actual).isFile()) return actual;
      } catch (cause) {
        if (!['ENOENT', 'ENOTDIR'].includes(cause?.code)) throw cause;
      }
    }
    throw error('INVALID_SOURCE', '本地成品不存在，请检查项目素材目录。');
  };
  const snapshot = record => {
    const state = structuredClone(record.state);
    if (state.source) {
      try {
        checkedSource(record.local);
        const name = proxyName(record);
        state.source.previewUrl = fs.existsSync(path.join(cacheDirectory(record), name))
          ? cacheUrl(record, name) : previewUrl(record);
      } catch (cause) {
        state.source.previewUrl = '';
        state.sourceWarning = cause.message;
      }
    }
    state.exports = state.exports.map(item => {
      try {
        const relativePath = slash(path.relative(options.assetRoot, currentExportPath(record.id, item)));
        return { ...item, relativePath, previewUrl: assetUrl(relativePath) };
      } catch { return item; }
    });
    return state;
  };
  const changed = record => {
    persist(record);
    safeEmit({ projectId: record.id, state: snapshot(record) });
  };

  function start(record, kind, stage, run, metadata = {}) {
    if (jobs.has(record.id)) throw error('BUSY', '请等当前镜头工坊任务结束，或先取消。');
    const id = randomUUID();
    const controller = new AbortController();
    const job = { id, kind, stage, status: 'queued', startedAt: Date.now(), ...metadata };
    const task = { id, controller, done: undefined };
    jobs.set(record.id, task);
    record.state.job = job;
    try { changed(record); } catch (cause) { jobs.delete(record.id); throw cause; }
    const workDirectory = path.join(temporary, id);
    let last = 0;
    const progress = ({ stage: nextStage = job.stage, completed, total }) => {
      if (controller.signal.aborted) return;
      const stageChanged = nextStage !== job.stage;
      job.stage = nextStage;
      job.progress = Number.isFinite(completed) && Number.isFinite(total) && total > 0
        ? { completed: Math.max(0, Math.min(completed, total)), total } : undefined;
      const now = Date.now();
      if (stageChanged || now - last >= 150 || (total > 0 && completed === total)) {
        last = now;
        safeEmit({ projectId: record.id, job: structuredClone(job) });
      }
    };
    task.done = Promise.resolve().then(async () => {
      try {
        controller.signal.throwIfAborted();
        fs.mkdirSync(workDirectory, { recursive: true });
        job.status = 'running';
        progress({ stage });
        await run({ signal: controller.signal, workDirectory, progress });
        job.status = 'succeeded';
      } catch (cause) {
        if (controller.signal.aborted || cause?.name === 'AbortError') {
          job.status = 'cancelled';
          job.error = '处理已取消。';
        } else {
          job.status = 'failed';
          job.code = cause?.code === 'ENOSPC' ? 'DISK_FULL' : cause?.code || 'PROCESS_FAILED';
          job.error = job.code === 'DISK_FULL' ? '可用空间不足。请释放空间后重试。'
            : String(cause?.message || '本地处理失败。')
              .split(record.local?.path || '\u0000').join('原片').split(workDirectory).join('临时目录').slice(0, 360);
        }
      } finally {
        job.finishedAt = Date.now();
        jobs.delete(record.id);
        try { if (within(temporary, workDirectory)) fs.rmSync(workDirectory, { recursive: true, force: true }); } catch { /* recovered on next startup */ }
        try { changed(record); } catch {
          job.status = 'failed';
          job.code = 'SAVE_FAILED';
          job.error = '镜头工坊项目无法保存，请检查存储空间。';
          safeEmit({ projectId: record.id, job: structuredClone(job) });
        }
      }
    });
    return { jobId: id };
  }

  function importFile(projectId, pickedFile, relink = false) {
    const record = get(projectId);
    if (!pickedFile || !videoExtension.test(pickedFile)) throw error('UNSUPPORTED_MEDIA', '请选择支持的视频文件。');
    if (relink && !record.state.source) throw error('INVALID_SOURCE', '没有可重新关联的原片。');
    return start(record, 'import', 'probe', async ({ signal, progress }) => {
      let inputPath;
      try {
        inputPath = fs.realpathSync(pickedFile);
        const before = fileStamp(inputPath);
        const probe = await media.probe(inputPath, { signal });
        const digest = await fingerprint(inputPath, before, signal, progress);
        signal.throwIfAborted();
        if (!sameStamp(before, fileStamp(inputPath))) throw error('SOURCE_CHANGED', '导入期间原片已变化，请重新导入。');
        if (relink && digest !== record.state.source.fingerprint) throw error('SOURCE_CHANGED', '该文件与原片内容不同。请使用导入新视频，再重新检测。');
        const source = { ...probe, id: relink ? record.state.source.id : randomUUID(), name: path.basename(inputPath), fingerprint: digest };
        record.local = { path: inputPath, stamp: before };
        record.state.source = source;
        if (!relink) {
          delete record.state.detectionRevision;
          record.state.shots = [];
          record.state.selection = [];
          record.state.orderMode = 'source';
        }
        record.state.revision += 1;
      } catch (cause) {
        if (cause?.message) cause.message = cause.message.split(pickedFile).join('原片')
          .split(inputPath || '\u0000').join('原片');
        throw cause;
      }
    });
  }

  function detect(projectId, rawSettings) {
    const record = get(projectId);
    const inputPath = checkedSource(record.local);
    const settings = settingsFor(rawSettings);
    const source = record.state.source;
    const startingRevision = record.state.revision;
    return start(record, 'detect', 'detect', async ({ signal, progress }) => {
      const result = await detectShots({ inputPath, durationUs: source.durationUs, settings, signal,
        timelineStartUs: source.timelineStartUs ?? 0, streamIndex: source.videoIndex,
        onProgress: detail => progress({ ...detail, stage: 'detect' }) });
      signal.throwIfAborted();
      checkedSource(record.local);
      Object.assign(record.state, {
        ...detectionEdits(record.state, result.cuts, startingRevision),
        detectionRevision: randomUUID(), settings, engine: result.engine, revision: record.state.revision + 1,
      });
      // Covers are independent and only the visible library rows request them.
      progress({ stage: 'thumbnails' });
    });
  }

  function update(projectId, revision, edit) {
    const record = get(projectId);
    checkedSource(record.local);
    if (revision !== record.state.revision) throw error('REVISION_CONFLICT', '选片已更新，请刷新后再编辑。');
    if (busy(record.state.job) && record.state.job.kind === 'import') throw error('BUSY', '原片正在导入。');
    const changes = cleanEdits(record.state, edit);
    if (!record.state.detectionRevision && changes.shots.length) record.state.detectionRevision = randomUUID();
    Object.assign(record.state, changes, { revision: revision + 1 });
    changed(record);
    return snapshot(record);
  }

  function drainCovers() {
    while (runningCovers < 2 && coverQueue.length) {
      runningCovers += 1;
      const task = coverQueue.shift();
      void task().finally(() => { runningCovers -= 1; drainCovers(); });
    }
  }

  function thumbnail(projectId, revision, shotId) {
    const record = get(projectId);
    const shot = record.state.shots.find(item => item.id === shotId);
    if (!shot || !revision || revision !== record.state.detectionRevision) return null;
    const inputPath = checkedSource(record.local);
    const atUs = shot.startUs + Math.floor((shot.endUs - shot.startUs) / 2);
    const name = hash([record.state.source.fingerprint, revision, 'cover-v1', atUs].join(':')) + '.jpg';
    const output = path.join(cacheDirectory(record), name);
    if (fs.existsSync(output)) return cacheUrl(record, name);
    if (covers.has(output)) return covers.get(output).promise;
    const controller = new AbortController();
    const promise = new Promise(resolve => {
      coverQueue.push(async () => {
        const draft = output + '.' + randomUUID() + '.tmp.jpg';
        try {
          controller.signal.throwIfAborted();
          if (revision !== record.state.detectionRevision || checkedSource(record.local) !== inputPath) return resolve(null);
          fs.mkdirSync(cacheDirectory(record), { recursive: true });
          await media.thumbnail({ inputPath, atUs, outputPath: draft, signal: controller.signal, source: record.state.source });
          controller.signal.throwIfAborted();
          fs.renameSync(draft, output);
          return resolve(cacheUrl(record, name));
        } catch { return resolve(null); }
        finally {
          covers.delete(output);
          try { if (fs.existsSync(draft)) fs.unlinkSync(draft); } catch { /* no persistent cover was published */ }
        }
      });
    });
    covers.set(output, { promise, controller, projectId });
    drainCovers();
    return promise;
  }

  function proxy(projectId) {
    const record = get(projectId);
    const inputPath = checkedSource(record.local);
    const name = proxyName(record);
    return start(record, 'proxy', 'proxy', async ({ workDirectory, signal, progress }) => {
      const target = path.join(cacheDirectory(record), name);
      if (fs.existsSync(target)) return;
      const draft = path.join(workDirectory, 'proxy.mp4');
      await media.proxy({ inputPath, outputPath: draft, source: record.state.source, signal, onProgress: progress });
      signal.throwIfAborted();
      checkedSource(record.local);
      fs.mkdirSync(cacheDirectory(record), { recursive: true });
      fs.renameSync(draft, target);
    });
  }

  function exportSelection(projectId, payload = {}) {
    const record = get(projectId);
    const inputPath = checkedSource(record.local);
    const source = structuredClone(record.state.source);
    if (payload.revision !== record.state.revision) throw error('REVISION_CONFLICT', '选片已更新，请刷新后再导出。');
    if (!record.state.selection.length) throw error('INVALID_RANGE', '请先勾选需要导出的镜头。');
    const { selection } = cleanEdits(record.state);
    if (record.state.orderMode === 'source') selection.sort((left, right) => left.inUs - right.inUs);
    if (payload.audioIndex !== undefined && payload.audioIndex !== null
      && !source.audioStreams.some(item => item.index === payload.audioIndex)) throw error('INVALID_RANGE', '所选主音轨不存在。');
    if (payload.quality !== undefined && !['high', 'standard'].includes(payload.quality)) {
      throw error('INVALID_RANGE', '无效的导出画质选项。');
    }
    return start(record, 'export', 'render', async ({ signal, workDirectory, progress }) => {
      const outputPath = path.join(workDirectory, 'verified.mp4');
      const result = await media.render({ inputPath, source, selection, audioIndex: payload.audioIndex,
        quality: payload.quality, workDirectory, outputPath, signal, onProgress: progress });
      signal.throwIfAborted();
      checkedSource(record.local);
      progress({ stage: 'publish' });
      const id = randomUUID();
      const mediaDirectory = path.resolve(options.mediaDirectory('video', projectId));
      if (!within(options.assetRoot, mediaDirectory)) throw error('EXPORT_FAILED', '成品目录不在项目素材目录中。');
      fs.mkdirSync(mediaDirectory, { recursive: true });
      const target = path.join(mediaDirectory, id + '.mp4');
      const stagePath = path.join(mediaDirectory, id + '.tmp.mp4');
      try {
        await fs.promises.copyFile(outputPath, stagePath, fs.constants.COPYFILE_EXCL);
        signal.throwIfAborted();
        if (fs.existsSync(target)) throw error('EXPORT_FAILED', '已存在同名成品，请重新导出。');
        fs.renameSync(stagePath, target);
      } finally { if (fs.existsSync(stagePath)) fs.unlinkSync(stagePath); }
      const relativePath = slash(path.relative(options.assetRoot, target));
      record.state.exports.unshift({
        ...result, id, assetId: id, fileName: path.parse(source.name).name + ' · 精选镜头.mp4',
        relativePath, previewUrl: assetUrl(relativePath), createdAt: Date.now(), projectRevision: payload.revision,
      });
    }, { projectRevision: payload.revision, selectedCount: selection.length });
  }

  function resolveAsset(relative) {
    const match = /^__shot\/([a-f0-9]{64})\/(?:source\/([a-f0-9-]{36})|cache\/([a-f0-9]{64}\.(?:jpg|mp4)))$/u.exec(relative);
    if (!match) throw error('INVALID_SOURCE', '无效的镜头工坊媒体引用。');
    const record = recordForKey(match[1]);
    if (match[2]) {
      if (record.state.source?.id !== match[2]) throw error('INVALID_SOURCE', '原片引用已过期。');
      return checkedSource(record.local);
    }
    checkedSource(record.local);
    const file = fs.realpathSync(path.join(cacheDirectory(record), match[3]));
    if (!within(cacheDirectory(record), file)) throw error('INVALID_SOURCE', '缓存引用越界。');
    return file;
  }

  function exportPath(projectId, exportId) {
    const item = get(projectId).state.exports.find(entry => entry.id === exportId);
    if (!item) throw error('INVALID_SOURCE', '找不到该成品。');
    return currentExportPath(projectId, item);
  }

  function clearCache(projectId) {
    const record = get(projectId);
    if (busy(record.state.job)) throw error('BUSY', '任务运行结束后可清理缓存。');
    for (const item of covers.values()) if (item.projectId === projectId) item.controller.abort();
    const target = cacheDirectory(record);
    if (within(cache, target)) fs.rmSync(target, { recursive: true, force: true });
    safeEmit({ projectId, state: snapshot(record) });
    return snapshot(record);
  }

  return {
    load: projectId => snapshot(get(projectId)), importFile, detect, update, thumbnail, proxy,
    export: exportSelection, resolveAsset, exportPath, clearCache,
    cancel(projectId, jobId) {
      const task = jobs.get(projectId);
      if (!task || task.id !== jobId) return false;
      task.controller.abort();
      return true;
    },
    async close() {
      const activeJobs = [...jobs.values()];
      const activeCovers = [...covers.values()];
      for (const task of activeJobs) task.controller.abort();
      for (const item of activeCovers) item.controller.abort();
      await Promise.allSettled([...activeJobs.map(task => task.done), ...activeCovers.map(item => item.promise)]);
    },
  };
}

module.exports = { createShotWorkshop, DEFAULT_SETTINGS };
