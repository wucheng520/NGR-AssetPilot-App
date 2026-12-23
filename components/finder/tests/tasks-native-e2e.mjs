import {_electron as electron,expect} from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'quick-native-theme-'));
const project=path.join(root,'project');await fs.mkdir(project);
const env={...process.env,QUICK_UI_USER_DATA:path.join(root,'app')};delete env.ELECTRON_RUN_AS_NODE;
const executable=process.env.QUICK_TEST_EXE||path.resolve('.local/0.5.3-desktop-build/win-unpacked/快速找界面.exe');
const out='artifacts/0.5.3';await fs.mkdir(out,{recursive:true});
let app;const errors=[];
async function launch(){
  app=await electron.launch({executablePath:executable,env,timeout:120000});
  const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>!!window.quickUI);
  return page;
}
async function close(){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await app.close().catch(()=>{});app=null;}
try{
  let page=await launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]});},project);
  await page.evaluate(()=>window.quickUI.createLibrary({name:'主题验证'}));
  await page.locator('.seek-search').waitFor();
  await page.getByTitle('打开处理任务').click(); await expect(page.locator('.task-center')).toContainText('建立图搜索引'); await page.getByRole('button',{name:'关闭',exact:true}).click(); await page.getByTitle('设置',{exact:true}).click();
  await expect(page.getByRole('button',{name:'浅色主题',exact:true})).toHaveAttribute('aria-pressed','true');
  await page.screenshot({path:out+'/native-light.png',animations:'disabled'});
  await page.getByRole('button',{name:'深色主题',exact:true}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.screenshot({path:out+'/native-dark.png',animations:'disabled'});
  await close();
  page=await launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await page.locator('.seek-search').waitFor();
  await page.getByTitle('打开处理任务').click(); await expect(page.locator('.task-center')).toContainText('建立图搜索引'); await page.getByRole('button',{name:'关闭',exact:true}).click(); await page.getByTitle('设置',{exact:true}).click();
  await page.getByRole('button',{name:'浅色主题',exact:true}).click();
  await close();
  page=await launch();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  assert.deepEqual(errors,[]);
  const result={root,executable,taskEntry:true,defaultLight:true,themeSettings:true,persistAfterTwoRestarts:true,errors};
  await fs.writeFile(out+'/native-theme.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{if(app)await close();}
