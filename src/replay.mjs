import {normalizeArchive,timestamp,number,digest} from "./data.mjs";

// Iterate only observations declared available by each decision time.
// The current bar is used solely by the retrospective outcome evaluator.
export function evaluateReplay(input,{asOf,from,decide,decisionId,costBps=0,slippageBps=0}={}){
  const a=normalizeArchive(input),cutoff=timestamp(asOf,"asOf"),start=timestamp(from,"from");
  if(start>=cutoff)throw new Error("from must precede asOf");
  if(typeof decide!=="function"||typeof decisionId!=="string"||!decisionId.trim())throw new Error("decision function and identity required");
  number(costBps,"costBps",{min:0,max:10000});number(slippageBps,"slippageBps",{min:0,max:9999});
  const costs=costBps/10000,slip=slippageBps/10000;
  const rows=[];
  for(const target of a.bars.filter(b=>b.start>=start&&b.availableAt<=cutoff)){
    const history=a.bars.filter(b=>b.end<=target.start&&b.availableAt<=target.start);
    // No declared point-in-time history: abstain; do not invent data availability.
    const action=history.length?decide(Object.freeze({instrument:a.instrument,at:target.start,history:Object.freeze(history.map(b=>Object.freeze({...b})))})):"abstain";
    if(!["long","flat","abstain"].includes(action))throw new Error("decision must be long, flat or abstain");
    // Illustrative same-bar open/close fills, not proof of executable liquidity.
    const gross=target.close/target.open-1;
    const longNet=target.close*(1-slip)*(1-costs)/(target.open*(1+slip)*(1+costs))-1;
    rows.push({at:target.start,outcomeAvailableAt:target.availableAt,historyCount:history.length,action,
      outcomeReturn:gross,netReturn:action==="long"?longNet:0,alwaysLongReturn:longNet});
  }
  const invested=rows.filter(r=>r.action==="long");
  const answered=rows.filter(r=>r.action!=="abstain");
  const equity=values=>{
    let value=1,peak=1,drawdown=0;
    for(const ret of values){
      value*=1+ret;
      if(!Number.isFinite(value))throw new Error("nonfinite compounded value");
      peak=Math.max(peak,value);drawdown=Math.max(drawdown,1-value/peak);
    }
    return {totalReturn:value-1,maxDrawdown:drawdown};
  };
  const payload={schema:"financial-replay/v1",instrument:a.instrument,archiveDigest:a.archiveDigest,
    availability:a.availability,asOf:cutoff,from:start,decisionId,costBps,slippageBps,
    status:answered.length?"RETROSPECTIVE_SIMULATION":"INSUFFICIENT_EVIDENCE",
    metrics:{bars:rows.length,decisions:answered.length,abstentions:rows.length-answered.length,trades:invested.length,
      coverage:rows.length?answered.length/rows.length:null,
      winRate:invested.length?invested.filter(r=>r.netReturn>0).length/invested.length:null,
      candidate:answered.length?equity(rows.map(r=>r.netReturn)):null,
      alwaysLong:rows.length?equity(rows.map(r=>r.alwaysLongReturn)):null,
      cash:{totalReturn:0,maxDrawdown:0}},rows,
    limitations:["Illustrative open-to-close fills; no liquidity or market impact model","Availability and source rights are caller declarations, not independently verified","No strategy selection, live execution, investment advice or validated alpha","Callback may use external information; caller must freeze and audit it"]};
  return {...payload,resultDigest:digest(payload)};
}

export function chronologicalSplit(input,{trainEnd,testStart,asOf}){
  const a=normalizeArchive(input),end=timestamp(trainEnd),start=timestamp(testStart),cutoff=timestamp(asOf);
  if(end>=start||start>=cutoff)throw new Error("strict chronological train/test separation required");
  return {train:a.bars.filter(b=>b.availableAt<=end),test:a.bars.filter(b=>b.start>=start&&b.availableAt<=cutoff),archiveDigest:a.archiveDigest,
    trainEnd:end,testStart:start,asOf:cutoff};
}
