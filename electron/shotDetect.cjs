const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');

const setupMessage = '自动拆镜需要 Python 和 PySceneDetect。请先运行镜头选片依赖安装脚本，或将 LIANHUA_SHOT_PYTHON 设为已安装依赖的 Python 可执行文件绝对路径。';
const errorWithCode = (code, message) => Object.assign(new Error(message), { code });
const abortError = () => Object.assign(new Error('已取消镜头检测'), { name: 'AbortError', code: 'ABORT_ERR' });

function pythonExecutable(env) {
  const configured = env.LIANHUA_SHOT_PYTHON?.trim();
  if (configured) {
    if (!path.isAbsolute(configured)) throw errorWithCode('DEPENDENCY_MISSING', setupMessage);
    return configured;
  }
  const onWindows = process.platform === 'win32';
  const localData = onWindows ? env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    : env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  const installed = path.join(localData, 'Lianhua Shot Selector Python', onWindows ? 'Scripts' : 'bin', onWindows ? 'python.exe' : 'python');
  return fs.existsSync(installed) ? installed : onWindows ? 'python' : 'python3';
}

function workerPath() {
  // A system Python process cannot read from Electron's virtual app.asar filesystem.
  return path.join(__dirname, 'shotDetect.py').replace(/([\\/])app\.asar(?=[\\/])/u, '$1app.asar.unpacked');
}

function forceStop(child, env) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') {
    child.kill('SIGKILL');
    return;
  }
  // A Windows venv launcher can have a separate Python child process.
  const taskkill = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const killer = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
  killer.on('error', () => child.kill('SIGKILL'));
}

function runWorker(request, { env = process.env, signal, onProgress, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const child = spawn(pythonExecutable(env), ['-I', '-u', '-X', 'utf8', workerPath()], {
      env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let result;
    let failure;
    let forceTimer;
    const stop = (error) => {
      if (failure) return;
      failure = error;
      // EOF also stops the decoder if its launching application exits unexpectedly.
      child.stdin.end();
      forceTimer = setTimeout(() => forceStop(child, env), 750);
      forceTimer.unref();
    };
    const cancel = () => stop(abortError());
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = timeoutMs && setTimeout(() => stop(errorWithCode('DEPENDENCY_MISSING', setupMessage)), timeoutMs);
    child.stdin.on('error', () => { /* a stopped worker closes stdin before the host */ });
    child.once('error', () => { failure ||= errorWithCode('DEPENDENCY_MISSING', setupMessage); });
    lines.on('line', (line) => {
      if (failure) return;
      try {
        const entry = JSON.parse(line);
        if (entry.type === 'progress') onProgress?.({ completed: entry.completed, total: entry.total });
        else if (entry.type === 'result') result = entry;
        else if (entry.type === 'error') failure = errorWithCode(entry.code, entry.code === 'DEPENDENCY_MISSING' ? setupMessage : entry.message);
        else throw errorWithCode('DETECTION_FAILED', '镜头检测进程返回了无法识别的数据。');
      } catch (error) { stop(error); }
    });
    child.once('close', (exitCode) => {
      clearTimeout(timeout);
      clearTimeout(forceTimer);
      signal?.removeEventListener('abort', cancel);
      lines.close();
      child.stdin.destroy();
      if (signal?.aborted) reject(abortError());
      else if (failure) reject(failure);
      else if (exitCode === 0 && result) resolve(result);
      else reject(errorWithCode('DETECTION_FAILED', '镜头检测进程提前退出，请检查 Python 依赖后重试。'));
    });
    child.stdin.write(`${JSON.stringify(request)}\n`, 'utf8');
  });
}

async function detectorStatus({ env, signal } = {}) {
  try {
    const { engine } = await runWorker({ action: 'status' }, { env, signal, timeoutMs: 10_000 });
    return { available: true, engine, message: '本地镜头检测已就绪。' };
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return { available: false, code: 'DEPENDENCY_MISSING', message: setupMessage };
  }
}

async function detectShots({ inputPath, durationUs, settings, signal, onProgress, timelineStartUs, streamIndex }) {
  const bounded = (value, lower, upper) => Number.isFinite(value) && value >= lower && value <= upper;
  if (typeof inputPath !== 'string' || !path.isAbsolute(inputPath) || !Number.isSafeInteger(durationUs) || durationUs <= 0 ||
      (timelineStartUs !== undefined && !Number.isSafeInteger(timelineStartUs)) ||
      (streamIndex !== undefined && (!Number.isSafeInteger(streamIndex) || streamIndex < 0)) ||
      !['adaptive', 'content'].includes(settings?.detector) || !bounded(settings.threshold, 0.1, 100) ||
      !bounded(settings.minContent, 0, 100) || !Number.isInteger(settings.minShotUs) || !bounded(settings.minShotUs, 100_000, 60_000_000) ||
      (settings.downscale !== 'auto' && (!Number.isInteger(settings.downscale) || !bounded(settings.downscale, 1, 16)))) {
    throw errorWithCode('INVALID_DETECTION_SETTINGS', '无效的视频时间轴或镜头检测设置。');
  }
  const { cuts, engine } = await runWorker({ action: 'detect', inputPath, durationUs, timelineStartUs, streamIndex, settings }, { signal, onProgress });
  return { cuts, engine };
}

module.exports = { detectShots, detectorStatus, pythonExecutable };
