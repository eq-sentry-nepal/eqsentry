// Regenerate the geographic inputs in a review file. Not run by the site build.
import {writeFile} from 'node:fs/promises';
const source='https://geodesy.unr.edu/GSRM/GPS_IN.gmt';
const revision='f2ae0dda93c0d0785f0e6b6e7f252f05989764c6';
const faults='https://raw.githubusercontent.com/HimaTibetMap/HimaTibetMap/'+revision+'/geojson/HimaTibetMap.geojson';
async function get(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(35000)});
  if(!r.ok)throw Error(url+" "+r.status);
  return r.text();
}
const [gps,raw]=await Promise.all([get(source),get(faults)]);
// India-fixed horizontal velocities, mm/year. Average sites in the same
// 0.01° bin to avoid counting repeated station solutions as extra locations.
const bins=new Map();
for(const line of gps.trim().split('\n')){
  const [lon,lat,ve,vn]=line.trim().split(/\s+/).slice(0,4).map(Number);
  if(!(lon>=75&&lon<=93&&lat>=21&&lat<=35))continue;
  if(![ve,vn].every(Number.isFinite)||Math.hypot(ve,vn)>150)throw Error('Invalid velocity');
  const key=[Math.round(lon*100),Math.round(lat*100)].join();
  const row=bins.get(key)||[0,0,0,0,0];
  [lon,lat,ve,vn,1].forEach((x,i)=>row[i]+=x);
  bins.set(key,row);
}
const stations=Array.from(bins.values(),r=>r.slice(0,4).map(x=>+(x/r[4]).toFixed(3)));
// Keep adjacent points together. Thin vertices closer than ~1 km,
// retain endpoints and never bridge a gap in the source polyline.
const traces=[];
for(const {geometry:g} of JSON.parse(raw).features){
  if(!g)continue;
  if(!['LineString','MultiLineString'].includes(g.type))throw Error(g.type);
  for(const points of g.type==='LineString'?[g.coordinates]:g.coordinates){
    let part=[];
    function finish(){
      if(part.length>1)traces.push(part);
      part=[];
    }
    for(let i=1;i<points.length;i++){
      const [x,y]=points[i-1], [u,v]=points[i];
      if(Math.min(x,u)>90.2||Math.max(x,u)<77.5||Math.min(y,v)>33||Math.max(y,v)<23.5){finish();continue}
      if(!part.length)part.push([+x.toFixed(3),+y.toFixed(3)]);
      const last=part.at(-1);
      if(part.length>1&&Math.hypot(last[0]-part.at(-2)[0],last[1]-part.at(-2)[1])<0.01)part.pop();
      part.push([+u.toFixed(3),+v.toFixed(3)]);
    }
    finish();
  }
}
if(stations.length<20||traces.length<10)throw Error('Check coverage');
const data={
  gps:{source,credit:'GSRM 2.1 · Kreemer, Blewitt & Klein (2014) doi:10.1002/2014GC005407. Regional bin means, CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/',columns:'longitude latitude east_mm_yr north_mm_yr',stations},
  faults:{source:faults,credit:'Regional simplified traces adapted from HimaTibetMap © 2013 Richard Styron & Michael Taylor. Open Data Commons Attribution License https://opendatacommons.org/licenses/by/1-0/',traces}
};
await writeFile(process.argv[2]||'tectonics-review.json',JSON.stringify(data)+'\n');
