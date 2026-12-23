import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'nas-native-'));
const env={...process.env,QUICK_UI_USER_DATA:path.join(root,'app')};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({...(process.env.QUICK_TEST_EXE?{executablePath:process.env.QUICK_TEST_EXE,args:[]}:{args:[path.resolve('.')]}),env,timeout:120000});
try{
  const w=await app.firstWindow();await w.waitForFunction(()=>!!window.quickUI);
  const opened=app.waitForEvent('window');
  await w.evaluate(()=>window.quickUI.openTeamServer({url:'http://localhost:5678'}));
  const team=await opened;await team.waitForFunction(()=>!!window.quickStorage);
  await app.evaluate(({dialog},root)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[root]});},root);
  const selected=await team.evaluate(()=>window.quickStorage.chooseDirectory());
  if(selected!==root)throw Error('Native directory bridge did not return the selected path');
  const access=await team.evaluate(()=>({node:typeof window.require,fullBridge:typeof window.quickUI?.openDataFolder}));
  if(access.node!=='undefined')throw Error('Node integration must remain disabled');
  console.log(JSON.stringify({nativeDirectoryBridge:true,nodeDisabled:true,dialogResultMocked:true,executable:process.env.QUICK_TEST_EXE||'source'}));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
