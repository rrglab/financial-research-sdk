import test from "node:test";
import assert from "node:assert/strict";
import {normalizeArchive,snapshotAt,fromCsv,digest,evaluateReplay,chronologicalSplit} from "../src/index.mjs";
import {createMetaTraderClient,barsFromReceipt} from "../src/metatrader.mjs";
const bars=Array.from({length:4},(_,i)=>({start:new Date(Date.UTC(2025,0,1,i)).toISOString(),end:new Date(Date.UTC(2025,0,1,i+1)).toISOString(),availableAt:new Date(Date.UTC(2025,0,1,i+1)).toISOString(),open:100,high:102,low:99,close:101,volume:5}));
const archive={schema:"financial-bars/v1",instrument:"TEST",provider:"fixture",sourceRef:"fixture://bars",rightsBasis:"synthetic",retrievedAt:bars.at(-1).end,availability:"declared_point_in_time",bars};
test("canonical archive is stable, timestamp-aware and source-bound",()=>{
 const a=normalizeArchive(archive);assert.equal(a.archiveDigest,normalizeArchive({...archive,bars:[...bars].reverse()}).archiveDigest);
 assert.equal(normalizeArchive(a).archiveDigest,a.archiveDigest);
 assert.throws(()=>normalizeArchive({...a,sourceRef:"other"}),/digest/);
 assert.throws(()=>normalizeArchive({...archive,rightsBasis:""}),/rightsBasis/);
 assert.throws(()=>normalizeArchive({...archive,retrievedAt:"2025-02-30T00:00:00Z"}),/calendar/);
});
test("rejects duplicate, overlapping, impossible and malformed bars",()=>{
 assert.throws(()=>normalizeArchive({...archive,bars:[...bars,bars[0]]}),/duplicate/);
 assert.throws(()=>normalizeArchive({...archive,bars:[bars[0],{...bars[1],start:"2025-01-01T00:30:00Z"}]}),/overlap/);
 assert.throws(()=>normalizeArchive({...archive,bars:[{...bars[0],availableAt:bars[0].start}]}),/availability/);
 assert.throws(()=>normalizeArchive({...archive,bars:[{...bars[0],high:90}]}),/OHLC/);
});
test("retrieval-only archives cannot pretend history was observed before download",()=>{
 const a={...archive,availability:"retrieval_only"};
 assert.equal(snapshotAt(a,bars[2].end).bars.length,0);
 assert.equal(snapshotAt(a,archive.retrievedAt).bars.length,4);
 let calls=0;const r=evaluateReplay(a,{from:bars[0].start,asOf:a.retrievedAt,decisionId:"x",decide:()=>{calls++;return "long";}});
 assert.equal(calls,0);assert.equal(r.status,"INSUFFICIENT_EVIDENCE");assert.equal(r.metrics.candidate,null);
});
test("replay history excludes current and later bars; costs reduce results",()=>{
 const opts={from:bars[0].start,asOf:archive.retrievedAt,decisionId:"fixture",decide:({at,history})=>{assert.ok(history.every(b=>b.availableAt<=at&&b.end<=at));return "long";}};
 const free=evaluateReplay(archive,opts),paid=evaluateReplay(archive,{...opts,costBps:10,slippageBps:5});
 assert.equal(free.rows[0].action,"abstain");assert.equal(free.metrics.trades,3);assert.equal(free.metrics.coverage,.75);
 assert.ok(paid.metrics.candidate.totalReturn<free.metrics.candidate.totalReturn);
 assert.equal(free.resultDigest,evaluateReplay(archive,opts).resultDigest);
 assert.throws(()=>evaluateReplay(archive,{...opts,decide:()=>"order"}),/decision/);
});
test("chronological split excludes labels unavailable during training",()=>{
 const s=chronologicalSplit(archive,{trainEnd:bars[0].end,testStart:bars[2].start,asOf:archive.retrievedAt});
 assert.equal(s.train.length,1);assert.equal(s.test.length,2);
 assert.throws(()=>chronologicalSplit(archive,{trainEnd:bars[2].start,testStart:bars[2].start,asOf:archive.retrievedAt}),/separation/);
});
test("strict CSV is equivalent to native archive",()=>{
 const csv="start,end,availableAt,open,high,low,close,volume\n"+bars.map(b=>Object.values(b).join(",")).join("\n");
 assert.equal(fromCsv(csv,archive).archiveDigest,normalizeArchive(archive).archiveDigest);
 assert.throws(()=>fromCsv(csv.replace(",100,",",,"),archive),/CSV/);
});
test("MT5 mocked handshake filters tools and receipt maps without retroactive availability",async()=>{
 const calls=[];
 const fetchImpl=async(_url,o)=>{
  const q=JSON.parse(o.body);calls.push(q);assert.equal(o.redirect,"error");
  if(q.method==="notifications/initialized")return new Response(null,{status:202});
  const result=q.method==="initialize"?{protocolVersion:"2025-03-26",serverInfo:{name:"fixture"}}:q.method==="tools/list"?{tools:[{name:"marketdata_symbol_history"},{name:"trade_send_market_order"}]}:{structuredContent:{bars:[[bars[0].start,100,102,99,101,5]]}};
  return new Response(JSON.stringify({jsonrpc:"2.0",id:q.id,result}),{headers:{"Content-Type":"application/json"}});
 };
 const c=createMetaTraderClient({token:"fixture",fetchImpl});await c.connect();
 assert.equal((await c.listTools()).length,1);
 await assert.rejects(c.collect("trade_send_market_order",{}),/allowlist/);
 await assert.rejects(c.collect("marketdata_symbol_get",{}),/advertised/);
 const receipt=await c.collect("marketdata_symbol_history",{symbol:"TEST"});
 const mapping={instrument:"TEST",provider:"fixture",providerSymbol:"TEST",requestSymbolPath:["symbol"],responsePath:["structuredContent"],responseEncoding:"object",rowsPath:["bars"],fields:{start:[0],open:[1],high:[2],low:[3],close:[4],volume:[5]},timestampFormat:"iso",durationSeconds:3600,rightsBasis:"synthetic"};
 const a=barsFromReceipt(receipt,mapping);assert.equal(a.bars[0].availableAt,receipt.retrievedAt);assert.equal(a.availability,"retrieval_only");
 assert.throws(()=>barsFromReceipt({...receipt,tool:"other"},mapping),/receipt/);
 assert.throws(()=>barsFromReceipt(receipt,{...mapping,providerSymbol:"OTHER"}),/symbol/);
 assert.equal(calls.filter(x=>x.method==="tools/call").length,1);
 assert.throws(()=>createMetaTraderClient({endpoint:"https://other.example",token:"fixture"}),/endpoint/);
});
test("MCP handles SSE and paginated discovery",async()=>{
 let pages=0;
 const fetchImpl=async(_url,o)=>{
  const q=JSON.parse(o.body);
  if(q.method==="notifications/initialized")return new Response(null,{status:202});
  let result;
  if(q.method==="initialize")result={protocolVersion:"2025-06-18",serverInfo:{name:"fixture"}};
  else{pages++;result=pages===1?{tools:[{name:"marketdata_symbol_history"}],nextCursor:"next"}:{tools:[{name:"marketdata_symbol_get"}]};}
  return new Response("event: message\ndata: "+JSON.stringify({jsonrpc:"2.0",id:q.id,result})+"\n\n",{headers:{"Content-Type":"text/event-stream"}});
 };
 const c=createMetaTraderClient({token:"fixture",fetchImpl});await c.connect();assert.equal((await c.listTools()).length,2);
});
