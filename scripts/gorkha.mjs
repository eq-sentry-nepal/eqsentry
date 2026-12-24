// Rebuild the public Gorkha observation file from the original publications.
// Node 22+, Info-ZIP unzip. No browser credentials or API keys required.
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = { traces: [], events: [], notes: [] };
const root = await mkdtemp(join(tmpdir(), "gorkha-"));
const note = s => { console.log(s); out.notes.push(s); };
async function download(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return Buffer.from(await r.arrayBuffer());
}
function record(name, data) {
  const text = data.toString("utf8").trim();
  const points = text.split(/\r?\n/).map(s=>s.trim().split(/\s+/).map(Number))
    .filter(row => row.length === 4 && row.every(Number.isFinite));
  if (out.notes.length < 8 || /\.dat$/i.test(name)) note(name + " " + points.length + " rows " + text.slice(0,510));
  if (points.length < 1000) return;
  const peak = [0,0,0], trace = [];
  for (let i=0; i<points.length; ++i) {
    const row = points[i];
    for (let k=0;k<3;k++) peak[k] = Math.max(peak[k],Math.abs(row[k+1]));
    const at = Math.floor(i*120/points.length);
    trace[at] = Math.max(trace[at]||0, Math.abs(row[1]),Math.abs(row[2]));
  }
  out.traces.push([name, points.length, ...peak, trace.map(v=>Math.round(100*v/Math.max(peak[0],peak[1])))]);
}
async function after() {
  const path = join(root, "shigefuji.zip");
  const zip = await download("https://figshare.com/ndownloader/files/36721743");
  await writeFile(path,zip);
  note("Shigefuji archive bytes " + zip.length + " " + zip.subarray(0,8).toString("hex"));
  const read = (...args)=>execFileSync("unzip",args,{maxBuffer:4*1024*1024});
  const files = read("-Z1",path).toString().trim().split("\n").filter(x=>!x.includes("__MACOSX"));
  note("Archive entries " + files.length + " " + files.slice(0,6).join(", "));
  for (const file of files) if (/\.(txt|dat)$/i.test(file)) record(file.split("/").at(-1),read("-p",path,file));
}
async function main() {
  const stations = ["KTP","TVU","PTN","THM"];
  for (let i=1; i<=4; i++) {
    const file = "40623_2016_383_MOESM"+i+"_ESM.dat";
    const data=await download("https://static-content.springer.com/esm/art%3A10.1186%2Fs40623-016-0383-7/MediaObjects/"+file);
    record(stations[i-1]+"001504250611.dat",data);
  }
}
async function catalogue() {
  const bytes = await download("https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=2015-04-25T06:11:24&endtime=2015-07-24T06:11:26&latitude=28.2305&longitude=84.7314&maxradiuskm=250&orderby=time-asc&eventtype=earthquake");
  const obj = JSON.parse(bytes);
  out.events=obj.features.map(f=>[f.id,f.properties.time,f.properties.mag,f.properties.magType,...f.geometry.coordinates]);
  note("USGS events " + out.events.length);
}
try {
  await Promise.all([after,main,catalogue].map(fn=>fn().catch(err=>note(fn.name+" "+err.message.slice(0,180)))));
  note("Station records " + out.traces.length);
  await writeFile(process.argv[2] || "data/gorkha.json", JSON.stringify(out));
} finally { await rm(root,{recursive:true,force:true}); }
