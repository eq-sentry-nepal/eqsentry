// Review a fresh USGS / IERS snapshot with Node 22. Never run on page load.
import {readFile,writeFile} from "node:fs/promises";
const day=86400000;
const catalogue=JSON.parse(await readFile("data/nepal_earthquakes.geojson","utf8"));
const cases=[
  ["usp0001959","Bajhang","बझाङ"],
  ["usp0003k6t","Udayapur","उदयपुर"],
  ["usp000atjx","Western Nepal","पश्चिम नेपाल"],
  ["us7000incn","Doti","डोटी"],
  ["us6000lcgj","Bajhang","बझाङ"],
  ["us7000l8p5","Jajarkot","जाजरकोट"]
];
async function fetchText(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Error(r.status+" "+url);
  return r.text();
}
const iso=ms=>new Date(ms).toISOString();
const rotation="https://maia.usno.navy.mil/ser7/finals2000A.all";
const lod=new Map();
for(const line of (await fetchText(rotation)).split("\n")){
  const mjd=Number(line.slice(7,15)), val=line.slice(79,86).trim();
  if(mjd>41000&&val&&Math.abs(+val)<10)lod.set(mjd,+val);
}
async function collect([id,name,ne]){
  const ref=catalogue.features.find(f=>f.properties.id===id);
  const start=ref.properties.time,[x,y]=ref.geometry.coordinates;
  const first=Math.floor(start/day)-2;
  const daily=Array.from({length:92},(_,i)=>lod.get(first+i+40587));
  if(!daily.every(Number.isFinite))throw Error("Missing LOD "+id);
  const params=new URLSearchParams({format:"geojson",starttime:iso(start-1000),endtime:iso(start+90*day),
    latitude:y,longitude:x,maxradiuskm:250,minmagnitude:4.5,orderby:"time-asc",eventtype:"earthquake"});
  const query="https://earthquake.usgs.gov/fdsnws/event/1/query?"+params;
  const data=JSON.parse(await fetchText(query));
  const rows=data.features.map(({id,properties:p,geometry:g})=>
    [id,p.time,p.mag,p.magType,...g.coordinates]).filter(r=>r[1]>=start&&r[1]<start+90*day);
  if(rows[0]?.[0]!==id||rows[0][1]!==start||data.metadata.count!==data.features.length||
      rows.some(r=>![r[1],r[2],...r.slice(4)].every(Number.isFinite)))throw Error("Check catalogue revision "+id);
  return {name,ne,query,rows,rotation:{first:iso(first*day).slice(0,10),daily}};
}
const sequences=await Promise.all(cases.map(collect));
// Independent extension of the annual control for the last full calendar years.
const years={}, counts={};
for(let y=2015;y<=2025;y++){
  const series=[];
  for(let ms=Date.UTC(y,0,1);ms<Date.UTC(y+1,0,1);ms+=day)series.push(lod.get(ms/day+40587));
  if(!series.every(Number.isFinite))throw Error("Missing annual record "+y);
  years[y]=+(series.reduce((a,b)=>a+b,0)/series.length).toFixed(6);
  counts[y]=catalogue.features.filter(({properties:p})=>p.mag>=4.5&&new Date(p.time).getUTCFullYear()===y).length;
}
await writeFile(process.argv[2]||"nepal-review.json",JSON.stringify({rotation,sequences,years,counts})+"\n");
