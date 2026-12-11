import {normalizeArchive,evaluateReplay} from "../src/index.mjs";
const bars=Array.from({length:8},(_,i)=>{
 const start=new Date(Date.UTC(2025,0,1,i)).toISOString();
 const end=new Date(Date.UTC(2025,0,1,i+1)).toISOString();
 return {start,end,availableAt:end,open:100+i,high:103+i,low:99+i,close:101+i,volume:1000};
});
const archive=normalizeArchive({schema:"financial-bars/v1",instrument:"SYNTHETIC",provider:"example",sourceRef:"synthetic://example",rightsBasis:"generated fixture",retrievedAt:bars.at(-1).end,availability:"declared_point_in_time",bars});
const result=evaluateReplay(archive,{from:bars[0].start,asOf:archive.retrievedAt,decisionId:"example-long-on-observation",decide:()=>"long",costBps:10,slippageBps:5});
console.log(JSON.stringify({synthetic:true,metrics:result.metrics,status:result.status,digest:result.resultDigest},null,2));
