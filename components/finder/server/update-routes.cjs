const path=require('node:path'),fs=require('node:fs');
const {Updater}=require('../desktop/updater.cjs');
module.exports=({app,store,admin,local,fail})=>{
 const candidate=path.resolve(__dirname,'../..'),root=fs.existsSync(path.join(candidate,'服务端/server/start.cjs'))?candidate:null;
 const updater=new Updater({root,cache:path.join(store.dir,'updates'),current:require('../package.json').version,script:path.join(__dirname,'../desktop/apply-update.ps1')});
 app.post('/api/updater',async req=>{if(!local(req))fail(403,'请在服务器本机检查和安装更新');admin(req);const a=req.body||{};if(!['status','source','check','download','install'].includes(a.action))fail(400,'未知更新操作');return updater[a.action](a.repository);});
};
