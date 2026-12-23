const fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process');
async function exists(p){return !!await fs.stat(p).catch(()=>null);}
async function locate({executable,sourceRoot,packaged}){
  for(const root of [path.dirname(path.dirname(executable)),path.dirname(executable)]){
    const serverRoot=path.join(root,'服务端');
    if(await exists(path.join(serverRoot,'server/start.cjs')))return {root,serverRoot,node:path.join(serverRoot,'bin/node.exe')};
  }
  if(!packaged&&await exists(path.join(sourceRoot,'server/start.cjs')))return {root:sourceRoot,serverRoot:sourceRoot,node:process.env.QUICK_UI_NODE||'node'};
  throw Error('本机服务文件缺失。请保留完整便携版文件夹，不要单独复制 EXE。');
}
async function health(url,expected){
  let r;
  try{r=await fetch(url+'/health',{signal:AbortSignal.timeout(2000)});}catch(e){
    if(e.cause?.code==='ECONNREFUSED')return null;
    throw Error('本机服务连接异常：'+e.message);
  }
  let data;try{data=await r.json();}catch{throw Error('本机端口被其他程序占用，请检查端口。');}
  if(!r.ok||data.application!=='quick-interface-team')throw Error('本机端口被其他程序占用，请检查端口。');
  if(data.version!==expected)throw Error(`本机服务仍为 ${data.version||'未知版本'}，当前 EXE 为 ${expected}。请退出旧版并先更新原便携版目录。`);
  return data;
}
async function ensure({location,port=5678,dataPath,allowNewDataPath=false,expectedVersion,logRoot,onPhase=()=>{},timeout=45000}){
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('本机服务端口无效');
  const url='http://localhost:'+port;
  onPhase('正在连接本机工作区…');
  if(await health(url,expectedVersion))return {url,started:false};
  if(dataPath&&!allowNewDataPath&&!await exists(path.join(dataPath,'team.sqlite')))throw Error('已保存的本机工作区不存在，请选择包含 team.sqlite 的原工作区目录。');
  const dir=path.resolve(dataPath||path.join(location.serverRoot,'server-data'));
  await fs.mkdir(dir,{recursive:true});await fs.mkdir(logRoot,{recursive:true});
  const log=path.join(logRoot,'service-'+Date.now()+'.log'),output=await fs.open(log,'a');
  onPhase('正在启动本机服务…');
  let child,exit;
  try{
    child=spawn(location.node,[path.join(location.serverRoot,'server/start.cjs')],{cwd:location.serverRoot,detached:true,windowsHide:true,stdio:['ignore',output.fd,output.fd],env:{...process.env,QUICK_TEAM_PORT:String(port),QUICK_TEAM_DATA:dir}});
    child.on('error',e=>{exit=e.message;});child.on('exit',code=>{exit='退出码 '+code;});child.unref();
  }finally{await output.close();}
  const start=Date.now();
  while(Date.now()-start<timeout){
    await new Promise(r=>setTimeout(r,250));
    if(await health(url,expectedVersion))return {url,started:true,dataPath:dir};
    if(exit&&Date.now()-start>3000)throw Error('本机服务启动失败：'+exit+'。日志：'+log);
  }
  throw Error('本机服务启动超时。日志：'+log);
}
module.exports={locate,health,ensure};
