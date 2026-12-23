const { randomUUID } = require('node:crypto');
const Ajv = require('ajv');

const string = (maxLength) => ({type:'string',maxLength});
const id = {type:'string',pattern:'^[a-zA-Z0-9_-]{1,160}$'};
const kind = {enum:['group','system','project']};
const object = (properties, required = [], more = {}) => ({
  type:'object',properties,required,additionalProperties:false,...more,
});
const fields = {
  name:{...string(300),minLength:1,pattern:'\\S'},
  engines:{type:'array',maxItems:100,items:string(500)},
  uiFigma:string(2000),
  assemblyFigma:string(2000),
  stitchFigma:string(2000),
  maintainer:string(200),
  gm:{type:'array',maxItems:100,items:object({
    id:{...id,pattern:'^[a-zA-Z0-9_-]{1,100}$'},
    name:string(300),description:string(3000),command:string(10000),
  },['name','description','command'])},
};
const schemas = {
  search:object({query:string(1000),kind,parentId:{anyOf:[id,{const:''}]},limit:{type:'integer',minimum:1,maximum:100}}),
  get:object({id},['id']),
  create:object({kind,parentId:id,...fields},['kind','name']),
  update:object({id,heads:{type:'array',items:id,minItems:1,maxItems:100,uniqueItems:true},
    changes:object(fields,[],{minProperties:1})},['id','heads','changes']),
};
const ajv = new Ajv({ownProperties:true});
const validators = Object.fromEntries(Object.entries(schemas).map(([name,schema])=>[name,ajv.compile(schema)]));
const captions = {group:'组',system:'系统',project:'工程'};
const sameHeads = (a,b) => a.length===b.length && a.every(id=>b.includes(id));

function visibleRows(systems, catalog) {
  const rows = new Map(catalog.filter(row=>row.payload.kind==='folder').map(row=>[
    row.recordId,{...row,kind:row.payload.folderType==='project'?'project':'group'},
  ]));
  for (const row of systems) rows.set(row.recordId,{...row,kind:'system'});
  // Legacy folders without a folderType remain available as groups.
  return new Map([...rows].filter(([,row])=>{
    const seen = new Set();
    for (let ancestor=row;ancestor;) {
      if (ancestor.payload.deleted || seen.has(ancestor.recordId)) return false;
      seen.add(ancestor.recordId);
      ancestor = rows.get(ancestor.payload.folderId);
    }
    return true;
  }));
}

function projectRow({kind,recordId,payload,heads,revisionId,conflict,updatedAt}) {
  return {
    id:recordId,kind,parentId:payload.folderId||'',heads:[...heads],revisionId,conflict,updatedAt,
    name:payload.name,engines:payload.engines||[],uiFigma:payload.uiFigma||'',assemblyFigma:payload.assemblyFigma||'',stitchFigma:payload.stitchFigma||'',
    gm:payload.gm||[],maintainer:payload.maintainer||'',
  };
}

function normalizeFields(values) {
  const result = Object.fromEntries(Object.keys(fields).filter(key=>Object.hasOwn(values,key)).map(key=>[key,values[key]]));
  if (result.name) result.name=result.name.trim();
  for (const key of ['uiFigma','stitchFigma','assemblyFigma']) {
    if (!result[key]) continue;
    let url;
    try {url=new URL(result[key]);} catch {throw Error('请填写有效的 Figma 链接');}
    if (url.protocol!=='https:' || !['figma.com','www.figma.com'].includes(url.hostname) || url.username || url.password || url.port)
      throw Error('请填写 https://www.figma.com/ 开头的 Figma 链接');
    result[key]=url.href;
  }
  if (result.gm) {
    result.gm=result.gm.map(entry=>({...entry,id:entry.id||randomUUID()}));
    if (new Set(result.gm.map(entry=>entry.id)).size!==result.gm.length) throw Error('GM 指令 ID 重复');
  }
  return result;
}

function searchText(payload) {
  const groups = [payload,...(payload.screens||[])];
  return [payload.category,payload.description,...(payload.tags||[]),...(payload.aliases||[]),
    ...groups.flatMap(item=>[item.name,item.maintainer,item.uiFigma,item.stitchFigma,item.assemblyFigma,...(item.engines||[]),
      ...(item.gm||[]).flatMap(entry=>[entry.name,entry.description,entry.command])]),
  ].filter(Boolean).join('\n').toLocaleLowerCase();
}

function buildFinderTools({begin,snapshot,queue,confirm,save}) {
  const read = async () => {
    const state = await snapshot();
    return {...state,rows:visibleRows(state.systems,state.catalog)};
  };
  const lookup = (rows,id) => {
    const row=rows.get(id);
    if (!row) throw Error('找不到这条资料，请重新搜索');
    return row;
  };
  const lineage = (state,id) => {
    const chain=[];
    while (id) {
      const row=lookup(state.rows,id);
      if (row.conflict) throw Error('资料或上级组存在冲突，请在快速找界面中处理后重试');
      chain.push([id,[...row.heads].sort()]);
      id=row.payload.folderId;
    }
    return JSON.stringify(chain);
  };
  async function mutate(action,args,{signal}={}) {
    const updating=action==='update';
    const changes=normalizeFields(updating?args.changes:args);
    const state=await queue(read);
    signal?.throwIfAborted();
    if (!state.writable) throw Error('当前资料库为只读，无法保存');
    const current=updating?lookup(state.rows,args.id):null;
    const kind=updating?current.kind:args.kind;
    const parentId=updating?current.payload.folderId||'':args.parentId||'';
    if (current&&!sameHeads(current.heads,args.heads)) throw Error('资料已更新，请重新获取后重试');
    if (!updating&&parentId&&lookup(state.rows,parentId).kind!=='group') throw Error('只能在组内新建资料');
    if (kind==='system'&&parentId.length>100) throw Error('所属组 ID 超过系统资料支持的长度');
    const chainStart=current?.recordId||parentId;
    const baseline=lineage(state,chainStart);
    const name=current?.payload.name||changes.name;
    const parent=parentId?lookup(state.rows,parentId).payload.name:'资料库根目录';
    const preview=JSON.stringify(changes,(key,value)=>key==='gm'?value.map(({id,...entry})=>entry):value,2)
      .replace(/[\u202a-\u202e\u2066-\u2069]/g,char=>`\\u${char.charCodeAt(0).toString(16)}`);
    if (preview.length>4000) throw Error('请缩小本次修改范围，确保能在确认窗口查看全部内容');
    const approved=await confirm({
      operation:updating?'更新':'新建',kind:captions[kind],name,parent,library:state.name,preview,signal,
    });
    if (!approved) return {status:'cancelled'};
    return queue(async()=>{
      signal?.throwIfAborted();
      const fresh=await read();
      if (fresh.identity!==state.identity || fresh.generation!==state.generation || lineage(fresh,chainStart)!==baseline)
        throw Error('资料库或资料已更新，请重新获取后重试');
      if (!fresh.writable) throw Error('当前资料库为只读，无法保存');
      let payload;
      if (updating) payload={...fresh.rows.get(args.id).payload,...changes};
      else if (kind==='system') payload={id:randomUUID(),aliases:[],category:'',tags:[],description:'',gm:[],screens:[],
        ...(parentId?{folderId:parentId}:{}),...changes};
      else payload={id:randomUUID(),kind:'folder',folderType:kind,folderId:parentId,...changes};
      signal?.throwIfAborted();
      const revision=await save(kind,payload,current?.heads||[]);
      return {status:updating?'updated':'created',record:projectRow({
        kind,recordId:revision.recordId,payload:revision.payload,heads:[revision.id],revisionId:revision.id,
        conflict:false,updatedAt:revision.createdAt,
      })};
    });
  }
  const actions = {
    search:async ({query='',kind,parentId,limit=20})=>{
      const state=await queue(read);
      const terms=query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
      const matches=[];
      for (const row of state.rows.values()) {
        if (kind&&row.kind!==kind || parentId!==undefined&&(row.payload.folderId||'')!==parentId) continue;
        const haystack=searchText(row.payload);
        if (terms.every(term=>haystack.includes(term))) matches.push(row);
      }
      const queryName=query.trim().toLocaleLowerCase();
      matches.sort((a,b)=>Number(b.payload.name.toLocaleLowerCase()===queryName)-Number(a.payload.name.toLocaleLowerCase()===queryName)
        || a.payload.name.localeCompare(b.payload.name,'zh-CN') || a.recordId.localeCompare(b.recordId));
      return {libraryId:state.identity,total:matches.length,records:matches.slice(0,limit).map(projectRow)};
    },
    get:async ({id})=>{
      const state=await queue(read);
      return {libraryId:state.identity,record:projectRow(lookup(state.rows,id))};
    },
    create:(args,context)=>mutate('create',args,context),
    update:(args,context)=>mutate('update',args,context),
  };
  const descriptions = {
    search:'在当前快速找界面资料库按名称、工程名、Figma、GM 或维护者搜索组、系统和工程。',
    get:'读取组、系统或工程的资料和当前修订标识 heads。',
    create:'在当前资料库根目录或指定组内新建组、系统或工程。每次新建需要在桌面确认。',
    update:'按当前 heads 修改名称、工程名、UI/拼接 Figma、GM 或维护者。每次更新需要在桌面确认。',
  };
  return Object.entries(actions).map(([action,run])=>({
    name:`finder_${action}`,description:descriptions[action],inputSchema:schemas[action],
    run:async (args={},context)=>{
      const validate=validators[action];
      if (!validate(args)) throw Error('参数无效：'+ajv.errorsText(validate.errors));
      const input=JSON.parse(JSON.stringify(args));
      return begin(()=>run(input,context));
    },
  }));
}

module.exports = {buildFinderTools};
