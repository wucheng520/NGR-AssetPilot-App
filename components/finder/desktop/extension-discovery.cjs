const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');

// A discovery hint only. Hosts validate the executable and complete bundle.
async function registerExtension({packaged, executablePath, appDataPath, version, locate}) {
  if (!packaged) return null;
  const location = await locate({executable: executablePath, packaged: true});
  const directory = path.join(appDataPath, 'NGR', 'extension-discovery', 'quick-interface-finder');
  const name = createHash('sha256').update(path.resolve(executablePath).toLowerCase()).digest('hex');
  const record = {schemaVersion: 1, id: 'quick-interface-finder', executablePath: path.resolve(executablePath), root: location.root, version, registeredAt: new Date().toISOString()};
  await fs.mkdir(directory, {recursive: true});
  const file = path.join(directory, name + '.json'), temporary = file + '.' + process.pid + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(record, null, 2), 'utf8');
  await fs.rename(temporary, file);
  return record;
}
module.exports = {registerExtension};
