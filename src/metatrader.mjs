import {digest,normalizeArchive,timestamp,text} from "./data.mjs";

const endpoints=new Set(["https://www.metatrader.com/mcp","http://127.0.0.1:22346/mcp"]);
const readTools=new Set(["marketdata_symbol_search","marketdata_symbol_get","marketdata_symbol_history","marketdata_symbol_income_statement","marketdata_symbol_news","get_chart_history","get_chart_ticks_history"]);
function checkTool(name){if(!readTools.has(name))throw new Error("tool is outside read-only research allowlist");}
export function createMetaTraderClient({endpoint="https://www.metatrader.com/mcp",token,fetchImpl=fetch}={}){
  if(!endpoints.has(endpoint))throw new Error("unsupported endpoint");
  text(token,"token");
  if(/[\r\n]/.test(token))throw new Error("invalid token");
  let id=0,session,version="2025-03-26",ready=false;
  const advertised=new Set();
  async function rpc(method,params,notification=false){
    const request={jsonrpc:"2.0",method,params,...(notification?{}:{id:++id})};
    const headers={"Authorization":"Bearer "+token,"Content-Type":"application/json","Accept":"application/json, text/event-stream","MCP-Protocol-Version":version};
    if(session)headers["Mcp-Session-Id"]=session;
    const response=await fetchImpl(endpoint,{method:"POST",headers,body:JSON.stringify(request),redirect:"error",signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new Error("MCP HTTP "+response.status);
    session=response.headers.get("mcp-session-id")||session;
    if(notification){await response.body?.cancel();return;}
    let message;
    const type=response.headers.get("content-type")||"";
    if(type.includes("application/json"))message=await response.json();
    else if(type.includes("text/event-stream")){
      const reader=response.body.getReader(),decoder=new TextDecoder();let buffer="";
      try{
        while(!message){
          const {done,value}=await reader.read();if(done)break;
          buffer+=decoder.decode(value,{stream:true});
          if(buffer.length>16*1024*1024)throw new Error("MCP event too large");
          let boundary;
          while((boundary=buffer.search(/\r?\n\r?\n/))>=0){
            const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+(buffer.slice(boundary).startsWith("\r\n\r\n")?4:2));
            const data=frame.split(/\r?\n/).filter(x=>x.startsWith("data:")).map(x=>x.slice(5).trimStart()).join("\n");
            if(data){const candidate=JSON.parse(data);if(candidate.id===request.id){message=candidate;break;}}
          }
        }
      }finally{await reader.cancel();}
    }else throw new Error("unsupported MCP content type");
    if(!message||message.jsonrpc!=="2.0"||message.id!==request.id||message.error||!Object.hasOwn(message,"result"))throw new Error("MCP RPC failed: "+method);
    return message.result;
  }
  return {
    async connect(){
      if(ready)throw new Error("already connected");
      const init=await rpc("initialize",{protocolVersion:version,capabilities:{},clientInfo:{name:"financial-research-sdk",version:"0.1.0"}});
      if(!["2025-03-26","2025-06-18","2025-11-25"].includes(init.protocolVersion))throw new Error("unsupported MCP version");
      version=init.protocolVersion;await rpc("notifications/initialized",{},true);ready=true;
      return {protocolVersion:version,serverInfo:init.serverInfo};
    },
    async listTools(){
      if(!ready)throw new Error("connect first");
      const found=[],seen=new Set();let cursor;advertised.clear();
      do{
        const page=await rpc("tools/list",cursor?{cursor}:{});
        if(!Array.isArray(page.tools))throw new Error("invalid tools page");
        for(const tool of page.tools)if(readTools.has(tool.name)){advertised.add(tool.name);found.push(tool);}
        cursor=page.nextCursor;
        if(cursor&&seen.has(cursor))throw new Error("repeated cursor");
        if(cursor)seen.add(cursor);
      }while(cursor);
      return found;
    },
    async collect(name,args){
      checkTool(name);
      if(!ready||!advertised.has(name))throw new Error("tool must be advertised by connected server");
      if(!args||typeof args!=="object"||Array.isArray(args))throw new Error("explicit arguments required");
      const result=await rpc("tools/call",{name,arguments:args});
      if(result.isError===true)throw new Error("MCP tool error");
      const payload={schema:"financial-mcp-receipt/v1",endpoint,tool:name,arguments:args,retrievedAt:new Date().toISOString(),result};
      return {...payload,receiptDigest:digest(payload)};
    }
  };
}
function at(value,path){
  if(!Array.isArray(path))throw new Error("explicit field path required");
  for(const key of path){
    if(!value||typeof value!=="object"||!Object.hasOwn(value,key))throw new Error("missing mapped field");
    value=value[key];
  }
  return value;
}
function time(v,format){
  if(format==="iso")return timestamp(v);
  if(!["epoch_seconds","epoch_milliseconds"].includes(format)||!Number.isSafeInteger(v))throw new Error("explicit timestamp format required");
  return new Date(v*(format==="epoch_seconds"?1000:1)).toISOString();
}
// Caller maps the actual advertised response schema. Newly retrieved history
// receives retrieval-only availability, never retroactive timestamps.
export function barsFromReceipt(receipt,mapping){
  const {receiptDigest,...p}=receipt??{};
  if(p.schema!=="financial-mcp-receipt/v1"||digest(p)!==receiptDigest||!endpoints.has(p.endpoint))throw new Error("invalid receipt");
  if(!["marketdata_symbol_history","get_chart_history"].includes(p.tool))throw new Error("not a history receipt");
  if(at(p.arguments,mapping.requestSymbolPath)!==text(mapping.providerSymbol,"providerSymbol"))throw new Error("symbol mismatch");
  let source=at(p.result,mapping.responsePath);
  if(mapping.responseEncoding==="json_text"){if(typeof source!=="string")throw new Error("expected JSON text");source=JSON.parse(source);}
  else if(mapping.responseEncoding!=="object")throw new Error("explicit response encoding required");
  const rows=at(source,mapping.rowsPath);
  if(!Array.isArray(rows)||!rows.length)throw new Error("nonempty bars required");
  const bars=rows.map(row=>{
    const get=k=>at(row,mapping.fields[k]);
    const start=time(get("start"),mapping.timestampFormat);
    let end;
    if(mapping.fields.end)end=time(get("end"),mapping.timestampFormat);
    else{
      if(!Number.isSafeInteger(mapping.durationSeconds)||mapping.durationSeconds<=0)throw new Error("duration required");
      end=new Date(Date.parse(start)+mapping.durationSeconds*1000).toISOString();
    }
    return {start,end,open:get("open"),high:get("high"),low:get("low"),close:get("close"),volume:get("volume")};
  });
  return normalizeArchive({schema:"financial-bars/v1",instrument:mapping.instrument,provider:mapping.provider,
    sourceRef:"sha256:"+receiptDigest+";mapping:"+digest(mapping),rightsBasis:mapping.rightsBasis,retrievedAt:p.retrievedAt,availability:"retrieval_only",bars});
}
