// Reuse the verified Electron archive layout, including every native unpack flag.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {getRawHeader,createPackageFromStreams,extractFile} from '@electron/asar';
const [original,source,target,version]=process.argv.slice(2);
if(!version||path.resolve(original)===path.resolve(target))throw Error('Use a separate output archive');
const header=getRawHeader(original).header;
const packageFile=path.join(source,'package.json');
const meta=JSON.parse(await fsp.readFile(packageFile,'utf8'));meta.version=version;await fsp.writeFile(packageFile,JSON.stringify(meta,null,2));
async function* entries(node,base=''){
  for(const [name,item] of Object.entries(node.files||{})){
    const rel=base?base+'/'+name:name;
    if(item.files){yield {type:'directory',path:rel,unpacked:!!item.unpacked};yield* entries(item,rel);}
    else if(item.link)throw Error('Unexpected symlink: '+rel);
    else{
      const file=path.join(source,rel);
      yield {type:'file',path:rel,unpacked:!!item.unpacked,stat:await fsp.stat(file),streamGenerator:()=>fs.createReadStream(file)};
    }
  }
}
const streams=[];for await(const entry of entries(header))streams.push(entry);
await createPackageFromStreams(target,streams);
if(JSON.parse(extractFile(target,'package.json').toString()).version!==version)throw Error('Archive version mismatch');
console.log('Desktop archive and original native module layout preserved:',version);
