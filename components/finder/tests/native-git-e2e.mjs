import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const require=createRequire(import.meta.url),{createLibrary}=require('../desktop/library.cjs'),{Catalog}=require('../desktop/catalog.cjs'),{ReadableTree}=require('../desktop/readable-tree.cjs');
const run=promisify(execFile),root=path.resolve('.'),tmp=await fs.mkdtemp(path.join(os.tmpdir(),'qif-native-git-')),a=path.join(tmp,'A'),b=path.join(tmp,'B');
await fs.mkdir(a);await createLibrary(a,'Git 原生验证');
const git=async(cwd,...args)=>(await run('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd,windowsHide:true})).stdout;
await git(a,'init');await git(a,'add','.');await git(a,'commit','-m','empty project');await git(tmp,'clone',a,b);
const env={...process.env,QUICK_UI_USER_DATA:path.join(tmp,'profile'),QUICK_UI_LIBRARY_PATH:a,QUICK_UI_MODEL_PATH:''};delete env.ELECTRON_RUN_AS_NODE;
const app=await electron.launch({args:[root],env,timeout:120000});const errors=[];
try{
 const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.locator('.seek-search').waitFor({timeout:60000});
 assert.equal(new URL(page.url()).protocol,'file:');assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length),1);
 await page.evaluate(()=>{window.gitEvents=[];window.quickUI.onEvent(e=>window.gitEvents.push(e));});
 const folder={id:'folder1',kind:'folder',folderId:'',name:'背包界面',engines:['UI_Inventory'],uiFigma:'https://www.figma.com/design/example',stitchFigma:'',gm:[{id:'gm1',name:'打开背包',description:'测试用途',command:'Open.Inventory'}]};
 await page.evaluate(folder=>window.quickUI.catalogSave({payload:folder,parents:[]}),folder);
 const bytes=(await fs.readFile('demo/queries/00-crop.jpg')).toString('base64');
 await page.evaluate(base64=>window.quickUI.importBytes({base64,name:'原来的文件名.jpg',folderId:'folder1',done:0,total:1}),bytes);
 await expect(page.locator('.seek-work')).toContainText('背包界面');
 assert.ok((await fs.stat(path.join(a,'素材/背包界面/原来的文件名.jpg'))).isFile());
 await git(a,'add','.');await git(a,'commit','-m','folder metadata and image');await git(b,'pull','--ff-only');
 const other=new Catalog(b);await other.scan();const old=other.snapshot.records.find(r=>r.recordId==='folder1');
 await other.save({...old.payload,name:'Git 更新后的背包',engines:['UI_Inventory_Git'],gm:[{id:'gm1',name:'新指令',description:'Git 更新',command:'Open.Inventory.FromGit'}]},old.heads,'另一台电脑');
 const tree=new ReadableTree(b);await tree.sync(true);await tree.close();await git(b,'add','.');await git(b,'commit','-m','update from another checkout');
 const before=await page.evaluate(()=>window.gitEvents.length);await git(a,'pull',b,'HEAD','--ff-only');
 await expect(page.locator('.seek-work')).toContainText('Git 更新后的背包',{timeout:15000});
 await expect(page.locator('.seek-work')).toContainText('UI_Inventory_Git');
 assert.ok(await page.evaluate(before=>window.gitEvents.slice(before).some(e=>e.event==='library-changed'),before));
 // Native IPC still rejects a save against a stale baseline.
 const rejected=await page.evaluate(async folder=>{try{await window.quickUI.catalogSave({payload:folder,parents:[]});return false}catch{return true}},folder);assert.equal(rejected,true);
 await page.getByTitle('设置',{exact:true}).click();await expect(page.getByRole('button',{name:'打开项目文件夹',exact:true})).toBeVisible();
 for(const text of ['团队服务器','打开团队工作空间','成员管理','服务器地址'])assert.equal(await page.getByText(text,{exact:true}).count(),0);
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 assert.deepEqual(errors,[]);await fs.mkdir('artifacts/0.6.0',{recursive:true});await page.screenshot({path:'artifacts/0.6.0/native-git.png'});
 const report={nativeFileURL:page.url(),singleWindow:true,noServerUI:true,nativeImport:true,originalFilename:true,folderMetadata:true,actualGitPullRefresh:true,staleSaveRejected:true,errors,project:a};await fs.writeFile('artifacts/0.6.0/native-git.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});}
