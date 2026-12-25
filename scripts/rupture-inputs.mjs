// node scripts/rupture-inputs.mjs [review.json]. Review revisions before replacing the frozen snapshot.
import {writeFile} from 'node:fs/promises';
const models=[
 ['usp000e12e','usp000e12e/us/1539808025101'],
 ['us6000pi9w','us6000pi9w_1/us/1736442252417'],
 ['us20002926','us20002926/us/1539809906375'],
 ['usp00095cb',null]
];
const api='https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson';
async function read(url){
  const response=await fetch(url,{signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Error(url+' '+response.status);
  return response.text();
}
async function collect([id,path]){
  const event=JSON.parse(await read(api+'&eventid='+id));
  const [longitude,latitude]=event.geometry.coordinates;
  const start=event.properties.time, end=start+90*86400000;
  const query=api+'&'+new URLSearchParams({starttime:new Date(start-1000).toISOString(),endtime:new Date(end).toISOString(),
    latitude,longitude,maxradiuskm:250,minmagnitude:4.5,orderby:'time-asc',eventtype:'earthquake'});
  const raw=JSON.parse(await read(query));
  const rows=raw.features.map(({id,properties:p,geometry:g})=>[id,p.time,p.mag,p.magType,...g.coordinates])
    .filter(r=>r[1]>=start&&r[1]<end);
  if(rows[0][0]!==id||raw.metadata.count!==raw.features.length||
    rows.some(r=>![r[1],r[2],...r.slice(4)].every(Number.isFinite)))throw Error('Check '+id);
  if(!path)return {id,query,rows,url:'https://doi.org/10.1029/2020TC006204',type:'scenario',
    nx:12,ny:6,dx:30.9/12,dy:13.4/6,strike:292,dip:9};
  const url='https://earthquake.usgs.gov/product/finite-fault/'+path+'/basic_inversion.param';
  const text=await read(url);
  const [nx,dx,ny,dy]=text.split('\n')[1].split('nx')[1].match(/[0-9.]+/g).map(Number);
  // USGS .param columns. Convert slip cm to m and dyne cm to N m.
  const points=text.trim().split('\n').slice(10).map(line=>line.trim().split(/\s+/).map(Number));
  const [strike,dip]=points[0].slice(5,7);
  if(nx*ny!==points.length||points.some(p=>p.length!==11||!p.every(Number.isFinite)||p[5]!==strike||p[6]!==dip||p[10]<0))throw Error(url);
  const patches=points.map(([lat,lon,z,cm,rake,s,d,tr,up,down,m])=>[lon,lat,z,+((cm/100).toFixed(4)),+rake.toFixed(3),+(m*1e-7).toPrecision(7)]);
  return {id,query,rows,url,type:'USGS',nx,ny,dx,dy,strike,dip,patches};
}
const sets=await Promise.all(models.map(collect));
await writeFile(process.argv[2]||'ruptures-review.json',JSON.stringify(sets)+'\n');
