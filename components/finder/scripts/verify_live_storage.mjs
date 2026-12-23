// Explicit local release smoke check. Does not upload, edit, delete or migrate user records.
import {chromium,expect} from '@playwright/test';
import fs from 'node:fs/promises';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage();
  await page.goto('http://localhost:5678');await page.locator('.seek-search').waitFor();
  const session=await (await context.request.get('http://localhost:5678/api/session')).json();
  const projects=await (await context.request.get('http://localhost:5678/api/projects')).json();
  const selected=projects.find(p=>p.recent)||projects[0],pid=selected.id;
  const boot=await (await context.request.get(`http://localhost:5678/api/projects/${pid}/boot`)).json();
  const cat=await (await context.request.get(`http://localhost:5678/api/projects/${pid}/catalog`)).json();
  await page.getByTitle('设置',{exact:true}).click();await expect(page.getByRole('heading',{name:'项目与存储',exact:true})).toBeVisible();
  await page.screenshot({path:'artifacts/0.5.0/live-project-storage.png'});
  const headers={'x-csrf-token':session.csrf};
  const load=await context.request.post(`http://localhost:5678/api/models/load?project=${pid}`,{headers,timeout:300000});
  if(!load.ok())throw Error(await load.text());
  await context.request.post(`http://localhost:5678/api/models/index?project=${pid}`,{headers,timeout:300000});
  const ai=await (await context.request.get(`http://localhost:5678/api/models?project=${pid}`)).json();
  const result={version:session.version,projectCount:projects.length,activeSystemCount:boot.library.records.filter(r=>!r.payload.deleted).length,catalogCount:cat.records.length,modelReady:ai.ready,modelDevice:ai.device,indexed:ai.indexed,settingsVisible:true};
  await fs.writeFile('artifacts/0.5.0/live-smoke.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();}
