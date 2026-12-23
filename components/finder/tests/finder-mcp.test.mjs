import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import http from 'node:http';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const require=createRequire(import.meta.url);

test('standalone MCP is off until enabled and requires its local token',async t=>{
  const {createStandaloneMcp}=require('../desktop/finder-mcp.cjs');
  const mcp=createStandaloneMcp({port:0,version:'0.7.5',getTools:()=>[{
    name:'finder_get',description:'Read an isolated fixture',
    inputSchema:{type:'object',properties:{id:{type:'string'}},required:['id']},
    run:async args=>({id:args.id}),
  }]});
  t.after(()=>mcp.disable());
  assert.equal(mcp.status().enabled,false);
  await mcp.enable();
  const {address}=mcp.status();
  const token=mcp.token();
  assert.ok(token.length>=32);
  assert.equal((await fetch(address)).status,401);
  assert.equal((await fetch(address,{headers:{Authorization:`Bearer ${token}`,Origin:'https://example.com'}})).status,403);
  const wrongHost=await new Promise((resolve,reject)=>{
    http.get(address,{headers:{Authorization:`Bearer ${token}`,Host:'example.com'}},response=>{
      response.resume();
      resolve(response.statusCode);
    }).on('error',reject);
  });
  assert.equal(wrongHost,403);
  const client=new Client({name:'finder-local-test',version:'0.0.1'});
  const transport=new StreamableHTTPClientTransport(new URL(address),{requestInit:{headers:{Authorization:`Bearer ${token}`}}});
  try {
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name),['finder_get']);
    assert.deepEqual((await client.callTool({name:'finder_get',arguments:{id:'test'}})).structuredContent,{id:'test'});
  } finally {await client.close();await transport.close();}
  await mcp.disable();
  assert.equal(mcp.status().enabled,false);
  await assert.rejects(fetch(address));
  await mcp.enable();
  assert.notEqual(mcp.token(),token);
});
