/* Static mainshock transfer. Shared pure functions run in a worker and in Node tests. */
(function(scope){
  'use strict';
  const rad=Math.PI/180;
  const names=['omori','point','uniform','finite_center','finite','reverse'];
  const sum=a=>a.reduce((v,x)=>v+x,0);
  const mean=a=>sum(a)/a.length;
  function basis(strike,dip,rake){
    const a=strike*rad,d=dip*rad,r=rake*rad;
    const s=[Math.cos(a),Math.sin(a),0];
    const up=[s[1]*Math.cos(d),-s[0]*Math.cos(d),-Math.sin(d)];
    return {n:[-s[1]*Math.sin(d),s[0]*Math.sin(d),-Math.cos(d)],u:s.map((v,i)=>v*Math.cos(r)+up[i]*Math.sin(r))};
  }
  function surface(data,main){
    const {strike,dip,nx,ny,dx,dy}=data;
    const east=111.2*Math.cos(main.lat*rad);
    function patch(x,y,z,slip,rake,moment){
      return {x,y,z,slip,rake,moment,core:5000,...basis(strike,dip,rake)};
    }
    if(data.type==='USGS')return data.patches.map(([lon,lat,...args])=>patch((lon-main.lon)*east,(lat-main.lat)*111.2,...args));
    // Chamoli geometry scenario. Place a uniform reverse rectangle at catalogue epicentre.
    return Array.from({length:nx*ny},(_,i)=>{
      const a=(i%nx-(nx-1)/2)*dx,b=(Math.floor(i/nx)-(ny-1)/2)*dy,theta=strike*rad;
      return patch(a*Math.sin(theta)+b*Math.cos(theta)*Math.cos(dip*rad),
        a*Math.cos(theta)-b*Math.sin(theta)*Math.cos(dip*rad),15.75+b*Math.sin(dip*rad),.65,90,30e9*dx*dy*1e6*.65);
    });
  }
  function fields(data,main,depth){
    const patches=surface(data,main),moment=sum(patches.map(p=>p.moment));
    const rake=Math.atan2(sum(patches.map(p=>p.moment*Math.sin(p.rake*rad))),
      sum(patches.map(p=>p.moment*Math.cos(p.rake*rad))))/rad;
    const axes=basis(data.strike,data.dip,rake);
    const point={...axes,x:0,y:0,z:main.z,moment,core:5000};
    const flat=patches.map(p=>({...p,...axes,moment:moment/patches.length}));
    const out=[[],[],[],[],[],[]],fine=[];
    const stress=(t,sources)=>{
      let value=0;
      for(const p of sources)value+=scope.LoadLab.transfer(t,p);
      return value;
    };
    for(const [x,y] of scope.GorkhaTrials.cells){
      const center={x,y,z:depth,...axes};
      const sub=[[-1,1],[1,1],[-1,-1],[1,-1]].map(([a,b])=>({...center,x:x+2.5*a,y:y+2.5*b}));
      const grid=sub.map(t=>stress(t,patches));
      fine.push(grid);
      out[0].push(0);
      out[1].push(mean(sub.map(t=>scope.LoadLab.transfer(t,point))));
      out[2].push(mean(sub.map(t=>stress(t,flat))));
      out[3].push(stress(center,patches));
      out[4].push(mean(grid));
      out[5].push(-mean(grid));
    }
    return {out,fine,rake,moment};
  }
  function adjust(base,stress){
    const floor=.02/base.length;
    const raw=base.map((v,i)=>Math.max(0,v-floor)*Math.exp(Math.tanh(stress[i]/10)));
    const s=sum(raw);
    return raw.map(x=>.98*x/s+floor);
  }
  function evaluate(data,depth=10,strict=true,existing){
    // One ComCat event inside Nepal in the external discs (Natural Earth 1:10m).
    const rows=strict&&data.id==="us6000pi9w"?data.rows.filter(r=>r[0]!=="us6000pvwf"):data.rows;
    const t=scope.GorkhaTrials,seq=t.catalogue(rows,data.id),main=seq[0];
    const field=existing||fields(data,main,depth);
    const weeks=t.weeks(seq).map(({models,targets,cut})=>{
      const {hit,index}=targets[0],base=models[1].grid;
      const scores=field.out.map((f,i)=>{
        const grid=i===0?base:adjust(base,f);
        const peak=grid.indexOf(Math.max(...grid)),[x,y]=t.cells[peak];
        return {grid,peak,miss:hit?Math.hypot(x-hit.pos[0],y-hit.pos[1]):null,
          loss:hit?-Math.log(grid[index]):null,stress:hit?f[index]:null};
      });
      return {cut,hit,index,scores,prior:seq.filter(e=>e.t<cut).length-1};
    });
    return {id:data.id,field,weeks,depth,main,strict};
  }
  function summary(weeks,model=4){
    const pairs=weeks.filter(w=>w.hit).map(w=>[w.scores[0],w.scores[model]]);
    const sorted=pairs.map(p=>p[1].miss).sort((a,b)=>a-b);
    const n=pairs.length;
    if(!n)return {n};
    const closer=pairs.filter(([a,b])=>a.miss>b.miss).length;
    const tie=pairs.filter(([a,b])=>a.miss===b.miss).length;
    return {n,closer,tie,worse:n-closer-tie,median:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,
      mean:mean(sorted),within:sorted.filter(v=>v<=50).length,loss:mean(pairs.map(p=>p[1].loss))};
  }
  function csv(runs){
    const rows=['main_id,sample,receiver_km,cut_day,cut_utc,prior_count,model,peak_lon,peak_lat,first_id,first_magnitude,first_lon,first_lat,miss_km,cell_log_loss,cell_stress_kpa'];
    for(const {id,main,weeks,depth,strict} of runs)for(const {cut,prior,hit,scores} of weeks)scores.forEach((s,i)=>{
      const [x,y]=scope.GorkhaTrials.cells[s.peak];
      rows.push([id,id==='us20002926'?'reference':id==='usp00095cb'?'scenario':strict?'external':'unfiltered',depth,cut,new Date(main.date+cut*86400000).toISOString(),
        prior,names[i],main.lon+x/(111.2*Math.cos(main.lat*rad)),main.lat+y/111.2,hit?.id,hit?.m,hit?.lon,hit?.lat,s.miss,s.loss,i?s.stress:null].join(','));
    });
    return rows;
  }
  scope.RuptureLab={names,evaluate,summary,surface,basis,csv,adjust};
  if(typeof importScripts==='function'&&typeof document==='undefined'){
    importScripts('experiments.js','loading.js');
    scope.onmessage=({data:{sets,depth}})=>{
      sets.forEach((s,index)=>{
        const run=evaluate(s,depth);
        const radius=index===1?evaluate(s,depth,false,run.field):null;
        scope.postMessage({index,run,radius});
      });
    };
  }
})(globalThis);

if(typeof document!=='undefined'){
function plot(c,run,settings,g,t){
  const {week,model,layer,zoom,yaw}=settings,{field,main}=run;
  const w=run.weeks[week],score=w.scores[model],R=globalThis.RuptureLab,cells=globalThis.GorkhaTrials.cells;
  const ctx=c.getContext('2d'),patches=R.surface(g,main),rad=Math.PI/180;
  const pos=([x,y])=>`${(main.lat+y/111.2).toFixed(3)}°N · ${(main.lon+x/(111.2*Math.cos(main.lat*rad))).toFixed(3)}°E`;
  ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,560,440);
  const text=(s,x,y,right=false)=>{
    ctx.fillStyle='#e3f0ff';ctx.textAlign=right?'right':'left';ctx.font='500 15px monospace';ctx.fillText(s,x,y);
  };
  const path=(points,fill,edge)=>{
    ctx.beginPath();points.forEach(([x,y])=>ctx.lineTo(x,y));ctx.closePath();
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    ctx.lineWidth=1;ctx.strokeStyle=edge;ctx.stroke();
  };
  const circle=([x,y],r,color,edge='#08111d')=>{
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
    if(color){ctx.fillStyle=color;ctx.fill()}
    ctx.lineWidth=1.5;ctx.strokeStyle=edge;ctx.stroke();
  };
  const mix=(a,b,f)=>'rgb('+a.map((x,i)=>Math.round(x+(b[i]-x)*f)).join(',')+')';
  const heat=v=>mix([22,39,60],v<0?[55,151,245]:[249,94,59],Math.tanh(Math.abs(v)/60));
  const corners=p=>{
    const a=g.strike*rad,d=g.dip*rad;
    return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>{
      const u=i*g.dx/2,v=j*g.dy/2;
      return [p.x+u*Math.sin(a)+v*Math.cos(a)*Math.cos(d),p.y+u*Math.cos(a)-v*Math.sin(a)*Math.cos(d),p.z+v*Math.sin(d)];
    });
  };
  let probes=[],read,step;
  if(layer===3){
    const co=Math.cos(yaw*rad),sn=Math.sin(yaw*rad);
    const project=([x,y,z])=>[x*co-y*sn,-.58*(y*co+x*sn)+1.63*z];
    const all=patches.flatMap(p=>corners(p).map(project));
    const lo=[0,1].map(i=>Math.min(...all.map(p=>p[i]))),hi=[0,1].map(i=>Math.max(...all.map(p=>p[i])));
    const scale=Math.min(485/(hi[0]-lo[0]),306/(hi[1]-lo[1]));
    const xyz=p=>project(p).map((v,i)=>(i?219:280)+(v-(hi[i]+lo[i])/2)*scale);
    const max=Math.max(...patches.map(p=>p.slip));
    for(const p of patches){
      path(corners(p).map(xyz),mix([26,62,97],[255,191,75],Math.sqrt(p.slip/max)),'#0714299c');
      probes.push(xyz([p.x,p.y,p.z]));
    }
    text(`${g.nx} × ${g.ny}   ${g.dx.toFixed(2)} × ${g.dy.toFixed(2)} km`,14,23);
    text(`0 – ${max.toFixed(2)} m`,545,23,true);
    text(`${t('Strike','स्ट्राइक')} ${g.strike}°    ${t('Dip','डिप')} ${g.dip}°    ${t('Depth scale','गहिराइ मापन')} ×2`,14,424);
    read=i=>{
      const p=patches[i];
      return `#${i+1} · ${pos([p.x,p.y])} · ${t('depth','गहिराइ')} ${p.z.toFixed(1)} km · ${t('slip','चिप्लाइ')} ${p.slip.toFixed(3)} m · ${t('rake','रेक')} ${p.rake.toFixed(1)}°`;
    };
    if(settings.pick===null)settings.pick=patches.findIndex(p=>p.slip===max);
  }else{
    const span=[260,140,80][zoom],scale=194/span;
    step=10*scale;
    const xy=([x,y])=>[280+x*scale,214-y*scale];
    const values=layer===2?w.scores[0].grid:score.grid;
    const largest=Math.max(...values),m=model||4;
    const tile=(x,y,d,color)=>{
      const [a,b]=xy([x,y]);ctx.fillStyle=color;
      ctx.fillRect(a-d*scale/2,b-d*scale/2,d*scale+.4,d*scale+.4);
    };
    ctx.save();ctx.beginPath();ctx.rect(5,14,550,399);ctx.clip();
    cells.forEach(([x,y],i)=>{
      probes.push(xy([x,y]));
      if(Math.abs(x)>span*1.46||Math.abs(y)>span+10)return;
      if(!layer&&(m===4||m===5)){
        field.fine[i].forEach((v,k)=>tile(x+(k%2?2.5:-2.5),y+(k<2?2.5:-2.5),5,heat(m===5?-v:v)));
      }else tile(x,y,10,layer?mix([16,33,50],[28,199,191],Math.sqrt(values[i]/largest)):heat(field.out[m][i]));
    });
    for(let i=-250;i<=250;i+=50){
      path([xy([i,-250]),xy([i,250])],null,'#d8efff24');
      path([xy([-250,i]),xy([250,i])],null,'#d8efff24');
    }
    for(const r of g.rows){
      if(r[1]<=main.date||r[1]>=main.date+w.cut*86400000||r[0]==='us6000pvwf')continue;
      circle(xy([(r[4]-main.lon)*111.2*Math.cos(main.lat*rad),(r[5]-main.lat)*111.2]),Math.max(1.8,(r[2]-4)*2),'#e1efff91','#0b172866');
    }
    path([0,g.nx-1,patches.length-1,patches.length-g.nx].map((j,i)=>xy(corners(patches[j])[i])),null,'#ffefb8b0');
    const a=xy(cells[score.peak]),base=xy(cells[w.scores[0].peak]);
    if(w.hit){
      const b=xy(w.hit.pos);ctx.setLineDash([5,4]);path([a,b],null,'#fff');ctx.setLineDash([]);
      circle(b,7,'#ffde75');
    }
    ctx.lineWidth=2;ctx.strokeStyle='#68e9f3';ctx.strokeRect(base[0]-10,base[1]-10,20,20);
    path([[a[0],a[1]-8],[a[0]+8,a[1]],[a[0],a[1]+8],[a[0]-8,a[1]]],'#fff','#092537');
    ctx.restore();
    text('↑ N',15,34);text(`${w.prior} ${t('prior events','अघिल्ला घटना')}`,546,34,true);
    ctx.fillStyle='#fff';ctx.fillRect(12,426,scale*50,3);text('50 km',22+scale*50,431);
    text(pos([0,0]),545,431,true);
    read=i=>`${pos(cells[i])} · ${field.out[m][i].toFixed(2)} kPa · ${t('cell weight','कोष भार')} ${(100*values[i]).toFixed(3)}%`;
    if(settings.pick===null)settings.pick=score.peak;
  }
  const visible=([x,y])=>x>5&&x<555&&y>=14&&y<=411;
  if(!probes[settings.pick]||!visible(probes[settings.pick]))settings.pick=probes.findIndex(visible);
  const [px,py]=probes[settings.pick];
  circle([px,py],15,null,'#fff');
  document.getElementById('rProbe').textContent=read(settings.pick);
  const select=j=>{if(j!==settings.pick){settings.pick=j;plot(c,run,settings,g,t)}};
  const inspect=(x,y)=>{
    let d=Infinity,j=settings.pick;
    probes.forEach((p,i)=>{const v=Math.hypot(p[0]-x,p[1]-y);if(v<d&&visible(p)){d=v;j=i}});
    select(j);
  };
  c.onpointerdown=e=>{
    const b=c.getBoundingClientRect();inspect((e.clientX-b.left)*560/b.width,(e.clientY-b.top)*440/b.height);
  };
  c.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const x=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),y=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp');
    if(layer===3)select(Math.max(0,Math.min(probes.length-1,settings.pick+x+y*g.nx)));
    else inspect(px+x*step,py+y*step);
  };
}
globalThis.RuptureLab.mount=function mount(root,t){
  const cells=globalThis.GorkhaTrials.cells,R=globalThis.RuptureLab;
  const cache=new Map(),el=id=>document.getElementById(id);
  const fmt=(x,n=1)=>Number.isFinite(x)?x.toFixed(n):'—';
  const date=x=>new Date(x).toISOString().slice(0,10);
  const opt=(id,label,items,current)=>`<label>${label}<select id="${id}">${items.map((s,i)=>`<option value="${i}" ${i===current?'selected':''}>${s}</option>`).join('')}</select></label>`;
  const defaults={week:0,model:4,layer:0,zoom:1,yaw:22,pick:null};
  const v={...defaults};
  let sets,worker,depth=10,caseId=0,stack=null,progress=0;
  const titles=()=>[t('Kashmir','कश्मीर'),t('Dingri','दिङ्ग्री'),t('Gorkha','गोरखा'),t('Chamoli','चमोली')];
  const models=()=>['Omori',t('Point source','बिन्दु स्रोत'),t('Uniform slip','समान चिप्लाइ'),t('Finite · 10 km','सतह · 10 km'),t('Finite · 5 km','सतह · 5 km'),t('Reversed sign','उल्टो चिह्न')];
  const kinds=()=>[t('External','बाह्य'),t('External','बाह्य'),t('Reference','सन्दर्भ'),t('Scenario','परिदृश्य')];
  const url=id=>'https://earthquake.usgs.gov/earthquakes/eventpage/'+id;
  const tag=(u,s)=>`<a href="${u}" target="_blank" rel="noopener">${s} ↗</a>`;
  const label=i=>titles()[i]+' '+date(sets[i].rows[0][1]).slice(0,4);
  const table=(heads,body)=>`<div class="labScroll" tabindex="0"><table><thead><tr>${heads.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  const group=()=>stack.runs.slice(0,2).flatMap(r=>r.weeks);
  function comparisons(){
    const pool=group(),radius=stack.runs[0].weeks.concat(stack.radius.weeks);
    const b=R.summary(pool,0),h=R.summary(pool,4);
    const row=(name,weeks,i,highlight=false)=>{
      const a=R.summary(weeks,i);
      return `<tr class="${highlight?'chosen':''}"><td>${name}</td><td>${fmt(a.median)}</td><td>${fmt(a.mean)}</td><td>${a.within}/${a.n}</td><td>${i?[a.closer,a.tie,a.worse].join(' / '):'—'}</td><td>${fmt(a.loss,3)}</td></tr>`;
    };
    const data=stack.runs.map((r,i)=>[label(i),r.weeks,kinds()[i]]);
    data.splice(2,0,[t('Outside Nepal','नेपाल बाहिर'),pool,t('Primary','मुख्य')],[t('Full radius','पूरा क्षेत्र'),radius,t('Sensitivity','संवेदनशीलता')]);
    const diagnostic=stack.runs.slice(0,2).map((run,i)=>{
      const active=run.weeks.filter(w=>w.hit);
      const negative=active.filter(w=>w.scores[4].stress<0).length;
      const lower=active.filter(w=>w.scores[4].loss>w.scores[0].loss).length;
      const peaks=new Set(active.map(w=>w.scores[4].peak)).size;
      return `<tr><td>${label(i)}</td><td>${negative}/${active.length}</td><td>${lower}/${active.length}</td><td>${peaks}</td></tr>`;
    }).join('');
    const lines=data.map(([name,weeks,type],i)=>{
      const a=R.summary(weeks,0),s=R.summary(weeks,v.model);
      return `<tr class="${i===2?'chosen':''}"><td>${name}<br><small>${type}</small></td><td>${a.n}/${weeks.length}</td><td>${fmt(a.median)}</td><td>${fmt(s.median)}</td><td>${fmt(a.loss,3)}</td><td>${fmt(s.loss,3)}</td></tr>`;
    }).join('');
    return `<div class="rSection" id="rCompare">
      <div class="rTop"><h3>${t('Outside Nepal · Kashmir + Dingri','नेपाल बाहिर · कश्मीर + दिङ्ग्री')}</h3><button id="rCsv">${t('All cases','सबै घटना')} ↓ CSV</button></div>
      <p>${t('Median miss at','मध्य दूरी त्रुटि')} ${depth} km · Omori <b>${fmt(b.median)} km</b> → ${models()[4]} <b>${fmt(h.median)} km</b>. ${t('The finer model missed by more. The largest change was in Dingri.','सूक्ष्म मोडेलको त्रुटि बढी भयो। सबैभन्दा ठूलो परिवर्तन दिङ्ग्रीमा भयो।')}</p>
      ${table([t('Location model','स्थान मोडेल'),t('Median km','मध्य km'),t('Mean km','औसत km'),'≤50 km',t('Closer / tied / farther','नजिक / बराबर / टाढा'),t('Log loss','लग हानि')],models().map((name,i)=>row(name,pool,i,i===v.model)).join(''))}
      <p class="labSmall">${t('Lower distance and log loss are better. A tie means equal distance. Log loss penalizes a map that assigned little weight to the recorded cell. Weeks within a sequence are correlated.','कम दूरी र लग हानि राम्रो हो। बराबरले उस्तै दूरी जनाउँछ। अभिलेखित कोषमा कम भार हुँदा लग हानि बढ्छ। एउटै शृङ्खलाका साताहरू सम्बन्धित छन्।')}</p>
      <h3>${t('Why did the peak move?','शिखर किन सर्‍यो?')}</h3>
      <p class="labSmall">${t('Finite · 5 km at the selected depth. Negative stress reduces a cell’s raw weight. Normalization also matters, so compare each observed cell with its Omori weight.','छानिएको गहिराइमा ५ किमि सतह परीक्षण। ऋणात्मक तनावले कोषको भार घटाउँछ। सामान्यीकरणको असर बुझ्न अभिलेखित कोषको भार ओमोरीसँग तुलना गर्नुहोस्।')}</p>
      ${table([t('Sequence','शृङ्खला'),t('Negative at event','घटनामा ऋणात्मक'),t('Lower weight','कम भार'),t('Distinct peaks','फरक शिखर')],diagnostic)}
      <p class="labSmall">${t('The stress field stays fixed while new earthquakes update the baseline. The same peak can recur even when the weights change. Try 15 km depth and compare Dingri again. Stress here is modelled on an assumed plane, not measured at the hypocentre.','नयाँ घटनाले आधार अद्यावधिक गर्छन् तर तनाव स्थिर रहन्छ। भार बदलिए पनि शिखर एउटै हुन सक्छ। १५ किमि गहिराइमा दिङ्ग्री फेरि तुलना गर्नुहोस्। यो अनुमानित सतहमा गणना गरिएको तनाव हो।')}</p>
      <h3>${t('By earthquake','भूकम्पअनुसार')} · ${models()[v.model]}</h3>
      ${table([t('Sequence','शृङ्खला'),t('Active','सक्रिय'),'Omori km',t('Test km','परीक्षण km'),t('Omori loss','ओमोरी हानि'),t('Test loss','परीक्षण हानि')],lines)}
      <p class="labSmall">${t('Distances above are medians. The primary test excludes one event inside Nepal from the Dingri history and outcomes. Full radius includes it. Gorkha and the uniform Chamoli reconstruction stay separate.','माथिका दूरी मध्य मान हुन्। मुख्य परीक्षणमा दिङ्ग्रीको सूचीबाट नेपालभित्रको एक घटना हटाइएको छ। पूरा क्षेत्रमा सो घटना समावेश छ। गोरखा र चमोली छुट्टै छन्।')} ${tag(url('us6000pvwf'),'USGS · M5.0')}</p>
    </div>`;
  }
  function guide(){
    return `<div class="rSection"><h3>${t('Methods & evidence','विधि र प्रमाण')}</h3>
    <details><summary>${t('What changes between models?','मोडेलहरूमा के फरक छ?')}</summary>
    <p>${t('The baseline smooths earlier M4.5+ events with a 25 km Gaussian. Omori controls timing. Only the location weights change here. The point model puts the whole moment at the hypocentre. Uniform slip spreads equal moment across the rupture with mean rake. Finite uses each patch’s location, moment and rake. Reversing the stress sign is a diagnostic control.','आधार मोडेलले अघिल्ला M4.5+ घटनामा २५ किमिको गाउसियन प्रयोग गर्छ। समय ओमोरीले निर्धारण गर्छ। यहाँ स्थानको भार मात्र बदलिन्छ। बिन्दु मोडेलमा सबै आघूर्ण उद्गममा र समान मोडेलमा सतहभरि बाँडिन्छ। सतह मोडेलमा प्रत्येक खण्डको स्थान, आघूर्ण र रेक प्रयोग हुन्छ। उल्टो चिह्न नियन्त्रण परीक्षण हो।')}</p>
    <code>ΔCFS = Δτ + 0.4 Δσₙ<br>wᵢ = exp[tanh(ΔCFSᵢ / 10 kPa)]<br>pᵢ = 0.98 × Kᵢwᵢ / Σ(Kⱼwⱼ) + 0.02 / 1961</code>
    <p>${t('Positive normal stress means unclamping. Static mainshock only, 5 km smoothed point moments in a full elastic space, Poisson ratio 0.25. Receivers share the source strike, dip and moment-weighted circular mean rake. The 10 km run samples cell centres. The 5 km run averages four subcell stresses before weighting the same 10 km cells. Finer sampling does not improve the original slip resolution.','धनात्मक सामान्य तनावले दबाब घटेको जनाउँछ। मुख्य भूकम्प मात्र, ५ किमि समतलीकरण, पोइसन अनुपात ०.२५। ग्रहण गर्ने तलमा स्रोतको स्ट्राइक, डिप र भारित औसत रेक प्रयोग हुन्छ। १० किमिमा केन्द्र, ५ किमिमा चार उपकोषको औसत तनाव लिइन्छ। मूल चिप्लाइको विवरण यथावत् छ।')}</p></details>
    <details><summary>${t('How to read the experiment','परीक्षण कसरी बुझ्ने?')}</summary>
    <p>${t('Each mainshock has eleven seven-day windows starting on day 7 through day 77, within 250 km. Only earlier catalogue events shape the baseline. Distance runs from the highest-weight cell centre to the first M4.5+ event. Location loss is −ln(weight of nearest cell). Empty weeks have no location score. The CSV includes all windows at the selected depth, plus the unfiltered Dingri variant.','प्रत्येक मुख्य धक्कापछि २५० किमिभित्र दिन ७ देखि ७७ सम्म सात दिनका ११ परीक्षण छन्। अघिल्ला घटनाले मात्र आधार बनाउँछन्। धेरै भार भएको कोषदेखि पहिलो M4.5+ घटनासम्म दूरी नापिन्छ। घटना नभएको सातामा दूरी दिइँदैन। CSV मा छानिएको गहिराइका सबै साता र पूरा दिङ्ग्री सूची छन्।')}</p>
    <p>${t('These later rupture inversions were unavailable at some historical cutoffs. This retrospective analysis isolates the mainshock, unlike the cumulative Nepal study. Fault orientation, elastic structure and near-source smoothing can change the results. Two external sequences cannot establish prediction skill.','केही ऐतिहासिक समयमा यी सतह मोडेल उपलब्ध थिएनन्। यो अध्ययनले मुख्य भूकम्पको मात्र प्रभाव जाँच्छ। भ्रंशको दिशा, संरचना र समतलीकरणले नतिजा बदल्न सक्छन्। दुई शृङ्खलाबाट भविष्यवाणी क्षमता प्रमाणित हुँदैन।')}</p></details>
    <details><summary>${t('Source models and catalogue queries','स्रोत मोडेल र अभिलेख')}</summary>
    ${sets.map((g,i)=>`<p>${label(i)} · ${tag(url(g.id),'USGS')} · ${tag(g.query,'ComCat')} · ${tag(g.url,i===3?'Tectonics §4.4':'USGS .param')} · ${g.nx} × ${g.ny} · ${g.strike}° / ${g.dip}°</p>`).join('')}
    <p>${t('Chamoli uses a simplified 30.9 × 13.4 km rectangle centred at the catalogue epicentre, 15.75 km deep. We assume 0.65 m reverse slip, no lateral slip and 30 GPa rigidity. The 72 subdivisions are numerical only.','चमोलीमा ३०.९ × १३.४ किमिको आयत, अभिलेखित अधिकेन्द्रमा १५.७५ किमि गहिराइ, ०.६५ मिटर उल्टो चिप्लाइ र ३० GPa मानिएको छ। ७२ खण्ड गणनाका लागि मात्र हुन्।')}</p>
    <p><a href="data/ruptures.json" download>${t('Input data','तथ्याङ्क')} ↓ JSON</a> · ${tag('https://github.com/eq-sentry-nepal/eqsentry/blob/main/scripts/rupture-inputs.mjs',t('Data preparation','तथ्याङ्क तयारी'))} · ${tag('https://github.com/eq-sentry-nepal/eqsentry/blob/main/assets/js/rupture.js',t('Equations','समीकरण'))}</p>
    </details></div>`;
  }

  function render(focus){
    const run=stack.runs[caseId],w=run.weeks[v.week],g=sets[caseId],s=w.scores[v.model],b=w.scores[0];
    const time=q=>run.main.date+q.cut*86400000;
    const layers=[t('Stress change','तनाव परिवर्तन'),t('Model weight','मोडेल भार'),t('Omori weight','ओमोरी भार'),t('3D rupture slip','३डी चिप्लाइ')];
    const chart=run.weeks.filter(q=>q.hit),max=Math.max(1,...chart.flatMap(q=>[q.scores[0].miss,q.scores[v.model].miss]));
    const active=[...root.querySelectorAll('details')].map(d=>d.open);
    const [x,y]=cells[s.peak];
    const cases=sets.map((d,i)=>`<button id="rCase${i}" aria-pressed="${caseId===i}"><b>${label(i)}</b><small>M${d.rows[0][2]} · ${kinds()[i]}</small></button>`).join('');
    root.innerHTML=`<div class="rTop"><div><div class="labKicker">${t('Coulomb stress transfer','कुलम्ब तनाव स्थानान्तरण')}</div>
    <h2>${t('Does a finer fault model locate the next event better?','के सूक्ष्म भ्रंश मोडेलले अर्को घटना राम्रोसँग देखाउँछ?')}</h2></div>
    <button id="rReset">${t('Reset','रिसेट')}</button></div>
    <p class="rGuide">${t('Start with a rupture. Compare the model peak with the first M4.5+ event recorded each week.','भ्रंश छान्नुहोस्। हरेक साताको पहिलो M4.5+ घटनासँग मोडेलको उच्चतम स्थान तुलना गर्नुहोस्।')} <a href="#rCompare" id="rJump">${t('See all results','सबै नतिजा')} ↓</a></p>
    <div class="rCases">${cases}</div>
    <div class="rFrame">
    <div class="rPlot">
      <div class="rKey">${v.layer===3?t('Slip in metres · dark to gold','चिप्लाइ मिटरमा · गाढादेखि सुनौलो'):v.layer?`<span style="color:#66dedf">${t('Brighter cells have higher weight','उज्यालो कोषमा बढी भार')}</span>`:`<span style="color:#8ec5ff">− ${t('Unloaded','तनाव घटेको')}</span><span style="color:#ff9879">+ ${t('Loaded','तनाव बढेको')}</span><span>ΔCFS · kPa</span>`}</div>
      <canvas tabindex="0" role="img" aria-label="${label(caseId)} · ${layers[v.layer]}" aria-describedby="rExplain rProbe" width="1120" height="880" id="rCanvas"></canvas>
      <div class="rKey">${v.layer===3?'':`<span>◆ ${t('Model','मोडेल')}</span><span style="color:#68e9f3">□ Omori</span><span style="color:#ffde75">● ${t('Observed','अवलोकन')}</span>`}</div>
      <p class="rCaption" id="rExplain">${v.layer===3?t('The source plane shows the original slip model. Rotate to inspect individual patches.','मूल सतहका खण्ड हेर्न घुमाउनुहोस्।'):t('Pale dots show earlier events. The outline marks the source plane. Overlapping peaks share a square and diamond.','फिका बिन्दु अघिल्ला घटना हुन्। रेखाले स्रोत सतह देखाउँछ। चौकोस र हीरा एउटै ठाउँमा हुन सक्छन्।')} ${t('Tap or use arrow keys to inspect.','थिच्नुहोस् वा तीर बटन प्रयोग गर्नुहोस्।')}</p>
      <output id="rProbe" class="rReadout"></output>
    </div>
    <div class="rControls">
      <div class="trialCard rOptions">
        <div class="rTwin">${opt('rModel',t('Test model','परीक्षण मोडेल'),models().slice(1),v.model-1)}${opt('rDepth',t('Receiver depth','ग्रहण गहिराइ'),['5 km','10 km','15 km'],depth/5-1)}</div>
        <div class="rTwin">${opt('rLayer',t('Map layer','नक्सा तह'),layers,v.layer)}${v.layer===3?`<label>${t('Rotate','घुमाउनुहोस्')} <output id="rDegree">${v.yaw}°</output><input type="range" id="rYaw" min="-180" max="180" value="${v.yaw}"></label>`:opt('rZoom',t('Map extent','क्षेत्र'),['±250 km','±140 km','±80 km'],v.zoom)}</div>
        <div><label for="rWeek">${t('Week starting · UTC','साता सुरु · UTC')}</label><div class="rWeek"><button id="rPrev" aria-label="${t('Previous week','अघिल्लो साता')}" ${!v.week?'disabled':''}>←</button><select id="rWeek">${run.weeks.map((q,i)=>`<option value="${i}" ${v.week===i?'selected':''}>${date(time(q))} · ${q.hit?'M'+q.hit.m:'—'}</option>`).join('')}</select><button id="rNext" aria-label="${t('Next week','अर्को साता')}" ${v.week===10?'disabled':''}>→</button></div></div>
      </div>
      <div class="trialCard" aria-live="polite"><h3>${t('Distance to first event','पहिलो घटनासम्म दूरी')}</h3>
      <div class="rScore"><div><small>Omori</small><b class="aqua">${fmt(b.miss)}${w.hit?' km':''}</b></div><div><small>${models()[v.model]}</small><b class="orange">${fmt(s.miss)}${w.hit?' km':''}</b></div></div>
      <p>${w.hit?`${s.miss===b.miss?t('Same distance','समान दूरी'):fmt(Math.abs(s.miss-b.miss))+' km '+(s.miss<b.miss?t('closer','नजिक'):t('farther','टाढा'))} · ${tag(url(w.hit.id),'M'+w.hit.m+' · '+date(w.hit.date))}<br>${w.hit.lat}°N · ${w.hit.lon}°E · ${w.hit.z} km`:t('No qualifying event. No distance scored.','योग्य घटना छैन। दूरी गणना भएन।')}</p>
      <p>${t('Model peak','मोडेल शिखर')} · ${fmt(run.main.lat+y/111.2,3)}°N · ${fmt(run.main.lon+x/(111.2*Math.cos(run.main.lat*Math.PI/180)),3)}°E</p>
      ${w.hit?`<div class="rDiagnostic"><strong>${t('At the observed cell','अभिलेखित कोषमा')}</strong>
        <p>ΔCFS ${fmt(s.stress,2)} kPa · ${t('cell weight','कोष भार')}<br>Omori ${fmt(100*b.grid[w.index],4)}% → ${fmt(100*s.grid[w.index],4)}%</p></div>`:''}
      <p>${g.type==='scenario'?t('Uniform reconstruction','समान पुनर्निर्माण'):'USGS'} · ${g.nx*g.ny} ${t('patches','खण्ड')} · ${g.strike}° / ${g.dip}° · ${t('mean rake','औसत रेक')} ${fmt(run.field.rake)}°</p></div>
    </div></div>
    <div class="rSection"><div class="rTop"><h3>${label(caseId)} · ${t('Weekly misses','साप्ताहिक त्रुटि')}</h3>
    <div class="rKey"><span><i style="background:var(--aqua)"></i>Omori</span><span><i style="background:var(--orange)"></i>${models()[v.model]}</span></div></div>
    <p class="labSmall">${chart.length}/11 ${t('weeks with events. Shorter bars mean smaller errors. Select a week to view its map. The number is the model miss.','घटना भएका साता। सानो पट्टी कम त्रुटि हो। नक्साका लागि साता छान्नुहोस्। अङ्कले मोडेलको दूरी जनाउँछ।')}</p>
    <div class="rChart">${chart.map(q=>`<button id="rBar${q.cut}" aria-pressed="${q===w}" aria-label="${date(time(q))} Omori ${fmt(q.scores[0].miss)} km · ${models()[v.model]} ${fmt(q.scores[v.model].miss)} km"><span>${date(time(q)).slice(5)}</span><span><i style="background:var(--aqua);width:${100*q.scores[0].miss/max}%"></i><i style="background:var(--orange);width:${100*q.scores[v.model].miss/max}%"></i></span><span>${fmt(q.scores[v.model].miss)} km</span></button>`).join('')}</div></div>
    ${comparisons()}${guide()}`;
    root.querySelectorAll('details').forEach((d,i)=>d.open=!!active[i]);
    const draw=()=>plot(el('rCanvas'),run,v,g,t);
    draw();
    window.LabAtlas?.compare('rCanvas',run.main,s.grid,w.hit);
    const show=(id,changes)=>{Object.assign(v,changes,{pick:null});render(id)};
    el('rJump').onclick=e=>{e.preventDefault();const box=el('rCompare');box.tabIndex=-1;box.focus({preventScroll:true});box.scrollIntoView()};
    el('rReset').onclick=()=>{caseId=0;Object.assign(v,defaults);load(10)};
    sets.forEach((d,i)=>el('rCase'+i).onclick=()=>{caseId=i;show('rCase'+i,{week:0})});
    el('rDepth').onchange=e=>load((+e.target.value+1)*5);
    for(const k of ['Model','Layer','Week','Zoom']){
      const node=el('r'+k);
      if(node)node.onchange=e=>show(node.id,{[k.toLowerCase()]:Number(e.target.value)+(k==='Model'?1:0)});
    }
    if(el('rYaw'))el('rYaw').oninput=e=>{v.yaw=Number(e.target.value);el('rDegree').textContent=v.yaw+'°';draw()};
    el('rPrev').onclick=()=>show(v.week===1?'rWeek':'rPrev',{week:v.week-1});
    el('rNext').onclick=()=>show(v.week===9?'rWeek':'rNext',{week:v.week+1});
    chart.forEach(q=>el('rBar'+q.cut).onclick=()=>{
      show('rCanvas',{week:q.cut/7-1,layer:v.layer===3?0:v.layer});
      el('rCanvas').scrollIntoView({block:'center'});
    });
    el('rCsv').onclick=()=>{
      const rows=R.csv(stack.runs.concat(stack.radius)),a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([rows.join('\n')+'\n'],{type:'text/csv'}));
      a.download='himalaya-coulomb-'+depth+'km.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    };
    if(focus)el(focus)?.focus({preventScroll:true});
  }
  function failed(){
    root.inert=false;root.removeAttribute('aria-busy');stack=null;
    root.innerHTML=`<p role="alert">${t('Rupture study unavailable.','भ्रंश अध्ययन उपलब्ध छैन।')}</p><button id="rRetry">${t('Retry','पुनः प्रयास')}</button>`;
    el('rRetry').onclick=init;
  }
  function load(z){
    if(worker)worker.terminate();
    depth=z;
    if(cache.has(z)){stack=cache.get(z);render('rDepth');return}
    const updating=!!stack;
    if(updating){
      root.setAttribute('aria-busy','true');
      el('rDepth').disabled=true;
      el('rDepth').insertAdjacentHTML('afterend','<progress id="rProgress" max="4" value="0"></progress>');
      root.inert=true;
    }else root.innerHTML=`<div class="rBusy" role="status">${t('Computing Coulomb stress across four rupture surfaces','चार सतहको कुलम्ब तनाव गणना हुँदैछ')} · ${z} km<progress id="rProgress" max="4" value="0"></progress></div>`;
    progress=0;
    const result={runs:[]};
    try{
      worker=new Worker('assets/js/rupture.js');
      worker.onerror=failed;
      worker.onmessage=({data:{index,run,radius}})=>{
        result.runs[index]=run;
        if(radius)result.radius=radius;
        el('rProgress').value=++progress;
        if(progress===sets.length){
          worker.terminate();stack=result;cache.set(z,result);root.inert=false;root.removeAttribute('aria-busy');render(updating?'rDepth':null);
        }
      };
      worker.postMessage({sets,depth:z});
    }catch{failed()}
  }
  async function init(){
    try{
      const response=await fetch('data/ruptures.json');
      if(!response.ok)throw Error('Data unavailable');
      sets=await response.json();
      load(depth);
    }catch{failed()}
  }
  document.addEventListener('eq:langchange',()=>{if(stack&&!root.inert)render()});
  init();
};
}
