const {lease}=require('../server/shared-storage.cjs');
const fs=require('node:fs/promises');
(async()=>{
  try{await lease(process.argv[2],async check=>{
    process.send({claimed:true});
    await new Promise(r=>setTimeout(r,Number(process.argv[3])));await check();
    await fs.appendFile(process.argv[2]+'.results','published\n');
  },{stale:5000,update:1000});process.send({done:true});}
  catch(e){process.send({error:e.code||e.message});}
  process.disconnect();
})();
