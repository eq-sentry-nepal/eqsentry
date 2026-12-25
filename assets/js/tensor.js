/* Mainshock stress changes in N,E,down coordinates, kPa, tension positive.
   The six components below expand the same regularized Kelvin solution as
   LoadLab.transfer. The receiver projection happens AFTER summing the sources. */
(function(scope){
  'use strict';
  const worker=typeof importScripts==='function'&&typeof document==='undefined';
  if(worker)importScripts('rupture.js');
  const R=scope.RuptureLab,T=scope.GorkhaTrials;
  const depths=[5,10,15],names=['omori','fixed10','variable10','fixed3d','variable3d'];
  const components=['NN','EE','DD','NE','ND','ED'];
  const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
  function tensor(x,y,z,patches){
    let nn=0,ee=0,dd=0,ne=0,nd=0,ed=0;
    for(const p of patches){
      const a=(y-p.y)*1000,b=(x-p.x)*1000,c=(z-p.z)*1000;
      const r2=a*a+b*b+c*c,inv=1/(r2+p.core*p.core),h=p.core*p.core*inv;
      const u=p.u,n=p.n;
      const ru=a*u[0]+b*u[1]+c*u[2],rn=a*n[0]+b*n[1]+c*n[2],q=2*ru*rn;
      const va=u[0]*rn+n[0]*ru,vb=u[1]*rn+n[1]*ru,vc=u[2]*rn+n[2]*ru;
      const k=p.moment*inv*Math.sqrt(inv)/(12000*Math.PI);
      // A M + B(v r' + r v') + C r r' + D I. v=M r, q=r' M r.
      const A=k*(2+9*h-22.5*h*h),B=k*(3-22.5*h)*inv,C=-30*k*q*inv*inv;
      const D=k*q*inv*(18-22.5*h-15*r2*inv);
      nn+=2*A*u[0]*n[0]+2*B*va*a+C*a*a+D;
      ee+=2*A*u[1]*n[1]+2*B*vb*b+C*b*b+D;
      dd+=2*A*u[2]*n[2]+2*B*vc*c+C*c*c+D;
      ne+=A*(u[0]*n[1]+u[1]*n[0])+B*(va*b+vb*a)+C*a*b;
      nd+=A*(u[0]*n[2]+u[2]*n[0])+B*(va*c+vc*a)+C*a*c;
      ed+=A*(u[1]*n[2]+u[2]*n[1])+B*(vb*c+vc*b)+C*b*c;
    }
    return [nn,ee,dd,ne,nd,ed];
  }
  function resolve(s,{n,u}){
    const a=s[0]*n[0]+s[3]*n[1]+s[4]*n[2],b=s[3]*n[0]+s[1]*n[1]+s[5]*n[2],c=s[4]*n[0]+s[5]*n[1]+s[2]*n[2];
    return a*(u[0]+.4*n[0])+b*(u[1]+.4*n[1])+c*(u[2]+.4*n[2]);
  }
  function receivers(main,history,sets){
    const file=history.files.find(f=>f.id===main.id);
    if(!file||file.time!==main.date)throw Error('Check receiver epoch');
    // USGS events in Nepal (site Natural Earth border) plus the full Gorkha replay.
    const omit=new Set(['usp000e38d','usp000e9c4',...sets.find(g=>g.id==='us20002926').rows.map(r=>r[0])]);
    const events=[];
    for(const id of file.events){
      const e=history.catalogue[id];
      if(e.time>main.date-86400000||main.id==='us6000pi9w'&&omit.has(id))continue;
      const [lon,lat]=e.coords;
      events.push({id,...e,x:(lon-main.lon)*111.2*Math.cos(main.lat*Math.PI/180),y:(lat-main.lat)*111.2,
        axes:e.planes.map(p=>R.basis(...p))});
    }
    if(!events.length)throw Error('Missing receiver mechanisms');
    return events;
  }
  function simulate(data,history,sets){
    const rows=data.id==='us6000pi9w'?data.rows.filter(r=>r[0]!=='us6000pvwf'):data.rows;
    const seq=T.catalogue(rows,data.id),main=seq[0];
    const events=receivers(main,history,sets),patches=R.surface(data,main),rad=Math.PI/180;
    const angle=f=>patches.reduce((s,p)=>s+p.moment*f(p.rake*rad),0);
    const axes=R.basis(data.strike,data.dip,Math.atan2(angle(Math.sin),angle(Math.cos))/rad);
    const support=T.cells.map(([x,y])=>{
      const raw=events.map(e=>1/(25**2+(e.x-x)**2+(e.y-y)**2)),total=raw.reduce((a,b)=>a+b,0);
      return raw.map(w=>w/total);
    });
    const layers=depths.map(z=>{
      const fixed=[],variable=[];
      const matrix=T.cells.map(([x,y],i)=>{
        const s=[0,0,0,0,0,0];
        for(const dx of [-2.5,2.5])for(const dy of [-2.5,2.5]){
          const part=tensor(x+dx,y+dy,z,patches);
          for(let j=0;j<6;j++)s[j]+=.25*part[j];
        }
        fixed.push(resolve(s,axes));
        variable.push(events.reduce((v,e,k)=>v+support[i][k]*.5*(resolve(s,e.axes[0])+resolve(s,e.axes[1])),0));
        return s;
      });
      return {z,matrix,fixed,variable};
    });
    const weeks=T.weeks(seq).map(({models,targets,cut})=>{
      const base=models[1].grid,{hit,index}=targets[0];
      const byDepth=key=>layers.map(l=>R.adjust(base,l[key]));
      const mix=maps=>base.map((_,i)=>(maps[0][i]+maps[1][i]+maps[2][i])/3);
      const a=byDepth('fixed'),b=byDepth('variable');
      const scores=[base,a[1],b[1],mix(a),mix(b)].map(grid=>{
        const peak=grid.indexOf(Math.max(...grid)),[x,y]=T.cells[peak];
        return {peak,grid,miss:hit?Math.hypot(x-hit.pos[0],y-hit.pos[1]):null,loss:hit?-Math.log(grid[index]):null};
      });
      return {cut,hit,index,scores};
    });
    const nearest=support.map(w=>{const weight=Math.max(...w);return {event:w.indexOf(weight),weight}});
    return {id:main.id,main,weeks,layers,events,nearest,url:history.files.find(f=>f.id===main.id).url};
  }
  function csv(runs){
    const out=['main_id,sample,prior_mechanisms,updated_before_main,cut_day,start_utc,model,peak_lon,peak_lat,first_id,first_m,first_lon,first_lat,miss_km,log_loss,weight_at_event'];
    for(const {main,weeks,events} of runs)for(const w of weeks)w.scores.forEach((s,i)=>{
      const [x,y]=T.cells[s.peak],h=w.hit;
      out.push([main.id,main.id==='us20002926'?'reference':main.id==='usp00095cb'?'scenario':'external',
        events.length,events.filter(e=>e.updated<main.date).length,w.cut,new Date(main.date+w.cut*86400000).toISOString(),names[i],
        main.lon+x/(111.2*Math.cos(main.lat*Math.PI/180)),main.lat+y/111.2,h?.id,h?.m,h?.lon,h?.lat,s.miss,s.loss,h?s.grid[w.index]:null].join(','));
    });
    return out;
  }
  function volume(run){
    const rows=['main_id,east_km,north_km,depth_km,'+components.map(k=>'delta_'+k+'_kPa').join(',')+',fixed_kPa,variable_kPa,leading_event,leading_weight'];
    for(const l of run.layers)T.cells.forEach(([x,y],i)=>{
      const p=run.nearest[i];
      rows.push([run.id,x,y,l.z,...l.matrix[i],l.fixed[i],l.variable[i],run.events[p.event].id,p.weight].join(','));
    });
    return rows;
  }
  scope.TensorLab={simulate,depths,names,components,tensor,resolve,csv,volume,receivers};
  if(worker)scope.onmessage=({data:{sets,history}})=>{
    for(const s of sets)scope.postMessage(simulate(s,history,sets));
  };
})(globalThis);

if(typeof document!=='undefined'){
function draw(canvas,run,v,t){
  const cells=globalThis.GorkhaTrials.cells,cs=globalThis.TensorLab.components;
  const w=run.weeks[v.week],s=w.scores[v.model],layer=run.layers[v.depth];
  const ctx=canvas.getContext('2d'),angle=v.yaw*Math.PI/180;
  const farthest=Math.max(...[cells[s.peak],cells[w.scores[0].peak],w.hit?.pos||[0,0],cells[w.index]||[0,0]].map(p=>Math.hypot(...p)));
  const extent=v.area?250:Math.min(250,Math.max(100,Math.ceil((farthest+12)/25)*25));
  const stack=v.view===0,unit=(stack?192:225)/extent;
  if(Math.hypot(...cells[v.cell])>extent)v.cell=s.peak;
  ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,600,550);
  const xy=([x,y],k)=>stack?[300+unit*(x*Math.cos(angle)-y*Math.sin(angle)),122+151*k-unit*.34*(y*Math.cos(angle)+x*Math.sin(angle))]:[300+x*unit,270-y*unit];
  const path=(arr,fill,stroke,width=1)=>{
    ctx.beginPath();arr.forEach(([x,y])=>ctx.lineTo(x,y));ctx.closePath();
    if(fill){ctx.fillStyle=fill;ctx.fill()}
    if(stroke){ctx.lineWidth=width;ctx.strokeStyle=stroke;ctx.stroke()}
  };
  const text=(a,x,y,col='#c8dbf2')=>{ctx.fillStyle=col;ctx.font='600 16px monospace';ctx.fillText(a,x,y)};
  const mixed=(a,b,f)=>'rgb('+a.map((x,i)=>Math.round(x+(b[i]-x)*f)).join(',')+')';
  const weight=v.field===2,largest=Math.max(...s.grid);
  const value=(l,i)=>v.field===0?l.variable[i]:v.field===1?l.fixed[i]:weight?s.grid[i]:l.matrix[i][v.field-3];
  const colour=n=>weight?mixed([19,42,67],[79,242,224],Math.sqrt(n/largest)):
    mixed([27,48,74],n<0?[54,149,255]:[255,101,58],Math.tanh(Math.abs(n)/80));
  const probes=[];
  document.getElementById('sExtent').textContent=t('Radius','त्रिज्या')+' '+extent+' km';
  function mark(p,k,kind){
    const [x,y]=xy(p,k);
    
    if(kind==='peak')path([[x,y-8],[x+8,y],[x,y+8],[x-8,y]],'#fff','#081322',1.5);
    else if(kind==='base'){ctx.lineWidth=2;ctx.strokeStyle='#6af5fe';ctx.strokeRect(x-10,y-10,20,20)}
    else{
      ctx.beginPath();ctx.arc(x,y,kind==='hit'?6:13,0,Math.PI*2);
      if(kind==='hit'){ctx.fillStyle='#ffda65';ctx.fill()}
      ctx.lineWidth=2;ctx.strokeStyle=kind==='hit'?'#101922':'white';ctx.stroke();
    }
  }
  for(let k=0;k<3;k++){
    if(!stack&&k!==v.depth)continue;
    const l=run.layers[k];
    cells.forEach(([x,y],i)=>{
      
      if(Math.hypot(x,y)>extent)return;
      const rect=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>xy([x+5.25*a,y+5.25*b],k));
      path(rect,colour(value(l,i)),null);
      probes.push([...xy([x,y],k),k,i]);
    });
    if(!stack){
      for(let r=-Math.floor(extent/50)*50;r<=extent;r+=50){
        path([xy([r,-extent],k),xy([r,extent],k)],null,'#bdddfa35');
        path([xy([-extent,r],k),xy([extent,r],k)],null,'#bdddfa35');
      }
      const count=run.events.filter(e=>Math.hypot(e.x,e.y)<=extent);
      for(const e of count){
        const [x,y]=xy([e.x,e.y],k);
        for(const [strike] of e.planes){
          const a=strike*Math.PI/180,b=10*Math.sin(a),c=10*Math.cos(a);
          path([[x-b,y+c],[x+b,y-c]],null,'#e5eef5bc',1.65);
        }
      }
    }
    const shown=k===v.depth;
    text(l.z+' km',12,stack?126+151*k:36,shown?'#70f0e0':'#c2d1e8');
    if(shown){
      mark(cells[w.scores[0].peak],k,'base');mark(cells[s.peak],k,'peak');
      if(w.hit)mark(w.hit.pos,k,'hit');
      mark(cells[v.cell],k,'probe');
    }
  }
  if(stack){
    const [x,y]=xy([0,extent*.4],0),dx=(x-300)*.52,dy=(y-122)*.52;
    path([[523,66],[523+dx,66+dy]],null,'#9adcec',2);
    text('N',518+dx,61+dy);
  }else{
    text('↑ N',530,36);
    ctx.fillStyle='#bae1ee';ctx.fillRect(70,530,50*unit,3);text('50 km',80+50*unit,537);
  }
  text(weight?t('2D weight','२डी भार'):v.field<2?'ΔCFS':cs[v.field-3],10,stack?30:62);
  const update=(i,k)=>{
    v.cell=i;v.depth=k;
    document.getElementById('sDepth').value=k;
    draw(canvas,run,v,t);
  };
  canvas.onpointerdown=e=>{
    const b=canvas.getBoundingClientRect(),px=(e.clientX-b.left)*600/b.width,py=(e.clientY-b.top)*550/b.height;
    let dist=Infinity,choice;
    for(const p of probes){const d=Math.hypot(p[0]-px,p[1]-py);if(d<dist){dist=d;choice=p}}
    if(choice&&dist<20)update(choice[3],choice[2]);
  };
  canvas.onkeydown=e=>{
    if(!['ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const [x,y]=cells[v.cell],dx=10*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),dy=10*((e.key==='ArrowUp')-(e.key==='ArrowDown'));
    const next=probes.find(p=>p[2]===v.depth&&cells[p[3]][0]===x+dx&&cells[p[3]][1]===y+dy);
    if(next)update(next[3],v.depth);
  };
  const f=n=>n.toFixed(2),get=id=>document.getElementById(id);
  const [x,y]=cells[v.cell],m=run.main,[a,b,c,d,e,g]=layer.matrix[v.cell],lead=run.nearest[v.cell],src=run.events[lead.event];
  get('sRead').textContent=(m.lat+y/111.2).toFixed(3)+'°N · '+(m.lon+x/(111.2*Math.cos(m.lat*Math.PI/180))).toFixed(3)+'°E · '+layer.z+' km · '+(weight?(100*value(layer,v.cell)).toFixed(4)+'%':f(value(layer,v.cell))+' kPa');
  get('sValues').innerHTML=[[a,d,e],[d,b,g],[e,g,c]].map((row,i)=>'<tr><th scope="row">'+('NED'[i])+'</th>'+row.map(n=>'<td>'+f(n)+'</td>').join('')+'</tr>').join('');
  get('sSource').innerHTML=`<a href="https://earthquake.usgs.gov/earthquakes/eventpage/${src.id}/moment-tensor" target="_blank" rel="noopener">${src.id} ↗</a> · ${(100*lead.weight).toFixed(1)}%<br>${src.planes.map(p=>p.join('° / ')+'°').join('<br>')}`;
  get('sProfile').innerHTML=run.layers.map((l,j)=>`<tr class="${j===v.depth?'chosen':''}"><td>${l.z} km</td><td>${f(l.fixed[v.cell])}</td><td>${f(l.variable[v.cell])}</td></tr>`).join('');
}
globalThis.TensorLab.mount=function mount(root,t){
  const T=globalThis.TensorLab,R=globalThis.RuptureLab,$=id=>document.getElementById(id);
  const runs=[],state={week:0,view:0,area:0,yaw:23,depth:1,field:0,model:4,cell:0};
  let index=1,worker;
  const names=()=>['Omori',t('Fixed · 10 km','स्थिर · १० किमि'),t('Variable · 10 km','परिवर्तनशील · १० किमि'),t('Fixed · 3 depths','स्थिर · ३ गहिराइ'),t('Variable · 3 depths','परिवर्तनशील · ३ गहिराइ')];
  const cases=()=>[t('Kashmir','कश्मीर')+' 2005',t('Dingri','दिङ्ग्री')+' 2025',t('Gorkha','गोरखा')+' 2015',t('Chamoli','चमोली')+' 1999'];
  const tags=()=>[t('External','बाह्य'),t('External','बाह्य'),t('Reference','सन्दर्भ'),t('Scenario','परिदृश्य')];
  const fmt=(n,p=1)=>Number.isFinite(n)?n.toFixed(p):'—';
  const date=ms=>new Date(ms).toISOString().slice(0,10);
  const select=(id,label,items,k)=>`<label>${label}<select id="${id}">${items.map((v,i)=>`<option value="${i}" ${k===i?'selected':''}>${v}</option>`).join('')}</select></label>`;
  const table=(cols,body,id='')=>`<div class="labScroll" tabindex="0"><table><thead><tr>${cols.map(c=>`<th scope="col">${c}</th>`).join('')}</tr></thead><tbody ${id?'id="'+id+'"':''}>${body}</tbody></table></div>`;
  const link=(url,text)=>`<a href="${url}" target="_blank" rel="noopener">${text} ↗</a>`;
  const event=(id,text)=>link('https://earthquake.usgs.gov/earthquakes/eventpage/'+id,text);
  const download=(filename,lines)=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/csv'}));
    a.download=filename+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  function report(run){
    const pool=runs.slice(0,2).flatMap(r=>r.weeks);
    const data=names().map((name,i)=>{
      const s=R.summary(pool,i),selected=R.summary(run.weeks,i);
      return `<tr class="${i===state.model?'chosen':''}"><td>${name}</td><td>${fmt(s.median)}</td><td>${fmt(s.mean,2)}</td><td>${s.within}/${s.n}</td><td>${fmt(s.loss,4)}</td><td>${fmt(selected.median)}</td></tr>`;
    }).join('');
    const rows=runs.map((r,i)=>{
      const old=R.summary(r.weeks,1),v=R.summary(r.weeks,4);
      const delta=r.weeks.filter(w=>w.hit).map(w=>w.scores[4].miss-w.scores[1].miss);
      return `<tr class="${index===i?'chosen':''}"><td>${cases()[i]}<br><small>${tags()[i]}</small></td><td>${old.n}/11</td><td>${fmt(R.summary(r.weeks,0).median)}</td><td>${fmt(old.median)}</td><td>${fmt(v.median)}</td><td>${[delta.filter(x=>x<0).length,delta.filter(x=>x===0).length,delta.filter(x=>x>0).length].join(' / ')}</td></tr>`;
    }).join('');
    const summary=R.summary(pool,4),omori=R.summary(pool,0);
    return `<section class="rSection" id="sComparison">
      <div class="rTop"><h3>${t('External test · Kashmir + Dingri','बाह्य परीक्षण · कश्मीर + दिङ्ग्री')}</h3><button id="sExport">${t('Weekly scores','साप्ताहिक अङ्क')} ↓ CSV</button></div>
      <p>${t('Median distance to the first M4.5+ event','पहिलो M4.5+ घटनासम्मको मध्य दूरी')} · Omori <b>${fmt(omori.median)} km</b> · ${names()[4]} <b>${fmt(summary.median)} km</b></p>
      ${table([t('Model','मोडेल'),t('Median km','मध्य किमि'),t('Mean km','औसत किमि'),'≤50 km',t('Log loss','लग हानि'),cases()[index]+' · km'],data)}
      <p class="labSmall">${t('The first four metrics pool 14 active weeks. The final column gives the selected sequence’s median. Lower distance and log loss are better. A smaller log loss means more weight at the observed cells on average.','पहिला चार मापन १४ सक्रिय साताका हुन्। अन्तिम स्तम्भ छानिएको शृङ्खलाको मध्य दूरी हो। कम दूरी र कम लग हानि राम्रो हो।')}</p>
      <h3>${t('Did the combined model improve the median miss?','संयुक्त मोडेलले मध्य त्रुटि घटायो?')}</h3>
      ${table([t('Sequence','शृङ्खला'),t('Active','सक्रिय'),'Omori km',t('Fixed 10 km','स्थिर १० किमि'),t('Combined km','संयुक्त किमि'),t('Closer / tied / farther vs fixed','स्थिरभन्दा नजिक / बराबर / टाढा')],rows)}
      <p class="labSmall">${t('Only the first Dingri week moved closer in the external test. The other 13 peaks stayed put. Kashmir and Chamoli use later revisions of earlier focal mechanisms. Two external sequences cannot establish earthquake prediction skill.','बाह्य परीक्षणमा दिङ्ग्रीको पहिलो साता मात्र नजिक भयो। बाँकी १३ शिखर उही स्थानमा रहे। कश्मीर र चमोलीमा पछि संशोधित पुराना स्रोत प्रयोग भए। दुई शृङ्खलाले भविष्यवाणी प्रमाणित गर्दैनन्।')}</p>
    </section>`;
  }
  function evidence(run){
    const count=run.events.filter(e=>e.updated<run.main.date).length;
    const lines=run.events.map(e=>`<tr><td>${event(e.id,e.id)}</td><td>${date(e.time)}</td><td>${date(e.updated)}</td>${e.planes.map(p=>`<td>${p.join(' / ')}</td>`).join('')}</tr>`).join('');
    return `<section class="rSection"><h3>${t('Receiver evidence','भ्रंशका प्रमाण')} · ${cases()[index]}</h3>
      <p>${count}/${run.events.length} ${t('selected mechanism versions predate the mainshock. All source events occurred at least a day earlier. Update dates describe the archived version, not first publication.','छानिएका संस्करण मुख्य भूकम्पअघि अद्यावधिक भएका थिए। सबै स्रोत घटना कम्तीमा एक दिनअघिका हुन्। अद्यावधिक मिति पहिलो प्रकाशन मिति होइन।')}</p>
      <details><summary>${t('Inspect both candidate fault planes','दुवै सम्भावित भ्रंश तल हेर्नुहोस्')}</summary>
        <p>${t('Angles in degrees · strike / dip / rake','डिग्रीमा कोण · स्ट्राइक / डिप / रेक')}</p>
        ${table(['USGS',t('Origin','घटना'),t('Updated','अद्यावधिक'),t('Plane 1','तल १'),t('Plane 2','तल २')],lines)}
        ${link(run.url,t('Original ComCat search','मूल कोमक्याट खोज'))}</details>
      <details><summary>${t('Equations and assumptions','समीकरण र मान्यता')}</summary>
      <p>${t('Each rupture patch contributes a symmetric stress-change tensor in north, east and down coordinates. We retain the earlier infinite elastic medium, 5 km smoothing, Poisson ratio 0.25 and four samples per 10 km cell. The 3D volume has 1,961 cells at each of three depths. Static stress changes do not measure absolute fault stress.','हरेक खण्डबाट उत्तर, पूर्व र तल दिशाको सममित तनाव टेन्सर गणना हुन्छ। ५ किमि समतलीकरण, पोइसन अनुपात ०.२५ र १० किमि कोषमा चार नमुना यथावत् छन्। तीन गहिराइमा १,९६१ कोष छन्। यो वास्तविक कुल तनावको मापन होइन।')}</p>
      <code>ΔCFS = uᵀ Δσ n + 0.4 nᵀ Δσ n<br>wᵢ ∝ 1 / (dᵢ² + 25²) · d in km<br>p(z) ∝ K × exp[tanh(ΔCFS / 10 kPa)]<br>p₃ᴅ = [p(5) + p(10) + p(15)] / 3</code>
      <p>${t('Fixed receivers use the mainshock strike, dip and moment-weighted rake. Variable receivers average the resolved stress on both possible nodal planes of each prior earthquake. The nearer the epicentre, the larger its weight. This models local orientation uncertainty. It cannot identify which plane actually slipped. Each depth map is normalized with a 2% uniform floor. The depth average never uses the target’s depth.','स्थिर तलमा मुख्य धक्काको दिशा प्रयोग हुन्छ। परिवर्तनशीलमा प्रत्येक पुरानो घटनाका दुवै सम्भावित तलको औसत लिइन्छ। नजिकको घटनालाई बढी भार दिइन्छ। कुन तलमा चिप्लियो निश्चित छैन। हरेक नक्सामा २% समान भार छ। औसतमा पछिल्लो घटनाको गहिराइ प्रयोग हुँदैन।')}</p></details>
      <details><summary>${t('Replay rules and limitations','परीक्षणका नियम र सीमा')}</summary>
      <p>${t('We use earlier USGS moment tensors from 1976 onward within 250 km and 50 km depth. Dingri omits Nepal events and the entire Gorkha replay from its receiver set. The prior catalogue and target filter match the original Coulomb test. Each seven-day interval starts on day 7, 14, …, 77. No event means no location score. The peak is compared with the first M4.5+ epicentre. Log loss is −ln(weight in the nearest cell).','सन् १९७६ पछिका २५० किमि क्षेत्र र ५० किमि गहिराइभित्रका पुराना USGS स्रोत प्रयोग हुन्छन्। दिङ्ग्रीमा नेपाल र गोरखा शृङ्खला हटाइन्छ। दिन ७, १४ देखि ७७ सम्म सातदिने परीक्षणमा पहिलो M4.5+ घटना हेरिन्छ। घटना नहुँदा स्थानको अङ्क हुँदैन।')}</p>
      <p>${t('This reuses known outcomes and retrospective rupture inversions. Gorkha is the reference. Chamoli is a uniform-slip reconstruction. Weeks within a sequence are correlated. The maps are conditional location weights, never a public alert.','पुराना नतिजा र पछि तयार भएका सतह प्रयोग भएका छन्। गोरखा सन्दर्भ र चमोली समान चिप्लाइको पुनर्निर्माण हो। एउटै शृङ्खलाका साता सम्बन्धित छन्। यी नक्सा सार्वजनिक चेतावनी होइनन्।')}</p>
      <p><a href="#rupture">${t('Original rupture study','मूल सतह अध्ययन')}</a> · <a download href="data/receivers.json">JSON ↓</a> · ${link('https://github.com/eq-sentry-nepal/eqsentry/blob/main/scripts/receiver-inputs.mjs',t('Data source','तथ्याङ्क स्रोत'))} · ${link('https://github.com/eq-sentry-nepal/eqsentry/blob/main/assets/js/tensor.js',t('Model code','मोडेल कोड'))}</p></details>
    </section>`;
  }

  function render(focus){
    const v=state,run=runs[index],w=run.weeks[v.week],s=w.scores[v.model],hit=w.hit;
    const open=[...root.querySelectorAll('details')].map(d=>d.open);
    const labels=[t('Variable ΔCFS','परिवर्तनशील ΔCFS'),t('Fixed ΔCFS','स्थिर ΔCFS'),t('Epicentre weight','अधिकेन्द्र भार'),...T.components.map(c=>'Δσ '+c)];
    root.innerHTML=`<div class="rTop"><div><div class="labKicker">${t('3D stress tensors · historical replay','३डी तनाव टेन्सर · ऐतिहासिक परीक्षण')}</div>
      <h2>${t('How much does fault orientation change the epicentre estimate?','भ्रंशको दिशाले अधिकेन्द्रको अनुमान कति बदल्छ?')}</h2></div>
      <button id="sJump">${t('Compare scores','अङ्क तुलना')} ↓</button></div>
      <div class="rCases">${cases().map((name,i)=>`<button id="sCase${i}" aria-pressed="${i===index}"><b>${name}</b><small>M${runs[i].main.m} · ${tags()[i]}</small></button>`).join('')}</div>
      <div class="rFrame">
      <div class="rPlot">
      <div class="rKey">${v.field===2?t('Higher weight in teal · same 2D map at every depth','हरियोमा बढी भार · सबै गहिराइमा एउटै नक्सा'):`<span style="color:#9bc8ff">− ${t('Negative','ऋणात्मक')}</span><span style="color:#ffa78c">+ ${t('Positive','धनात्मक')}</span> ${labels[v.field]} · kPa`}</div>
      <div class="sRange"><span id="sExtent"></span><button id="sRangeToggle">${v.area?t('Fit to events','घटनामा मिलाउनुहोस्'):t('Full area','पूरा क्षेत्र')}</button></div>
      <canvas width="1200" height="1100" id="sMap" role="img" tabindex="0" aria-label="${cases()[index]} · ${labels[v.field]}" aria-describedby="sRead sHelp"></canvas>
      <div class="rKey"><span>◆ ${t('Model','मोडेल')}</span><span style="color:#72f5fe">□ Omori</span><span style="color:#ffde75">● ${t('Observed','अवलोकन')}</span><span>○ ${t('Probe','जाँच')}</span></div>
      <p id="sHelp" class="rCaption">${t('Tap a cell or use the arrow keys. Markers project horizontal locations onto the selected slice. Depth spacing is exaggerated.','कोष थिच्नुहोस् वा तीर बटन प्रयोग गर्नुहोस्। चिह्नले चयनित तहमा तेर्सो स्थान देखाउँछन्। गहिराइको दूरी ठूलो देखाइएको छ।')} ${v.view?t('Short lines show both candidate strikes.','छोटा रेखाले दुवै सम्भावित स्ट्राइक देखाउँछन्।'):''}</p>
      <output class="rReadout" id="sRead"></output></div>
      <div class="rControls">
       <div class="trialCard rOptions">
       ${select('sModel',t('Location model','स्थान मोडेल'),names(),v.model)}
       ${select('sWeek',t('Week starting · UTC','साता सुरु · UTC'),run.weeks.map(q=>date(run.main.date+q.cut*86400000)+' · '+(q.hit?'M'+q.hit.m:'—')),v.week)}
       <div class="rTwin">${select('sView',t('View','दृश्य'),[t('3D layers','३डी तह'),t('Plan view','माथिबाट')],v.view)}${select('sDepth',t('Inspect depth','गहिराइ जाँच'),T.depths.map(z=>z+' km'),v.depth)}</div>
       ${select('sField',t('Displayed field','देखाइएको मान'),labels,v.field)}
       ${!v.view?`<label for="sYaw">${t('Rotate layers','तह घुमाउनुहोस्')} <output id="sDegree">${v.yaw}°</output></label><input id="sYaw" type="range" min="-180" max="180" value="${v.yaw}">`:''}
       <p>${t('The view and probe depth only change the display. Choose a location model to change the score.','दृश्य र गहिराइले प्रदर्शन मात्र बदल्छन्। अङ्क बदल्न स्थान मोडेल छान्नुहोस्।')}</p>
       </div>
       <div class="trialCard" aria-live="polite"><h3>${t('Miss distance','दूरी त्रुटि')}</h3>
       <div class="rScore"><div><small>Omori</small><b class="aqua">${fmt(w.scores[0].miss)}${hit?' km':''}</b></div><div><small>${names()[v.model]}</small><b class="orange">${fmt(s.miss)}${hit?' km':''}</b></div></div>
       <p>${hit?`${event(hit.id,'M'+hit.m+' · '+date(hit.date))}<br>${hit.lat}°N · ${hit.lon}°E · ${hit.z} km<br>${t('Fixed at 10 km','१० किमिमा स्थिर')} · ${fmt(w.scores[1].miss)} km`:t('No qualifying event this week.','यो साता योग्य घटना छैन।')}</p>
       <div class="rTop"><button id="sPeak">${t('Probe peak','शिखर जाँच')}</button><button id="sHit" ${!hit?'disabled':''}>${t('Probe event','घटना जाँच')}</button></div>
       </div>
      </div></div>
      <section class="rSection">
      <div class="rTop"><h3>${t('Inside the selected cell','छानिएको कोषभित्र')}</h3><button id="sVolume">${t('Tensor data','टेन्सर डेटा')} ↓ CSV</button></div>
      <div class="sDetail"><div><h4>${t('Stress change · kPa','तनाव परिवर्तन · kPa')}</h4>${table(['Δσ','N','E','D'],'','sValues')}<p>${t('N north · E east · D down','N उत्तर · E पूर्व · D तल')}</p></div>
      <div><h4>${t('Coulomb change · kPa','कुलम्ब परिवर्तन · kPa')}</h4>${table([t('Depth','गहिराइ'),t('Fixed','स्थिर'),t('Variable','परिवर्तनशील')],'','sProfile')}
      <p>${t('Positive values favour the assumed slip direction.','धनात्मक मानले मानिएको चिप्लाइलाई सघाउँछ।')}</p></div></div>
      <div class="sDetail"><div><h4>${t('Most influential receiver record','सबैभन्दा प्रभावशाली अभिलेख')}</h4><p>${run.events.length} ${t('prior mechanisms · strike / dip / rake','अघिल्ला संयन्त्र · स्ट्राइक / डिप / रेक')}</p></div><p id="sSource"></p></div></section>
      ${report(run)}${evidence(run)}`;
    root.querySelectorAll('details').forEach((d,i)=>d.open=!!open[i]);
    const redraw=()=>draw($('sMap'),run,v,t);
    redraw();
    window.LabAtlas?.compare('sMap',run.main,s.grid,hit);
    for(const k of ['Model','View','Field','Week','Depth']){
      const id='s'+k;
      $(id).onchange=e=>{
        v[k.toLowerCase()]=+e.target.value;
        if(k==='Week'||k==='Model')v.cell=run.weeks[v.week].scores[v.model].peak;
        render(id);
      };
    }
    $('sRangeToggle').onclick=()=>{v.area=1-v.area;render('sRangeToggle')};
    if($('sYaw'))$('sYaw').oninput=e=>{v.yaw=+e.target.value;$('sDegree').textContent=v.yaw+'°';redraw()};
    cases().forEach((_,i)=>$('sCase'+i).onclick=()=>{index=i;v.week=0;v.cell=runs[i].weeks[0].scores[v.model].peak;render('sCase'+i)});
    $('sJump').onclick=()=>{$('sComparison').tabIndex=-1;$('sComparison').focus({preventScroll:true});$('sComparison').scrollIntoView()};
    $('sExport').onclick=()=>download('himalayan-tensor-scores',T.csv(runs));
    $('sVolume').onclick=()=>download(run.id+'-stress-volume',T.volume(run));
    const probe=i=>{v.cell=i;redraw();$('sMap').focus({preventScroll:true});$('sMap').scrollIntoView({block:'center'})};
    $('sPeak').onclick=()=>probe(s.peak);
    $('sHit').onclick=()=>probe(w.index);
    if(focus)$(focus)?.focus({preventScroll:true});
  }
  function fail(){
    worker?.terminate();
    root.innerHTML=`<p role="alert">${t('Tensor study unavailable.','टेन्सर अध्ययन उपलब्ध छैन।')}</p><button id="sRetry">${t('Retry','पुनः प्रयास')}</button>`;
    $('sRetry').onclick=start;
  }
  async function start(){
    runs.length=0;
    root.innerHTML=`<div class="rBusy" role="status">${t('Computing six tensor components at three depths…','तीन गहिराइमा छ अवयव गणना हुँदैछ…')}<progress max="4" value="0" id="sProgress"></progress></div>`;
    try{
      const [sets,history]=await Promise.all(['ruptures','receivers'].map(async id=>{
        const res=await fetch('data/'+id+'.json');if(!res.ok)throw Error(id);return res.json();
      }));
      worker=new Worker('assets/js/tensor.js');
      worker.onerror=fail;
      worker.onmessage=({data})=>{
        runs.push(data);$('sProgress').value=runs.length;
        if(runs.length===sets.length){
          worker.terminate();
          state.cell=runs[index].weeks[0].scores[state.model].peak;
          render();
        }
      };
      worker.postMessage({sets,history});
    }catch{fail()}
  }
  document.addEventListener('eq:langchange',()=>{if(runs.length===4)render()});
  start();
};
}
