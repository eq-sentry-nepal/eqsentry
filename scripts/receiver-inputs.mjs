// Rebuild from ComCat with Node 22. Check for catalog revisions before replacing the frozen snapshot.
import {readFile, writeFile} from 'node:fs/promises';
const sets=JSON.parse(await readFile('data/ruptures.json'));
const base='https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&';
async function read(url){
  for(let n=0;n<4;n++)try{
    const r=await fetch(url,{signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw Error(r.status+' '+url);
    return await r.json();
  }catch(e){if(n===3)throw e;await new Promise(r=>setTimeout(r,2000*(n+1)))}
}
const files=[];
for(const set of sets){
  const [id,time,,,longitude,latitude]=set.rows[0];
  const url=base+new URLSearchParams({starttime:'1976-01-01',endtime:new Date(time-86400000).toISOString(),latitude,longitude,maxradiuskm:250,maxdepth:50,producttype:'moment-tensor',eventtype:'earthquake',orderby:'time-asc'});
  const data=await read(url);
  console.log(id,data.features.length);
  files.push({id,time,url,events:data.features.map(e=>e.id)});
}
const ids=[...new Set(files.flatMap(f=>f.events))],catalogue={};
async function collect(id){
  const e=await read(base+'eventid='+id);
  const {time,products}=e.properties;
  for(const p of products['moment-tensor']||[]){
    const planes=[1,2].map(i=>['strike','dip','rake'].map(k=>parseFloat(p.properties['nodal-plane-'+i+'-'+k])));
    if(!planes.flat().every(Number.isFinite))continue;
    catalogue[id]={time,coords:e.geometry.coordinates,planes,source:p.source,code:p.code,updated:p.updateTime};
    return;
  }
  console.warn('No complete planes',id);
}
for(let n=0;n<ids.length;n+=3)await Promise.all(ids.slice(n,n+3).map(collect));
for(const file of files){
  file.events=file.events.filter(id=>catalogue[id]&&catalogue[id].time<file.time);
}
await writeFile(process.argv[2]||'receiver-review.json',JSON.stringify({files,catalogue:Object.fromEntries(ids.filter(id=>catalogue[id]).map(id=>[id,catalogue[id]]))})+'\n');
