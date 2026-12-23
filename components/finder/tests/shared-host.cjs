const {createApp}=require('../server/app.cjs');
(async()=>{
  const app=await createApp({dataDir:process.argv[2],localQuickStart:true});
  const res=await app.inject('/api/session');
  const headers={cookie:res.cookies.map(c=>`${c.name}=${encodeURIComponent(c.value)}`).join('; '),'x-csrf-token':res.json().csrf};
  process.on('message',async msg=>{
    try{
      if(msg.op==='close'){await app.close();process.send({id:msg.id,result:{}});process.disconnect();return;}
      const res=await app.inject({...msg.request,headers:{...headers,...msg.request.headers}});
      process.send({id:msg.id,result:{status:res.statusCode,body:res.json()}});
    }catch(e){process.send({id:msg.id,error:e.message});}
  });
  process.send({ready:true});
})().catch(e=>{console.error(e);process.exit(1);});
