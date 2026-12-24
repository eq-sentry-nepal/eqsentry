// Rebuild the historical research inputs with Node >= 20.
import {writeFile, readFile} from 'node:fs/promises';
const out={};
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
    return;
  }catch(e){console.warn(String(e))}
}
async function slip(s){
  const base='https://research-opendata.gsi.go.jp/tech_data/2025-014-C/data/mdl/fault_slip.Fig5';
  const raw=await get(base+s+'.dat');
  const rows=raw.trim().split(/\r?\n/).slice(1).map(l=>l.trim().split(/\s+/).map(Number));
  if(rows.length!==330||!rows.every(r=>r.length===9&&r.every(Number.isFinite)&&
    r[3]===10&&r[4]===10&&r[5]===290&&r[6]===10&&r[8]>=0))throw Error('Unexpected fault geometry');
  return rows;
}
const catalog=JSON.parse(await readFile('data/nepal_earthquakes.geojson','utf8'));
const [a,b,c]=await Promise.all([slip('a'),slip('b'),slip('c'),rotation()]);
if(!out.rotation)throw Error('Rotation unavailable');
out.rotation.first='2014-01-01';
out.counts={};
for(let y=1974;y<=2014;y++)out.counts[y]=catalog.features.filter(({properties:p})=>
  p.mag>=4.5&&new Date(p.time).getUTCFullYear()===y).length;
out.source="GSI Japan · Kobayashi et al. (2015), Fig 5a–c. Repacked for EQ Sentry. https://research-opendata.gsi.go.jp/tech_data/2025-014-C/download-e.html";
out.columns="lon lat depth_km rake_a slip_cm_a rake_b slip_cm_b rake_c slip_cm_c";
out.geometry={length:10,width:10,strike:290,dip:10};
out.patches=a.map((row,i)=>{
  if(![b,c].every(arr=>row.slice(0,7).every((v,j)=>v===arr[i][j])))throw Error('Patch mismatch');
  return [...row.slice(0,3),...row.slice(7),...b[i].slice(7),...c[i].slice(7)];
});
await writeFile(process.argv[2]||'drivers-review.json',JSON.stringify(out)+'\n');
