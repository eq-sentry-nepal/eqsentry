// Rebuild the daily GPS and ERA5-Land study inputs with Node 22.
// Run from the project root. The website uses a reviewed frozen snapshot.
import {readFile,writeFile} from 'node:fs/promises';
const day=86400000,iso=n=>new Date(n*day).toISOString().slice(0,10);
const load=async id=>JSON.parse(await readFile('data/'+id+'.json','utf8'));
const mains=(await load('nepal-replays')).sequences.map(s=>s.rows[0]);
mains.push((await load('gorkha')).events[0]);
const studies=mains.map(([id,time,,,x,y])=>({id,x,y,d:Math.floor(time/day),gps:[],water:[]}));
const errors=[];
async function get(url){
  const r=await fetch(url,{signal:AbortSignal.timeout(39000)});
  if(!r.ok)throw Error(r.status+' '+(await r.text()).slice(0,120));
  return r.text();
}
const range=n=>Array.from({length:n},(_,i)=>i);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const median=a=>{a.sort((a,b)=>a-b);return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2};
const ngl='https://geodesy.unr.edu/';
const holdings=ngl+'NGLStationPages/DataHoldings.txt';
const series=ngl+'gps_timeseries/IGS20/tenv3/IN/';
async function gnss(){
  const sites=(await get(holdings)).trim().split('\n').slice(1).map(l=>{
    const c=l.trim().split(/\s+/);
    return {id:c[0],x:+c[2],y:+c[1],first:c[7],last:c[8]};
  }).filter(s=>/^[A-Z0-9]{4}$/.test(s.id)&&s.x>=77&&s.x<=91&&s.y>=23&&s.y<=33);
  errors.push(sites.filter(s=>s.first<'2024'&&s.last>'2022'&&s.x<86).map(s=>[s.id,s.x,s.y,s.last]));
  const jobs=new Map();
  for(const a of studies){
    const km=s=>Math.hypot((s.x-a.x)*98,(s.y-a.y)*111.2);
    const near=sites.filter(s=>s.first<=iso(a.d+77)&&s.last>=iso(a.d-7)&&km(s)<=300)
      .sort((s,t)=>km(s)-km(t)).slice(0,16);
    for(const s of near){
      if(!jobs.has(s.id))jobs.set(s.id,{s,uses:[]});
      jobs.get(s.id).uses.push(a);
    }
  }
  const work=Array.from(jobs.values());
  async function worker(){
    while(work.length){
      const {s,uses}=work.shift();
      try{
        const raw=await get(series+s.id+'.IN.tenv3');
        const positions=new Map();
        for(const l of raw.trim().split('\n').slice(1)){
          const r=l.trim().split(/\s+/);
          if(r[0]!==s.id||!(+r[14]<.01&&+r[15]<.01))continue;
          const pos=[+r[7]+ +r[8],+r[9]+ +r[10]];
          if(pos.every(Number.isFinite))positions.set(+r[3]-40587,pos);
        }
        for(const a of uses){
          const weeks=range(12).map(k=>{
            const days=range(7).map(i=>positions.get(a.d+7*(k-1)+i)).filter(Boolean);
            return days.length>=4?[median(days.map(r=>r[0])),median(days.map(r=>r[1])),days.length]:null;
          });
          const diff=weeks.slice(1).map((v,i)=>{
            const u=weeks[i];if(!u||!v)return null;
            const e=1000*(v[0]-u[0]),n=1000*(v[1]-u[1]);
            if(Math.hypot(e,n)>5000)return null;
            return [+e.toFixed(2),+n.toFixed(2),u[2],v[2]];
          });
          if(diff.some(Boolean))a.gps.push([s.id,s.x,s.y,diff]);
        }
      }catch(e){errors.push(s.id+' '+e.message)}
    }
  }
  await Promise.all(range(4).map(worker));
  for(const a of studies)a.gps.sort((p,q)=>p[0].localeCompare(q[0]));
}
const era='https://archive-api.open-meteo.com/v1/archive';
const moisture=['soil_moisture_0_to_7cm','soil_moisture_7_to_28cm','soil_moisture_28_to_100cm','soil_moisture_100_to_255cm'];
async function hydro(){
  await Promise.all(studies.map(async a=>{try{
    const p=range(9).map(i=>[+(a.x+1.6*(i%3-1)).toFixed(2),+(a.y+1.5*(Math.floor(i/3)-1)).toFixed(2)]);
    const query=new URLSearchParams({longitude:p.map(q=>q[0]).join(),latitude:p.map(q=>q[1]).join(),
      start_date:iso(a.d-120),end_date:iso(a.d+76),models:'era5_land',timezone:'GMT',
      hourly:[...moisture,'precipitation'].join()});
    const result=JSON.parse(await get(era+'?'+query));
    if(result.length!==9)throw Error('Incomplete grid');
    a.water=result.map(({longitude:x,latitude:y,hourly:h})=>{
      if(h.time[0]!==iso(a.d-120)+'T00:00'||h.time.length!==197*24)throw Error('Water dates');
      let store=0;
      const daily=range(197).map(i=>{
        const soil=moisture.map(k=>h[k][24*i+12]),rain=h.precipitation.slice(i*24,i*24+24);
        if(!soil.concat(rain).every(Number.isFinite))throw Error('Incomplete water values');
        const mm=soil.reduce((s,v,j)=>s+v*[70,210,720,1550][j],0);
        // A conceptual recharge reservoir, not observed groundwater levels.
        store=store*Math.exp(-1/60)+0.1*mean(rain)*24;
        return [mm,store];
      });
      const base=daily.slice(90,120);
      const delta=range(11).map(k=>[0,1].map(j=>+(mean(daily.slice(120+7*k,127+7*k).map(v=>v[j]))-
        mean(base.map(v=>v[j]))).toFixed(2)));
      return [+x.toFixed(3),+y.toFixed(3),delta];
    });
  }catch(e){errors.push(a.id+' '+e.message)}}))
}

async function test(tag,link){
  try{
    const x=await get(link);errors.push([tag,x.length,x.slice(0,155),x.slice(-105)])
  }catch(e){errors.push([tag,e.message])}
}
const tests=[
 ['power','https://power.larc.nasa.gov/api/temporal/daily/point?parameters=PRECTOTCORR,GWETROOT&community=AG&longitude=81.24&latitude=29.49&start=20230701&end=20231225&format=JSON&time-standard=UTC'],
 ['era','https://archive-api.open-meteo.com/v1/archive?latitude=29.49&longitude=81.24&start_date=2023-10-01&end_date=2023-10-10&daily=precipitation_sum&timezone=GMT&models=era5_land'],
 ['oldgps','https://geodesy.unr.edu/gps_timeseries/IGS14/tenv3/plates/IN/NPGJ.IN.tenv3'],
 ['ngl','https://geodesy.unr.edu/gps_timeseries/IGS20/tenv3/IN/NPGJ.IN.tenv3'],
 ['hold','https://geodesy.unr.edu/NGLStationPages/DataHoldings14.txt'],
 ['powerReg','https://power.larc.nasa.gov/api/temporal/daily/regional?parameters=PRECTOTCORR&community=AG&longitude-min=79&longitude-max=83&latitude-min=27&latitude-max=31&start=20230701&end=20231225&format=JSON&time-standard=UTC']
];
await Promise.all([gnss().catch(e=>errors.push('GPS '+e.message)),hydro(),...tests.map(x=>test(...x))]);
const data={holdings,series,era,gpsFields:'site lon lat [east_mm north_mm previous_days current_days] by week',
  waterFields:'lon lat [soil_change_mm modelled_groundwater_change_mm] by week',studies,errors};
await writeFile(process.argv[2]||'loading-review.json',JSON.stringify(data)+'\n');
