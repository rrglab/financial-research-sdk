import {createHash} from "node:crypto";

export function text(x,name) {
  if(typeof x!=="string" || !x.trim()) throw new TypeError(name+" must be a nonempty string");
  return x;
}
export function timestamp(x,name="timestamp"){
  if(typeof x!=="string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) || !Number.isFinite(Date.parse(x))) throw new TypeError(name+" must be timezone-aware ISO 8601");
  // Reject silently normalized invalid calendar days.
  const [y,m,d]=x.slice(0,10).split("-").map(Number);
  const leap=y%4===0&&(y%100!==0||y%400===0);
  if(m<1||m>12||d<1||d>[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][m-1])throw new TypeError(name+" invalid calendar date");
  return new Date(x).toISOString();
}
export function number(x,name,{min=-Infinity,max=Infinity}={}){
  if(typeof x!=="number"||!Number.isFinite(x)||x<min||x>max)throw new TypeError(name+" out of range");
  return x;
}
export function canonical(value){
  if(value===null||typeof value==="boolean"||typeof value==="string")return JSON.stringify(value);
  if(typeof value==="number"&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value&&typeof value==="object"&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null))return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  throw new TypeError("only finite JSON values admitted");
}
export const digest=value=>createHash("sha256").update(canonical(value)).digest("hex");

export function normalizeArchive(input){
  if(input?.schema!=="financial-bars/v1")throw new TypeError("financial-bars/v1 required");
  const instrument=text(input.instrument,"instrument");
  const provider=text(input.provider,"provider");
  const sourceRef=text(input.sourceRef,"sourceRef");
  const rightsBasis=text(input.rightsBasis,"rightsBasis");
  const retrievedAt=timestamp(input.retrievedAt,"retrievedAt");
  const availability=input.availability;
  if(!["retrieval_only","declared_point_in_time"].includes(availability))throw new Error("explicit availability basis required");
  if(!Array.isArray(input.bars))throw new TypeError("bars required");
  const ids=new Set();
  const bars=input.bars.map(b=>{
    const start=timestamp(b.start,"start"),end=timestamp(b.end,"end");
    if(start>=end||end>retrievedAt||ids.has(start))throw new Error("invalid, future or duplicate bar");
    ids.add(start);
    const availableAt=availability==="retrieval_only"?retrievedAt:timestamp(b.availableAt,"availableAt");
    if(availableAt<end||availableAt>retrievedAt)throw new Error("impossible availability");
    const row={start,end,availableAt,open:number(b.open,"open",{min:Number.MIN_VALUE}),high:number(b.high,"high",{min:Number.MIN_VALUE}),low:number(b.low,"low",{min:Number.MIN_VALUE}),close:number(b.close,"close",{min:Number.MIN_VALUE}),volume:number(b.volume,"volume",{min:0})};
    if(row.low>Math.min(row.open,row.close)||row.high<Math.max(row.open,row.close))throw new Error("invalid OHLC");
    return row;
  }).sort((a,b)=>a.start.localeCompare(b.start));
  if(bars.some((b,i)=>i&&b.start<bars[i-1].end))throw new Error("overlapping bars");
  const payload={schema:"financial-bars/v1",instrument,provider,sourceRef,rightsBasis,retrievedAt,availability,bars};
  if(input.archiveDigest!==undefined&&input.archiveDigest!==digest(payload))throw new Error("archive digest mismatch");
  return {...payload,archiveDigest:digest(payload)};
}
export function snapshotAt(input,asOf){
  const archive=normalizeArchive(input),cutoff=timestamp(asOf,"asOf");
  return {schema:"financial-snapshot/v1",instrument:archive.instrument,asOf:cutoff,archiveDigest:archive.archiveDigest,
    bars:archive.bars.filter(b=>b.availableAt<=cutoff),availability:archive.availability};
}
// Deliberately strict, unquoted CSV for this canonical numeric/timestamp format.
export function fromCsv(csv,metadata){
  const rows=csv.trim().split(/\r?\n/);
  const header="start,end,availableAt,open,high,low,close,volume";
  if(rows.shift()!==header)throw new Error("expected exact canonical CSV header: "+header);
  const bars=rows.map(line=>{
    const a=line.split(",");
    if(a.length!==8||a.slice(3).some(x=>!x.trim()||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(x)))throw new Error("invalid CSV row");
    return {start:a[0],end:a[1],availableAt:a[2],open:Number(a[3]),high:Number(a[4]),low:Number(a[5]),close:Number(a[6]),volume:Number(a[7])};
  });
  return normalizeArchive({...metadata,schema:"financial-bars/v1",bars});
}
