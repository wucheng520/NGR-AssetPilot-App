const fs = require('node:fs/promises');
const path = require('node:path');
const { Catalog, MAX_BATCH_REVISIONS } = require('../desktop/catalog.cjs');
const { hash } = require('../desktop/library.cjs');

async function compact(sourceArg, destinationArg) {
  if (!sourceArg || !destinationArg) throw Error('用法：node scripts/compact-catalog.cjs <已停止编辑的资料库> <不存在的新目录>');
  const source = await fs.realpath(sourceArg);
  const requested = path.resolve(destinationArg);
  const destination = path.join(await fs.realpath(path.dirname(requested)), path.basename(requested));
  const relative = path.relative(source, destination);
  if (!relative || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..')) {
    throw Error('归档副本必须位于原资料库之外');
  }
  const manifest = await fs.readFile(path.join(source, 'library.json'), 'utf8');
  if (![1, 2].includes(JSON.parse(manifest).format)) throw Error('不支持的资料库格式');
  const sourceDir = path.join(source, 'catalog', 'revisions');
  const sourceFiles = (await fs.readdir(sourceDir)).filter(name => name.endsWith('.json'));
  const original = new Catalog(source);
  const snapshot = await original.scan();
  if (snapshot.warnings.length || snapshot.pending) throw Error('原资料库存在未完成或损坏的修订');
  const revisions = [...original.revisions.values()].sort((a, b) => a.id.localeCompare(b.id));
  await fs.mkdir(destination);
  const copyOptions = {recursive:true, force:false, errorOnExist:true, filter: async file => {
    const name = path.relative(source, file);
    if (name === 'library.json' || name.split(path.sep)[0] === '.git') return false;
    if (path.dirname(file) === sourceDir && file.endsWith('.json')) return false;
    if ((await fs.lstat(file)).isSymbolicLink()) throw Error('无法归档包含符号链接的资料库：'+file);
    return true;
  }};
  for (const name of await fs.readdir(source)) {
    await fs.cp(path.join(source, name), path.join(destination, name), copyOptions);
  }
  const targetDir = path.join(destination, 'catalog', 'revisions');
  let batches = 0;
  for (let index = 0; index < revisions.length; index += MAX_BATCH_REVISIONS) {
    const batch = JSON.stringify({format:1, revisions:revisions.slice(index, index + MAX_BATCH_REVISIONS)});
    await fs.writeFile(path.join(targetDir, hash(batch)+'.batch.json'), batch, {flag:'wx'});
    batches++;
  }
  const copy = new Catalog(destination);
  const verified = await copy.scan();
  if (verified.warnings.length || verified.pending || copy.revisions.size !== revisions.length ||
      revisions.some(revision => copy.revisions.get(revision.id)?.checksum !== revision.checksum)) {
    throw Error('归档副本验证失败');
  }
  await fs.writeFile(path.join(destination, 'library.json'), manifest, {flag:'wx'});
  console.log(JSON.stringify({before:sourceFiles.length, after:batches, revisions:revisions.length, destination}));
}

compact(...process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
