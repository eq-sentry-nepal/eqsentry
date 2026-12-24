// Rebuild the historical research inputs with Node >= 20.
import {writeFile} from 'node:fs/promises';
const out={notes:[]};
async function get(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(35000)});
  if(!r.ok)throw Error(url+" "+r.status);
  return r.text();
}
async function rotation(){
  const urls=['https://maia.usno.navy.mil/ser7/finals2000A.all','https://datacenter.iers.org/data/9/finals2000A.all','https://datacenter.iers.org/data/latestVersion/finals.all.iau2000.txt'];
  for(const url of urls)try{
    const raw=await get(url), records=new Map(), years={};
    for(const row of raw.split('\n')){
      const mjd=Number(row.slice(7,15)), val=row.slice(79,86).trim();
      if(mjd>41000 && val && Math.abs(+val)<10)records.set(mjd,+val);
    }
    function lod(ms){return records.get(ms/86400000+40587)}
    for(let y=1974;y<=2014;y++){
      let sum=0,n=0;
      for(let d=Date.UTC(y,0,1);d<Date.UTC(y+1,0,1);d+=86400000){
        const x=lod(d);if(!Number.isFinite(x))throw Error("Missing LOD "+d);
        sum+=x;n++;
      }
      years[y]=+(sum/n).toFixed(6);
    }
    const first=Date.UTC(2014,0,1);
    const daily=Array.from({length:575},(_,i)=>lod(first+i*86400000));
    if(!daily.every(Number.isFinite))throw Error("daily data missing");
    out.rotation={source:url,years,daily};
    out.notes.push(raw.split('\n').find(l=>l.slice(7,15).trim()==='57137.00')?.slice(0,110));return;
  }catch(e){out.notes.push(String(e))}
}
async function slip(s){
  const base='https://research-opendata.gsi.go.jp/tech_data/2025-014-C/data/mdl/fault_slip.Fig5';
  const raw=await get(base+s+'.dat');
  const rows=raw.trim().split(/\r?\n/).slice(1).map(l=>l.trim().split(/\s+/).map(Number));
  out.notes.push(s+' '+rows.length+' '+raw.slice(0,230));
  if(rows.length>20&&rows.every(r=>r.length===9&&r.every(Number.isFinite)))out[s]=rows;
}
async function finite(){
  const data=JSON.parse(await get('https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/us20002926.geojson'));
  const inputs=data.properties.products['finite-fault'][0].contents;
  const key=Object.keys(inputs).find(s=>s.endsWith('.fsp'));
  out.notes.push(Object.keys(inputs).filter(s=>/fsp|param/.test(s)));
  if(!key||new URL(inputs[key].url).hostname!=='earthquake.usgs.gov')return;
  const raw=await get(inputs[key].url);
  out.notes.push(raw.slice(0,1050),raw.split('\n').filter(l=>l.startsWith('%')).slice(-6));
  out.fsp=raw.trim().split(/\r?\n/).filter(l=>l.trim()&&!l.startsWith('%')).map(l=>l.trim().split(/\s+/).map(Number));
}
const tasks=await Promise.allSettled([rotation(),slip('a'),slip('b'),slip('c'),finite()]);
for(const r of tasks)if(r.status==='rejected')out.notes.push(String(r.reason));
await writeFile(process.argv[2]||'inputs-review.json',JSON.stringify(out)+'\n');
