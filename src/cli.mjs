#!/usr/bin/env node
import {readFile,writeFile} from "node:fs/promises";
import {normalizeArchive,snapshotAt} from "./index.mjs";
import {createMetaTraderClient,barsFromReceipt} from "./metatrader.mjs";
const [cmd,input,output,arg]=process.argv.slice(2);
const json=async p=>JSON.parse(await readFile(p,"utf8"));
const save=async(p,value)=>writeFile(p,JSON.stringify(value,null,2)+"\n",{flag:"wx",mode:0o600});
if(cmd==="validate"&&input&&output)await save(output,normalizeArchive(await json(input)));
else if(cmd==="snapshot"&&input&&output&&arg)await save(output,snapshotAt(await json(input),arg));
else if(cmd==="map-mt5"&&input&&output&&arg)await save(output,barsFromReceipt(await json(input),await json(arg)));
else if(cmd==="mt5-discover"&&input){
  const c=createMetaTraderClient({endpoint:process.env.MT5_MCP_ENDPOINT,token:process.env.MT5_MCP_TOKEN});
  const server=await c.connect();await save(input,{server,tools:await c.listTools()});
}else if(cmd==="mt5-collect"&&input&&output&&arg){
  const c=createMetaTraderClient({endpoint:process.env.MT5_MCP_ENDPOINT,token:process.env.MT5_MCP_TOKEN});
  await c.connect();await c.listTools();await save(output,await c.collect(input,await json(arg)));
}else{
  console.error("Commands: validate input.json output.json | snapshot input.json output.json AS_OF | map-mt5 receipt.json output.json mapping.json | mt5-discover output.json | mt5-collect TOOL output.json args.json");
  process.exitCode=1;
}
