/* Nepal time-dependent loading experiments. Retrospective sensitivity tests.
   Horizontal coordinates east/north km. Kelvin calculation north/east/down.
   Only prior earthquakes and completed UTC days enter a weekly map. */
(function(scope){
  "use strict";
  const names=['omori','etas_style','gps','locking','depth','coulomb','water','combined','velocity_scenario'];
  const day=86400000,rad=Math.PI/180,dip=10*rad,sd=Math.sin(dip),cd=Math.cos(dip);
  const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  const clip=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
  const range=n=>Array.from({length:n},(_,i)=>i);
  // North-dipping idealized thrust under the mapped front, following the
  // local strike smoothed over 50 km. Restrict to the first 200 km down dip.
  function faultFrame(main,data){
    const east=111.2*Math.cos(main.lat*rad);
    const project=([lon,lat])=>[(lon-main.lon)*east,(lat-main.lat)*111.2];
    const line=data.faults.traces.slice(62,72).flat().map(project).sort((a,b)=>a[0]-b[0]);
    function front(x){
      let w=0,y=0;
      for(const [p,q] of line){
        const h=Math.exp(-0.5*((p-x)/25)**2);
        w+=h;y+=h*q;
      }
      return y/w;
    }
    const cache=new Map();
    function receiver([x,y]){
      if(!cache.has(x)){
        const slope=(front(x+25)-front(x-25))/50;
        const b=1/Math.hypot(1,slope),a=-slope*b;
        // a,b point down dip (horizontal E,N). Slip is thrust, normal points up.
        cache.set(x,{a,b,y0:front(x),u:[-b*cd,-a*cd,-sd],n:[b*sd,a*sd,-cd],
          v:main.lon+x/east<83.7?20.5:17.8});
      }
      const f=cache.get(x),s=(y-f.y0)*f.b/cd;
      return {...f,x,y,s,z:s*sd,valid:s>=0&&s<=200,coupling:clip((110-s)/20,0,1)};
    }
    return {receiver,project,east};
  }
  // Signed static change from a smoothed, trace-free point double couple.
  // Same regularized full-space Kelvin solution as the Gorkha stress view,
  // allowing distinct source and receiver axes. Moment in Nm, result in kPa.
  function transfer(t,o){
    const r=[(t.y-o.y)*1000,(t.x-o.x)*1000,(t.z-o.z)*1000];
    const R2=dot(r,r)+o.core**2,h=o.core**2/R2;
    const ru=dot(r,o.u),rn=dot(r,o.n),q=2*ru*rn;
    const a=dot(t.u,r),b=dot(t.n,r),uu=dot(t.u,o.u),un=dot(t.u,o.n);
    const nu=dot(t.n,o.u),nn=dot(t.n,o.n);
    const va=uu*rn+un*ru,vb=nu*rn+nn*ru;
    const shear=uu*nn+un*nu,normal=2*nu*nn;
    const df=(m,x,y,v,w,diag)=>m*(1+4.5*h)+
      ((-3-22.5*h)*v*y+3*diag*q+6*x*w)/R2-15*x*q*y/(R2*R2);
    const tau=df(shear,a,b,va,vb,0)+df(shear,b,a,vb,va,0)-22.5*h*h*shear;
    const trace=(12-22.5*h)*q/R2-15*q*dot(r,r)/(R2*R2);
    const tension=trace+2*df(normal,b,b,vb,vb,1)-22.5*h*h*normal;
    return (tau+.4*tension)*o.moment/(12*Math.PI*R2**1.5)/1000;
  }
  function source(e,frame){
    const moment=10**(1.5*e.m+9.1);
    return {...frame.receiver(e.pos),z:e.z,moment,core:Math.max(10000,Math.cbrt(7*moment/(16*3e6)))};
  }
  // Directional shortening along the local thrust normal projected onto
  // the horizontal plane. Regression includes an intercept for translation.
  function gpsChange(t,sites){
    let n=0,w=0,w2=0,x=0,v=0,xx=0,xv=0;
    for(const [east,north,de,dn] of sites){
      const dx=east-t.x,dy=north-t.y,r=dx*dx+dy*dy;
      if(r>300**2)continue;
      const h=Math.exp(-r/20000),a=t.a*dx+t.b*dy,b=t.a*de+t.b*dn;
      n++;w+=h;w2+=h*h;x+=h*a;v+=h*b;xx+=h*a*a;xv+=h*a*b;
    }
    if(n<4||w*w<3*w2||xx-x*x/w<400*w)return null;
    // mm/km × 1e−6 × 30 GPa, converted to kPa. Positive for shortening.
    return -30*(xv-x*v/w)/(xx-x*x/w);
  }
  function waterChange(t,points){
    if(!points.length)return null;
    let w=0,load=0;
    for(const [east,north,soil,ground] of points){
      const h=Math.exp(-((east-t.x)**2+(north-t.y)**2)/20000);
      w+=h;load+=h*(soil+ground);
    }
    // Vertical pressure from mm water equivalent resolved on a thrust.
    return -0.00980665*(sd*cd+0.4*cd*cd)*load/w;
  }
  function slipDeficit(t,days){
    return .3*t.coupling*t.v*days/365.25;
  }
  const mult=kPa=>Math.exp(Math.tanh(kPa/10));
  function adjust(grid,weights){
    const floor=.02/grid.length,raw=grid.map((q,i)=>Math.max(0,q-floor)*weights[i]);
    const total=raw.reduce((s,v)=>s+v,0);
    return raw.map(x=>.98*x/total+floor);
  }
  function score(grid,cells,frame,main,targets){
    let best=0;
    for(let i=1;i<grid.length;i++)if(grid[i]>grid[best])best=i;
    const pos=cells[best];
    const scores=targets.map(t=>t.hit?{km:Math.hypot(pos[0]-t.hit.pos[0],pos[1]-t.hit.pos[1]),
      nll:-Math.log(grid[t.index])}:null);
    return {grid,pos,lon:main.lon+pos[0]/frame.east,lat:main.lat+pos[1]/111.2,scores};
  }
  // Nearby receivers at the same monument cannot establish a gradient.
  function uniqueSites(sites){
    return sites.filter((p,i)=>!sites.slice(0,i).some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<1));
  }
  function evaluate(cells,item,spatial,loading){
    const {seq,runs}=item,main=seq[0],frame=faultFrame(main,spatial);
    const history=loading.studies.find(r=>r.id===main.id);
    if(!history||history.d!==Math.floor(main.date/day))throw Error("Missing or misaligned study");
    const mesh=cells.map(frame.receiver);
    // Separate sensitivity run. Where daily GPS is missing, project a
    // seven-day displacement from the static India-frame GSRM velocities.
    const proxies=uniqueSites(spatial.gps.stations.map(p=>[...frame.project(p),p[2]*7/365.25,p[3]*7/365.25]));
    const background=mesh.map(t=>t.valid?gpsChange(t,proxies):null);
    const active=mesh.filter(t=>t.valid).length;
    const cfs=new Float64Array(cells.length);
    let index=0;
    const windows=runs.map(({cut,models,targets},k)=>{
      if(cut!==7*(k+1))throw Error("Unexpected forecast cutoff");
      while(index<seq.length&&seq[index].t<cut){
        const src=source(seq[index++],frame);
        mesh.forEach((t,i)=>{if(t.valid)cfs[i]+=transfer(t,src)});
      }
      const sites=uniqueSites(history.gps.filter(r=>r[3][k]).map(r=>[...frame.project([r[1],r[2]]),...r[3][k]]));
      const water=history.water.map(r=>[...frame.project(r),...r[2][k]]);
      const fields=range(5).map(()=>Array(cells.length).fill(null));
      const depths=seq.slice(0,index).map(e=>e.z);
      let supported=0;
      mesh.forEach((t,i)=>{
        if(!t.valid)return;
        const gps=gpsChange(t,sites);
        if(gps!==null)supported++;
        fields[0][i]=gps;
        fields[1][i]=slipDeficit(t,cut);
        fields[2][i]=mean(depths.map(z=>Math.exp(-.5*((t.z-z)/10)**2)));
        fields[3][i]=cfs[i];
        fields[4][i]=waterChange(t,water);
      });
      // Geometry is a dimensionless depth affinity. Physical changes are
      // combined in kPa before saturation. No location is removed from scoring.
      const factors=fields.map((row,j)=>row.map(v=>v===null ? 1 : j===2 ? .5+v : mult(v)));
      const joint=mesh.map((t,i)=>factors[2][i]*mult([0,1,3,4].reduce((a,j)=>a+(fields[j][i]??0),0)));
      const scenario=mesh.map((t,i)=>factors[2][i]*mult(
        (fields[0][i]??background[i]??0)+(fields[1][i]??0)+(fields[3][i]??0)+(fields[4][i]??0)));
      const grids=[models[1].grid,models[2].grid,...[...factors,joint,scenario].map(w=>adjust(models[1].grid,w))];
      const results=grids.map(grid=>score(grid,cells,frame,main,targets));
      const complete=supported>=active/2&&water.length===9;
      return {main,cut,targets,results,fields,joint,sites,supported,active,complete,water,prior:index};
    });
    return {mesh,windows,background};
  }
  function summary(windows,j=0){
    const active=windows.filter(w=>w.targets[j].hit);
    return names.map((_,i)=>{
      const deltas=active.map(w=>w.results[i].scores[j].km-w.results[0].scores[j].km);
      const errors=active.map(w=>w.results[i].scores[j].km).sort((a,b)=>a-b);
      const n=errors.length;
      const median=n?(errors[Math.floor(n/2)]+errors[Math.floor((n-1)/2)])/2:null;
      return {n,median,mean:n?mean(errors):null,within:errors.filter(x=>x<=50).length,
        wins:deltas.filter(x=>x<0).length,losses:deltas.filter(x=>x>0).length,
        loss:n?mean(active.map(w=>w.results[i].scores[j].nll)):null};
    });
  }
  function csv(studies){
    const rows=['mainshock,pool,start_utc,min_magnitude,model,gps_sites,gps_supported,mesh_cells,water_points,five_factor_coverage,prior_events,peak_lon,peak_lat,first_id,first_lon,first_lat,miss_km,cell_log_loss,delta_km_vs_omori'];
    for(const study of studies)for(const w of study.windows)w.targets.forEach(({hit,m},j)=>{
      w.results.forEach((r,i)=>{
        const score=r.scores[j];
        rows.push([w.main.id,study.sample,new Date(w.main.date+w.cut*day).toISOString(),m,names[i],w.sites.length,w.supported,w.active,
          w.water.length,w.complete,w.prior,r.lon,r.lat,hit?.id,hit?.lon,hit?.lat,score?.km,score?.nll,
          score?score.km-w.results[0].scores[j].km:''].join(','));
      });
    });
    return rows;
  }
  scope.LoadLab={mount,names,evaluate,summary,csv,source,transfer,waterChange,gpsChange,slipDeficit,faultFrame};
  const state={subset:0,target:0,seq:6,week:1,model:7,layer:0};
  function draw(canvas,mesh,w,j,model,layer){
    const ctx=canvas.getContext('2d'),result=w.results[model],hit=w.targets[j].hit;
    ctx.setTransform(2,0,0,2,420,370);
    ctx.clearRect(-210,-185,420,370);
    const plane=layer===6;
    const plot=([x,y],z=0)=>plane?[-x*.72,y*.35+z*2.4-36]:[x*.66,-y*.66];
    const values=plane?mesh.map(t=>t.valid?t.z:null):layer?w.fields[layer-1]:result.grid;
    const valid=values.filter(Number.isFinite);
    const max=Math.max(...valid.map(Math.abs),1e-15);
    const signed=[1,4,5].includes(layer);
    const shade=v=>{
      if(v===null)return '#283448';
      const a=signed?Math.asinh(15*Math.abs(v)/max)/Math.asinh(15):Math.sqrt(Math.abs(v)/max);
      const hi=signed?(v>0?[255,158,89]:[69,171,255]):[85,232,213];
      return 'rgb('+hi.map((n,i)=>Math.round([15,38,58][i]*(1-a)+n*a)).join(',')+')';
    };
    function ring(pos,r,color,fill=false,z=0){
      ctx.beginPath();ctx.arc(...plot(pos,z),r,0,2*Math.PI);
      ctx.lineWidth=1.8;ctx.strokeStyle=ctx.fillStyle=color;
      if(fill)ctx.fill();else ctx.stroke();
    }
    if(!plane){
      ctx.save();ctx.beginPath();ctx.arc(0,0,165,0,Math.PI*2);ctx.clip();
    }
    mesh.forEach((t,i)=>{
      const v=values[i];
      if(plane&&!t.valid)return;
      ctx.fillStyle=shade(v);
      const [x,y]=plot([t.x,t.y],plane?t.z:0);
      if(!plane)ctx.fillRect(x-3.3,y-3.3,6.6,6.6);
      else {
        // The plane dips toward the viewer. Project a depth curtain below
        // each sampled point and draw the true receiver at its model depth.
        ctx.fillRect(x,y-2.4*t.z,.55,2.4*t.z);
        ctx.fillRect(x-3.45,y-3.45,6.9,6.9);
      }
    });
    if(!plane){
      for(const t of mesh)if(t.valid&&t.s<9){
        const [x,y]=plot([t.x,t.y0]);ctx.fillStyle='#e2bdff';ctx.fillRect(x-3.4,y,6.8,1.7);
      }
      if(layer===1)for(const site of w.sites)ring(site,2.2,'#f4fbff',true);
      if(layer===5)for(const point of w.water)ring(point,2.7,'#f4fbff',true);
      ctx.restore();ring([0,0],165,'#8db7c28c');
    }
    if(hit){
      ctx.beginPath();ctx.moveTo(...plot(result.pos));ctx.lineTo(...plot(hit.pos));
      ctx.strokeStyle='#ffe9c0';ctx.setLineDash([4,3]);ctx.stroke();ctx.setLineDash([]);
    }
    const [x,y]=plot(w.results[0].pos);
    ctx.lineWidth=2;ctx.strokeStyle='#ffd765';ctx.strokeRect(x-8,y-8,16,16);
    ring(result.pos,6,'#061627');ring(result.pos,5,'#fff');
    if(hit){ring(hit.pos,4,'#281721',true);ring(hit.pos,3.2,'#ff8867',true)}
    ctx.fillStyle='#e8f7ff';ctx.font='12px monospace';ctx.fillText(plane?'N ↓':'N ↑',-190,-153);
    ctx.fillText('100 km',-190,152);ctx.fillRect(-190,160,plane?72:66,2);
    ctx.fillText(plane?'Z × 3.3':'R 250 km',120,161);
    return valid.length?[Math.min(...valid),Math.max(...valid)]:[];
  }
  function methods(t,details){
    return details(t('How the five factors work','पाँच कारकको गणना'),
      '<p>'+t('Each map starts with the original Omori location weights. Only completed UTC days before the cutoff and earlier catalogue entries are used. The same 250 km disk, 10 km cells and 2% uniform floor apply. Revised historical data and later fault maps were unavailable in real time.','हरेक नक्सा मूल ओमोरीको भारबाट सुरु हुन्छ। समयसीमाअघिका पूरा UTC दिन र पहिलेका घटना मात्र लिइन्छन्। उही २५० किमि क्षेत्र, १० किमि कोष र २% समान भार छ। संशोधित अभिलेख र पछिल्ला नक्सा त्यो समयमा उपलब्ध थिएनन्।')+'</p>'+
      '<ol><li>'+t('Daily GPS. Compare median east and north positions in consecutive seven-day blocks with at least four days each. Estimate shortening by a local regression across the fault. Require four distinct sites within 300 km, effective count ≥ 3 and a 20 km spread. The first comparison can include the mainshock step.','दैनिक GPS। कम्तीमा चार दिन भएका लगातार दुई साताका पूर्व र उत्तर स्थितिको मध्य मान तुलना गरिन्छ। ३०० किमिभित्र चार फरक स्थान, कम्तीमा तीन प्रभावकारी नमुना र २० किमि फैलावट चाहिन्छ। पहिलो तुलनामा मुख्य धक्काको असर पर्न सक्छ।')+'</li>'+
      '<li>'+t('Locking. Accumulate slip deficit from the mainshock at 20.5 mm/year west of 83.7° E and 17.8 east. Coupling tapers from one to zero at 90–110 km down dip. Use rigidity 30 GPa and width 100 km. This measures a model increment only.','लकिङ। ८३.७° पूर्वको पश्चिममा २०.५ र पूर्वमा १७.८ मिमि प्रति वर्षका दरले मुख्य धक्कापछिको घाटा लिइन्छ। ९०–११० किमिमा लकिङ एकबाट शून्य हुन्छ। कठोरता ३० GPa र चौडाइ १०० किमि मानिएको छ।')+'</li>'+
      '<li>'+t('3D geometry. Smooth the mapped frontal traces and project a thrust dipping 10° north, out to 200 km down dip. Compare receiver depth with all earlier event depths using a 10 km Gaussian scale. The buried interface is idealized. Cells outside the mesh receive neutral weights.','त्रिआयामिक बनावट। अगाडिको भ्रंश रेखालाई उत्तरतिर १०° झुकाएर २०० किमिसम्म विस्तार गरिन्छ। अघिल्ला घटनाको गहिराइ १० किमि गाउसियन मापनमा तुलना गरिन्छ। जालीबाहिर तटस्थ भार दिइन्छ।')+'</li>'+
      '<li>'+t('Coulomb transfer. Sum smoothed static point sources from the mainshock through the latest prior event. Magnitudes approximate moment magnitude, with thrust mechanisms, effective friction 0.4 and Poisson ratio 0.25. The core radius is at least 10 km, scaled using a 3 MPa stress drop. Real rupture histories may differ.','कुलम्ब तनाव। मुख्य धक्कादेखि अघिल्लो घटनासम्मका स्थिर स्रोतको परिवर्तन जोडिन्छ। थ्रस्ट चाल, घर्षण ०.४ र पोइसन अनुपात ०.२५ मानिएको छ। ३ MPa तनाव ह्रास र कम्तीमा १० किमि स्रोत त्रिज्या प्रयोग गरिएको छ।')+'</li>'+
      '<li>'+t('Seasonal water. Use daily ERA5 soil water to 2.55 m at nine points. A 60-day reservoir receives 10% of precipitation after a 90-day warm-up. Compare each week with the pre-event 30-day mean and resolve vertical pressure on the thrust. The recharge assumption is uncalibrated and does not measure the water table.','मौसमी जलभार। नौ स्थानको २.५५ मिटरसम्मको ERA5 माटोको पानी र वर्षाको १०% पुनर्भरण लिइन्छ। ६० दिने जलाशय ९० दिन चलाएर घटनाअघिको ३० दिने औसतसँग तुलना गरिन्छ। यो भूजल तहको मापन होइन।')+'</li></ol>'+
      '<code>Δσlock = G C V t / L · ΔCFS = Δτ + 0.4 Δσₙ<br>W = (0.5 + depth affinity) × exp[tanh((GPS + Δσlock + ΔCFS + water) / 10 kPa)]</code>'+
      '<p>'+t('These are experimental weights. GPS motion can already contain seismic and hydrological signals, so summing terms may count some effects twice. No parameter was fitted to these outcomes.','यी प्रयोगात्मक भार हुन्। GPS मा भूकम्प र जलभारका संकेत पहिल्यै पर्न सक्ने हुँदा केही असर दोहोरिन सक्छन्। नतिजा अनुसार मापदण्ड मिलाइएको छैन।')+'</p>'+
      '<p><a href="https://geodesy.unr.edu/NGLStationPages/DataHoldings.txt">NGL · IGS20 IN</a> · <a href="https://doi.org/10.1029/2011JB009071">Ader et al. (2012)</a> · <a href="https://open-meteo.com/en/docs/historical-weather-api">ERA5 / Open-Meteo</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · <a href="data/loading.json" download>↓ '+t('Weekly inputs','साप्ताहिक तथ्याङ्क')+' JSON</a></p>'+
      '<p class="labSmall">'+t('Contains modified Copernicus Climate Change Service information. The preceding data were aggregated to weekly changes. Geographic inputs and credits appear in the epicentre study below.','परिमार्जित Copernicus Climate Change Service तथ्याङ्कका साप्ताहिक परिवर्तन। भौगोलिक स्रोत तलको अधिकेन्द्र अध्ययनमा छन्।')+'</p>');
  }
  function mount(root,studies,labels,{tr:t,select,details,download}){
    const id=s=>root.querySelector('#'+s);
    const date=d=>new Date(d).toISOString().slice(0,10);
    const fmt=(v,d=1)=>Number.isFinite(v)?v.toFixed(d):'—';
    const cases=studies.filter(s=>s.sample==='pool').flatMap(s=>s.windows);
    const all=studies.flatMap(s=>s.windows);
    const cohorts=[cases,cases.filter(w=>w.main.date>=Date.UTC(2020,0)),all.filter(w=>w.complete),
      ...studies.map(s=>s.windows)];
    const title=[t('Five pooled sequences','संयुक्त पाँच शृङ्खला'),t('Doti + Bajhang 2023','डोटी र बझाङ २०२३'),
      t('Five factors · all sequences','पाँचै कारक · सबै शृङ्खला'),...labels];
    const models=['Omori',t('ETAS-style','ETAS शैली'),t('Daily GPS','दैनिक GPS'),t('Slip deficit','स्लिप घाटा'),
      t('Fault depth','भ्रंश गहिराइ'),t('Coulomb transfer','कुलम्ब तनाव'),t('Water load','पानीको भार'),
      t('Combined · available','संयुक्त · उपलब्ध'),t('Combined · GPS proxy','संयुक्त · GPS अनुमान')];
    const layers=[t('Location weight','स्थानको भार'),t('GPS shortening','GPS सङ्कुचन'),t('Accumulated loading','सञ्चित भार'),
      t('Depth agreement','गहिराइ मेल'),'ΔCFS',t('Water load','पानीको भार'),t('3D fault surface','त्रिआयामिक भ्रंश')];
    const table=(cols,rows)=>'<div class="labScroll" tabindex="0"><table class="trialTable loadTable"><thead><tr>'+
      cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
    const coverage=studies.map(({windows},i)=>{
      const n=windows.filter(w=>w.complete).length;
      const hits=windows.filter(w=>w.complete&&w.targets[0].hit).length;
      return '<tr><td>'+labels[i]+'</td><td>'+windows.filter(w=>w.supported>0).length+
        '/11</td><td>'+windows.filter(w=>w.water.length===9).length+'/11</td><td>'+n+'/11</td><td>'+hits+'</td></tr>';
    });
    root.innerHTML=`
      <div class="labKicker">${t('Time-dependent stress · retrospective','समयअनुसार तनाव · ऐतिहासिक अध्ययन')}</div>
      <div class="labTitle"><h2>${t('Does changing stress improve location estimates?','तनावको परिवर्तनले स्थानको अनुमान सुधार्छ?')}</h2>
        <button id="loadCSV">${t('Weekly tests','साप्ताहिक परीक्षण')} ↓ CSV</button></div>
      <p>${t('Keep the original event probabilities and change only the location map. Each factor is tested on its own with Omori, then combined using the data available at each grid cell.','घटना हुने मूल सम्भावना उही राखेर स्थानको नक्सा मात्र बदलिएको छ। प्रत्येक कारक ओमोरीसँग छुट्टै र हरेक कोषमा उपलब्ध तथ्याङ्कका आधारमा संयुक्त परीक्षण गरिएको छ।')}</p>
      <p class="labSmall">${t('Only Gorkha meets the five-factor coverage rule. Across the five pooled sequences the daily GPS gradient could not be estimated. The available-factor model uses the other four there.','गोरखामा मात्र पाँचै कारकको पर्याप्त तथ्याङ्क छ। संयुक्त पाँच शृङ्खलामा दैनिक GPS को ढलान नपुग्दा बाँकी चार कारक प्रयोग गरिन्छ।')}</p>
      <div class="trialSet">
        ${select('loadPool',t('Score sample','परीक्षण समूह'),title,state.subset)}
        ${select('loadTarget',t('Next recorded magnitude','अर्को परिमाण'),['M4.5+','M6.0+'],state.target)}
      </div>
      <div id="loadStats" aria-live="polite"></div>
      <div id="loadScores"></div>
      <p class="labSmall">${t('Median and mean measure the distance from the peak cell to the first recorded epicentre. Log loss scores the observed cell across the whole map. Lower is better. Quiet weeks have no location error.','मध्य र औसत दूरी नक्साको शिखर र पहिलो वास्तविक अधिकेन्द्रबीचको हो। लग हानिले पूरै नक्सामा वास्तविक कोषको भार जाँच्छ। सानो अङ्क राम्रो हो। घटना नभएको सातामा दूरीको अङ्क छैन।')}</p>
      ${details(t('Which earthquakes have all five inputs?','कुन भूकम्पमा पाँचै कारक छन्?'),
        table([t('Sequence','शृङ्खला'),t('GPS field','GPS क्षेत्र'),t('Water grid','जल ग्रिड'),t('All five','पाँचै'),t('Active with five','पाँचै सहित सक्रिय')],coverage)+
        '<p>'+t('GPS field counts weeks with at least one supported receiver. All five requires daily GPS support at half or more of the modelled fault cells and all nine water points. Active counts weeks with an M4.5+ event and that coverage.','GPS क्षेत्र भनेको कम्तीमा एक कोषमा GPS उपलब्ध साता हो। पाँचैमा कम्तीमा आधा भ्रंश कोषमा दैनिक GPS र सबै नौ जल बिन्दु चाहिन्छ। सक्रियमा यसैसँगै M4.5+ घटना चाहिन्छ।')+'</p>'+
        '<p>'+t('Gorkha is the reference. Jajarkot overlaps Bajhang. Both stay outside the main score. The original five-case pool is unchanged.','गोरखा सन्दर्भ हो। जाजरकोट र बझाङको अवधि खप्टिन्छ। दुवैलाई मूल पाँच शृङ्खलाको अङ्कबाट अलग राखिएको छ।')+'</p>')}
      <h3>${t('Explore a weekly stress map','साप्ताहिक तनाव नक्सा')}</h3>
      <div class="trialSet">
        ${select('loadStudy',t('Earthquake sequence','भूकम्प शृङ्खला'),labels,state.seq)}
        ${select('loadWeek',t('Forecast start · UTC','सुरु · UTC'),[],state.week)}
        ${select('loadModel',t('Test model','परीक्षण मोडेल'),models,state.model)}
        ${select('loadLayer',t('Stress layer','तनाव तह'),layers,state.layer)}
      </div>
      <div class="trialGrid">
        <div class="trialMap">
          <canvas id="loadCanvas" width="840" height="740" role="img" aria-label="${t('Model location, fault mesh and observed event','मोडेल, भ्रंश र वास्तविक घटना')}"></canvas>
          <div class="trialCaption" id="loadLegend"></div>
        </div>
        <div id="loadResult" class="trialCards" aria-live="polite"></div>
      </div>
      <p id="loadSupport" class="labSmall"></p>
      <p>${t('Missing daily GPS has neutral weight in the main comparison. The separate GPS proxy projects long-term velocities over seven days where daily records are insufficient. The water term uses a simulated groundwater reservoir. These experiments cannot measure absolute fault stress or issue warnings.','मुख्य तुलनामा दैनिक GPS नभएको ठाउँमा तटस्थ भार छ। छुट्टै GPS अनुमानमा दीर्घकालीन वेग सात दिनका लागि प्रयोग हुन्छ। भूजलका लागि नमुना जलाशय प्रयोग गरिएको छ। यसबाट निरपेक्ष तनाव मापन वा चेतावनी दिन सकिँदैन।')}</p>
      ${methods(t,details)}
    `;
    function scores(){
      const ws=cohorts[state.subset],r=summary(ws,state.target),n=r[0].n;
      const active=ws.filter(w=>w.targets[state.target].hit);
      const full=active.filter(w=>w.complete).length;
      id('loadStats').innerHTML='<b class="aqua">'+n+' / '+ws.length+' '+t('weeks with events','घटना भएका साता')+'</b> · '+
        (n?full+' / '+n+' '+t('with all five inputs','पाँचै कारक सहित'):t('No location to score','स्थानको अङ्क छैन'))+
        (n&&full<n?'<p class="labSmall">'+t('This sample tests a partial model wherever inputs are missing.','तथ्याङ्क अपूरो हुँदा यस समूहले आंशिक मोडेल जाँच्छ।')+'</p>':'');
      id('loadScores').innerHTML=n?table([t('Model','मोडेल'),t('Median km','मध्य किमि'),t('Mean km','औसत किमि'),'≤ 50 km',
        t('Closer / same / farther vs Omori','ओमोरीभन्दा नजिक / उस्तै / टाढा'),t('Log loss','लग हानि')],
        r.map((v,i)=>'<tr class="'+(state.model===i?'selected':'')+'"><td>'+models[i]+'</td><td>'+fmt(v.median)+'</td><td>'+
          fmt(v.mean)+'</td><td>'+v.within+'/'+n+'</td><td>'+(i?[v.wins,n-v.wins-v.losses,v.losses].join(' / '):'—')+'</td><td>'+fmt(v.loss,3)+'</td></tr>')):'';
    }
    function weeks(){
      id('loadWeek').replaceChildren(...studies[state.seq].windows.map((w,i)=>new Option(date(w.main.date+w.cut*day)+
        (w.targets[state.target].hit?' · ●':' · –'),String(i))));
      id('loadWeek').value=state.week;
    }
    function chart(){
      const {mesh,windows}=studies[state.seq],w=windows[state.week],j=state.target;
      const {hit,m}=w.targets[j],r=w.results[state.model],score=r.scores[j],base=w.results[0].scores[j];
      const pos=e=>fmt(e.lat,3)+'° N · '+fmt(e.lon,3)+'° E';
      const values=draw(id('loadCanvas'),mesh,w,j,state.model,state.layer);
      window.LabAtlas?.compare('loadCanvas',w.main,w.results[state.model].grid,w.targets[j].hit);
      const legend=[t('Brighter cells have more weight.','उज्याला कोषमा बढी भार छ।'),
        t('GPS shortening proxy. White points are sites.','GPS सङ्कुचन अनुमान। सेता बिन्दु स्टेशन हुन्।'),
        t('Slip deficit since the mainshock.','मुख्य धक्कापछिको स्लिप घाटा।'),
        t('Agreement with the depths of previous events.','अघिल्ला घटनाको गहिराइसँग मेल।'),
        t('Cumulative static Coulomb change.','कुल स्थिर कुलम्ब परिवर्तन।'),
        t('Vertical water load resolved on the fault. White dots are reanalysis points.','भ्रंशमा पानीको भार। सेता बिन्दु पुनर्विश्लेषणका स्थान हुन्।'),
        t('Model depth in km. Markers are surface projections. North points down.','मोडेल गहिराइ किमिमा। चिह्न सतहमा छन्। उत्तर तल छ।')];
      const signed=[1,4,5].includes(state.layer);
      const unit=state.layer===6?' km':state.layer===3?'':' kPa';
      const limit=state.layer===0?'':values.length?fmt(values[0],2)+' … '+fmt(values[1],2)+unit:t('No supported cells','पर्याप्त कोष छैन');
      id('loadLegend').innerHTML='<div class="geoKey"><span style="color:#ffda73">□ Omori</span><span style="color:white">○ '+
        t('Model peak','मोडेल शिखर')+'</span><span style="color:#ff946b">● '+t('Observed','अवलोकन')+'</span></div>'+
        legend[state.layer]+' '+limit+(signed?'<br>'+t('Orange is positive, blue negative and grey unavailable.','सुन्तला धनात्मक, निलो ऋणात्मक र खैरो अनुपलब्ध।'):'');
      id('loadResult').innerHTML='<div class="trialCard"><h3>'+models[state.model]+'</h3><p>'+pos(r)+'</p>'+
        (score?'<b class="aqua">'+fmt(score.km)+' km</b><p>'+t('Distance to first event','पहिलो घटनासम्मको दूरी')+' · Omori '+fmt(base.km)+' km</p>':
        '<p>'+t('No distance to score.','दूरीको अङ्क छैन।')+'</p>')+'</div><div class="trialCard"><h3>'+t('Observed','अवलोकन')+' · M'+fmt(m)+'+</h3>'+
        (hit?'<a href="https://earthquake.usgs.gov/earthquakes/eventpage/'+hit.id+'">M'+fmt(hit.m)+' · '+date(hit.date)+' UTC ↗</a><p>'+pos(hit)+'</p>':
        '<p>'+t('No qualifying event.','योग्य घटना छैन।')+'</p>')+'</div>';
      id('loadSupport').textContent=t('GPS sites in range','दायरा भित्रका GPS स्थान')+' '+w.sites.length+' · '+t('Supported fault cells','समर्थित भ्रंश कोष')+
        ' '+w.supported+'/'+w.active+' · '+t('Water points','जल बिन्दु')+' '+w.water.length+'/9 · '+t('Prior events','अघिल्ला घटना')+' '+w.prior+
        ' · '+(w.complete?t('All five inputs','पाँचै कारक'):t('Partial coverage','आंशिक तथ्याङ्क'));
    }
    for(const [k,control] of Object.entries({subset:'loadPool',target:'loadTarget',seq:'loadStudy',week:'loadWeek',model:'loadModel',layer:'loadLayer'})){
      id(control).onchange=e=>{
        state[k]=Number(e.target.value);
        if(k==='target'||k==='seq')weeks();
        if(k==='subset'){
          state.seq=state.subset>=3?state.subset-3:state.subset===2?6:4;
          id('loadStudy').value=state.seq;weeks();
        }
        scores();chart();
      };
    }
    id('loadCSV').onclick=()=>download('nepal-time-dependent-loading.csv',csv(studies));
    weeks();scores();chart();
  }
})(globalThis);
