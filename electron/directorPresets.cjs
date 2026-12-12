const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

// No renderer-supplied paths. Read the companion app's preset list on explicit request.
async function directorPresets() {
  const config = path.join(path.dirname(require('electron').app.getAppPath()), 'minimaxh3-prompt-rewriter_20261120', 'app', 'preset_paths.json');
  return readPresets(config);
}
async function readPresets(config) {
  const json = async file => JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
  const files = await json(config);
  if (!Array.isArray(files)) throw Error('预设路径列表格式有误');
  return Promise.all([...new Set(files)].map(async file => {
    if (typeof file !== 'string' || !/\.json$/i.test(file)) return {name:'无效路径'};
    const local = file.replace(/^~[\\/]/,os.homedir()+path.sep);
    const name = path.basename(local);
    if (!/^[a-z]:[\\/]/i.test(local)) return {name};
    try { return {name,data:await json(local)}; } catch { return {name}; }
  }));
}
module.exports = {directorPresets,readPresets};
