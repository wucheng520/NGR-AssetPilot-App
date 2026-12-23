const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');

const host = '127.0.0.1';
function createStandaloneMcp({getTools,version,port=5198}) {
  let active, transition=Promise.resolve();
  const address = () => `http://${host}:${active?.server.address()?.port||port}/mcp`;
  const status = () => ({enabled:active?.server.listening===true,address:address()});
  const serialize = operation => {
    const work=transition.then(operation);
    transition=work.catch(()=>{});
    return work;
  };
  function matchesToken(header,token) {
    const expected=Buffer.from(`Bearer ${token}`);
    const provided=Buffer.from(header||'');
    return provided.length===expected.length && timingSafeEqual(provided,expected);
  }
  function sendError(res,status,message) {
    res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
      ...(status===401?{'WWW-Authenticate':'Bearer'}:{})});
    res.end(JSON.stringify({error:message}));
  }
  async function serve(req,res,state) {
    if (req.url!=='/mcp') return sendError(res,404,'Unknown endpoint');
    const authority=`${host}:${state.server.address()?.port}`;
    if (req.headers.host!==authority || (req.headers.origin&&req.headers.origin!==`http://${authority}`))
      return sendError(res,403,'Invalid Host or Origin');
    if (!matchesToken(req.headers.authorization,state.token)) return sendError(res,401,'Bearer token required');
    res.setHeader('Cache-Control','no-store');
    const tools=new Map(getTools().map(tool=>[tool.name,tool]));
    const sdk=new Server({name:'quick-interface-finder',version},{capabilities:{tools:{}}});
    sdk.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[...tools.values()].map(({name,description,inputSchema})=>({name,description,inputSchema}))}));
    sdk.setRequestHandler(CallToolRequestSchema,async ({params},context)=>{
      const tool=tools.get(params.name);
      if (!tool) return {isError:true,content:[{type:'text',text:'未知快速找界面工具'}]};
      try {
        const signal=AbortSignal.any([state.controller.signal,context.signal]);
        const result=await tool.run(params.arguments||{},{signal});
        return {structuredContent:result,content:[{type:'text',text:JSON.stringify(result)}]};
      } catch(error) {
        return {isError:true,content:[{type:'text',text:error.message}]};
      }
    });
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true,maxRequestBodySize:64*1024});
    res.once('close',()=>void sdk.close().catch(()=>{}));
    await sdk.connect(transport);
    await transport.handleRequest(req,res);
  }
  function enable() {
    return serialize(async()=>{
      if (active) return status();
      const state={token:randomBytes(32).toString('base64url'),controller:new AbortController()};
      state.server=http.createServer((req,res)=>{
        void serve(req,res,state).catch(()=>{
          if (!res.headersSent&&!res.destroyed) sendError(res,500,'MCP request failed');
          else res.destroy();
        });
      });
      await new Promise((resolve,reject)=>{
        state.server.once('error',reject);
        state.server.listen(port,host,()=>{state.server.off('error',reject);resolve();});
      });
      active=state;
      return status();
    });
  }
  function disable() {
    return serialize(async()=>{
      if (active) {
        const {controller,server}=active;
        active=undefined;
        controller.abort();
        await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
      }
      return status();
    });
  }
  return {enable,disable,status,token:()=>active?.token};
}

module.exports={createStandaloneMcp};
