/* Three independent retrospective perturbations of the same Omori location grid.
   kPa, km, days. Never modify the event occurrence rate or warning feeds. */
(function(scope){
  'use strict';
  const worker=typeof importScripts==='function'&&typeof document==='undefined';
  if(worker)importScripts('tensor.js');
  const T=scope.GorkhaTrials,V=scope.TensorLab,R=scope.RuptureLab;
  const scenarios=[
    ['omori'],['variable3d'],['rate',100],['dynamic',7],['diffusion',1],
    ['rate',50],['rate',200],['dynamic',3.5],['dynamic',14],['diffusion',.5],['diffusion',2],
    ['rotation',90],['rotation',180],['rotation',270]
  ];
  const day=86400;
  // Mean relative Dieterich seismicity rate in [cut, cut+7). Stable for
  // large positive steps and deep stress shadows. Aσ in kPa, ta in days.
  function rate(cfs,cut,as,ta=3650){
    const denom=-Math.expm1(-cut/ta)+Math.exp(-cfs/as-cut/ta);
    return ta/7*Math.log1p(Math.expm1(7/ta)/denom);
  }
  // PGV cm/s -> m/s, 30 GPa shear modulus and 3.5 km/s phase velocity.
  function peak(pgv){return pgv===null?null:30e6*(pgv/100)/3500}
  function memory(cut,tau){return tau/7*Math.exp(-cut/tau)*(-Math.expm1(-7/tau))}
  // Horizontal spacing 10 km, vertical 5 km. Omitted edges impose no flux.
  function neighbours(cells){
    const ids=new Map(cells.map(([x,y],i)=>[x+','+y,i]));
    return cells.map(([x,y])=>[[10,0],[-10,0],[0,10],[0,-10]].map(([a,b])=>ids.get((x+a)+','+(y+b))).filter(i=>i!==undefined));
  }
  function step(p,D,edges){
    const xy=D*day/1e8,z=D*day/25e6;
    if(D<0||4*xy+2*z>1)throw Error('Unstable diffusion step');
    return p.map((layer,k)=>layer.map((v,i)=>{
      let delta=0;
      for(const j of edges[i])delta+=xy*(layer[j]-v);
      if(k>0)delta+=z*(p[k-1][i]-v);
      if(k+1<p.length)delta+=z*(p[k+1][i]-v);
      return v+delta;
    }));
  }
  function diffusion(initial,D,edges){
    let p=initial;
    const weeks=[];
    for(let d=0;d<84;d++){
      const next=step(p,D,edges);
      if(d>=7){
        if(d%7===0)weeks.push(initial.map(a=>a.map(()=>0)));
        // Weekly trapezoidal mean of pressure CHANGE since undrained state.
        const w=weeks.at(-1);
        for(let k=0;k<p.length;k++)for(let i=0;i<p[k].length;i++){
          w[k][i]+=((p[k][i]+next[k][i])*.5-initial[k][i])/7;
        }
      }
      p=next;
    }
    return weeks;
  }
  function weighted(base,mult){
    const floor=.02/base.length;
    const raw=base.map((p,i)=>Math.max(0,p-floor)*mult[i]);
    const total=raw.reduce((a,b)=>a+b,0);
    if(!(total>0&&Number.isFinite(total)))throw Error('Invalid weights');
    return raw.map(x=>floor+.98*x/total);
  }
  const mix=maps=>maps[0].map((_,i)=>(maps[0][i]+maps[1][i]+maps[2][i])/3);
  function score(grid,w){
    const best=grid.indexOf(Math.max(...grid)),[x,y]=T.cells[best];
    return {peak:best,grid,miss:w.hit?Math.hypot(x-w.hit.pos[0],y-w.hit.pos[1]):null,
      loss:w.hit?-Math.log(grid[w.index]):null};
  }
  // Direction control. Permute the same PGV samples at equal radius.
  function rotate(values,degrees){
    const ids=new Map(T.cells.map(([x,y],i)=>[x+','+y,i]));
    return T.cells.map(([x,y])=>{
      for(let j=0;j<degrees;j+=90)[x,y]=[-y,x];
      return values[ids.get(x+','+y)];
    });
  }
  // This branch needs only the catalogue and mainshock shaking field.
  // Share the original transformation with the multi-model replay.
  function shakingGrid(base,values,m){
    return weighted(base,values.map(x=>x===null?1:1+m*x/1000));
  }
  function validate(main,shake){
    if(shake.id!==main.id||shake.center[0]!==main.lon||shake.center[1]!==main.lat||
      shake.pgv.length!==T.cells.length||!shake.pgv.every(x=>x===null||Number.isFinite(x)&&x>=0))throw Error('ShakeMap mismatch');
    if(!shake.pgv.some(Number.isFinite))throw Error('Missing PGV field');
  }
  function dynamic(main,w,shake){
    validate(main,shake);
    const target=w.targets[0],base=w.models[1].grid;
    const m=memory(w.cut,scenarios[3][1]);
    return score(shakingGrid(base,shake.pgv.map(peak),m),target);
  }
  function evaluate(run,shake){
    const {main,layers}=run;
    validate(main,shake);
    const stress=shake.pgv.map(peak);
    const controls=[90,180,270].map(a=>rotate(stress,a));
    const initial=layers.map(l=>l.matrix.map(s=>-.6*(s[0]+s[1]+s[2])/3));
    const edges=neighbours(T.cells);
    const flow=new Map(scenarios.filter(([name])=>name==='diffusion').map(([,D])=>[D,diffusion(initial,D,edges)]));
    const weeks=run.weeks.map((w,k)=>{
      const {cut,hit,index}=w,base=w.scores[0].grid;
      if(cut!==7*(k+1))throw Error('Unexpected cutoff');
      const fields=[];
      const scores=scenarios.map(([name,p],j)=>{
        if(j===0)return w.scores[0];
        if(j===1)return w.scores[4];
        let grid;
        if(name==='rate'){
          const rates=layers.map(l=>l.variable.map(cfs=>rate(cfs,cut,p)));
          grid=mix(rates.map(a=>weighted(base,a)));
          if(j===2)fields.push(mix(rates));
        }else if(name==='dynamic'||name==='rotation'){
          // Short-lived shaking exposure scenario. No inferred wave polarity.
          const m=memory(cut,name==='rotation'?7:p);
          const values=name==='rotation'?controls[p/90-1]:stress;
          grid=shakingGrid(base,values,m);
          if(j===3)fields.push(stress.map(x=>x===null?null:x*m));
        }else{
          const delta=flow.get(p)[k];
          grid=mix(delta.map(layer=>R.adjust(base,layer.map(x=>.4*x))));
          if(j===4)fields.push(mix(delta));
        }
        const result=score(grid,w);
        if(j>=5)delete result.grid;
        return result;
      });
      return {cut,hit,index,fields,scores};
    });
    return {id:main.id,main,weeks,shake,stress};
  }
  function simulate(set,history,sets,shakes){
    const run=V.simulate(set,history,sets);
    return evaluate(run,shakes.find(s=>s.id===run.id));
  }
  function csv(runs){
    const out=['main_id,sample,start_utc,day,model,parameter,primary,peak_lon,peak_lat,first_id,first_m,first_lon,first_lat,miss_km,cell_log_loss,delta_km_vs_omori,pgv_at_event_cm_s'];
    for(const r of runs)for(const w of r.weeks)w.scores.forEach((s,i)=>{
      const m=r.main,[x,y]=T.cells[s.peak],e=w.hit;
      out.push([r.id,r.id==='us20002926'?'reference':r.id==='usp00095cb'?'scenario':'external',
        new Date(m.date+w.cut*86400000).toISOString(),w.cut,scenarios[i][0],scenarios[i][1],i<5,
        m.lon+x/(111.2*Math.cos(m.lat*Math.PI/180)),m.lat+y/111.2,e?.id,e?.m,e?.lon,e?.lat,s.miss,s.loss,
        e?s.miss-w.scores[0].miss:null,e?r.shake.pgv[w.index]:null].join(','));
    });
    return out;
  }
  function cells(run,w){
    const out=['main_id,day,east_km,north_km,pgv_cm_s,peak_stress_kpa,rate_ratio,shaking_memory_kpa,pressure_change_kpa,omori,variable3d,rate,dynamic,diffusion'];
    T.cells.forEach(([x,y],i)=>out.push([run.id,w.cut,x,y,run.shake.pgv[i],run.stress[i],...w.fields.map(f=>f[i]),...w.scores.slice(0,5).map(s=>s.grid[i])].join(',')));
    return out;
  }
  scope.TriggerLab={dynamic,rotate,scenarios,simulate,evaluate,rate,peak,memory,neighbours,step,diffusion,weighted,csv,cells};
  if(worker)scope.onmessage=({data:{sets,history,shakes}})=>{
    for(const s of sets)scope.postMessage(simulate(s,history,sets,shakes));
  };
})(globalThis);

if(typeof document!=='undefined'){
function draw(canvas,r,v,t){
  const cells=globalThis.GorkhaTrials.cells;
  const w=r.weeks[v.week],s=w.scores[v.model],base=w.scores[0];
  const ctx=canvas.getContext('2d');
  ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,550,490);
  const far=Math.max(...[cells[s.peak],cells[base.peak],w.hit?.pos||[0,0]].map(p=>Math.hypot(...p)));
  const extent=v.full?250:Math.min(250,Math.max(100,Math.ceil((far+12)/25)*25)),unit=211/extent;
  const xy=([x,y])=>[275+x*unit,238-y*unit];
  const text=(a,x,y,c='#cbdcee')=>{ctx.font='600 16px monospace';ctx.fillStyle=c;ctx.fillText(a,x,y)};
  const line=(a,b,color)=>{ctx.strokeStyle=color;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke()};
  const dot=([x,y],rad,ink,edge)=>{
    ctx.beginPath();ctx.arc(x,y,rad,0,Math.PI*2);
    if(ink){ctx.fillStyle=ink;ctx.fill()}
    ctx.lineWidth=2;ctx.strokeStyle=edge;ctx.stroke();
  };
  const vals=v.layer===0?s.grid:v.layer===1?s.grid.map((x,i)=>100*(x-base.grid[i])):w.fields[v.model-2];
  const high=Math.max(...vals.map(x=>Math.abs(x||0)))||1;
  const signed=v.layer===1||v.layer===2&&v.model===4;
  const shade=n=>{
    if(n===null)return '#343a4c';
    const end=signed?(n<0?[58,151,255]:[248,123,72]):[67,225,203];
    return 'rgb('+[20,36,56].map((a,i)=>Math.round(a+(end[i]-a)*Math.sqrt(Math.abs(n)/high))).join(',')+')';
  };
  const visible=[];
  cells.forEach((p,i)=>{
    if(Math.hypot(...p)>extent)return;
    const [x,y]=xy(p);visible.push([i,x,y]);
    ctx.fillStyle=shade(vals[i]);ctx.fillRect(x-unit*5,y-unit*5,unit*10+.3,unit*10+.3);
  });
  for(let n=0;n<=extent;n+=50)for(const k of n?[n,-n]:[0]){
    const width=Math.sqrt(extent**2-k**2);
    line(xy([-width,k]),xy([width,k]),'#cadcf126');line(xy([k,-width]),xy([k,width]),'#cadcf126');
  }
  const a=xy(cells[s.peak]),b=xy(cells[base.peak]);
  if(w.hit){
    const p=xy(w.hit.pos);ctx.setLineDash([4,4]);line(a,p,'#ffebad');ctx.setLineDash([]);
    dot(p,7,'#ffdd63','#102030');
  }
  ctx.strokeStyle='#8deeff';ctx.lineWidth=2;ctx.strokeRect(b[0]-10,b[1]-10,20,20);
  ctx.save();ctx.translate(...a);ctx.rotate(Math.PI/4);ctx.fillStyle='#fff';ctx.fillRect(-5,-5,10,10);
  ctx.strokeStyle='#09172a';ctx.strokeRect(-5,-5,10,10);ctx.restore();
  if(Math.hypot(...cells[v.probe])>extent)v.probe=s.peak;
  dot(xy(cells[v.probe]),16,null,'#fff');
  text('↑ N',494,32);text(t('Day ','दिन ')+w.cut+' – '+(w.cut+7),12,32);
  line([13,470],[13+unit*50,470],'#fff');text('50 km',24+unit*50,475);
  text(t('Radius ','त्रिज्या ')+extent+' km',384,475);
  const [x,y]=cells[v.probe],m=r.main,f=vals[v.probe];
  const display=f===null?t('Missing','उपलब्ध छैन'):v.layer===0?(100*f).toPrecision(4)+'%':v.layer===1?f.toPrecision(4)+' pp':f.toPrecision(4)+(v.model===2?' ×':' kPa');
  document.getElementById('trProbe').textContent=(m.lat+y/111.2).toFixed(3)+'°N · '+(m.lon+x/(111.2*Math.cos(m.lat*Math.PI/180))).toFixed(3)+'°E · '+display;
  const select=i=>{if(i!==undefined){v.probe=i;draw(canvas,r,v,t)}};
  canvas.onpointerdown=e=>{
    const p=canvas.getBoundingClientRect(),u=(e.clientX-p.left)*550/p.width,q=(e.clientY-p.top)*490/p.height;
    let best=null,d=Infinity;
    for(const [i,c,h] of visible){const a=Math.hypot(c-u,h-q);if(a<d){best=i;d=a}}
    if(d<20)select(best);
  };
  canvas.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const dx=10*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),dy=10*((e.key==='ArrowUp')-(e.key==='ArrowDown'));
    select(visible.find(([i])=>cells[i][0]===x+dx&&cells[i][1]===y+dy)?.[0]);
  };
}
globalThis.TriggerLab.mount=function mount(root,t){
  const L=globalThis.TriggerLab,R=globalThis.RuptureLab,$=id=>document.getElementById(id);
  const runs=[],v={id:1,model:3,week:0,layer:0,full:false,probe:0};
  const names=()=>['Omori',t('Previous 3D','अघिल्लो ३डी'),t('Rate and state','दर र अवस्था'),t('Dynamic stress','गतिशील तनाव'),t('Pore diffusion','तरल प्रसार')];
  const titles=()=>[t('Kashmir','कश्मीर')+' 2005',t('Dingri','दिङ्ग्री')+' 2025',t('Gorkha','गोरखा')+' 2015',t('Chamoli','चमोली')+' 1999'];
  const tags=()=>[t('External','बाह्य'),t('External','बाह्य'),t('Reference','सन्दर्भ'),t('Scenario','परिदृश्य')];
  const fields=()=>[t('Rate ratio','दर अनुपात'),t('Shaking memory','कम्पनको बाँकी प्रभाव'),t('Pressure change','दबाब परिवर्तन')];
  const fmt=(n,j=1)=>Number.isFinite(n)?n.toFixed(j):'—';
  const date=x=>new Date(x).toISOString().slice(0,10);
  const link=(url,label)=>`<a href="${url}" target="_blank" rel="noopener">${label} ↗</a>`;
  const select=(id,label,items,n)=>`<label>${label}<select id="${id}">${items.map((s,i)=>`<option value="${i}" ${i===n?'selected':''}>${s}</option>`).join('')}</select></label>`;
  const table=(cols,body)=>`<div class="labScroll" tabindex="0"><table><thead><tr>${cols.map(c=>`<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  const download=(name,lines)=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([lines.join('\n')+'\n'],{type:'text/csv'}));
    a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
  const external=()=>runs.slice(0,2).flatMap(r=>r.weeks);
  function compare(){
    const pool=external();
    const cols=[t('Model','मोडेल'),t('Median km','मध्य किमि'),t('Mean km','औसत किमि'),'≤50 km',t('Closer / tied / farther','नजिक / बराबर / टाढा'),t('Log loss','लग हानि')];
    const row=(name,i)=>{
      const a=R.summary(pool,i);
      return `<tr class="${i===v.model?'chosen':''}"><td>${name}</td><td>${fmt(a.median)}</td><td>${fmt(a.mean,2)}</td><td>${a.within}/${a.n}</td><td>${i?[a.closer,a.tie,a.worse].join(' / '):'—'}</td><td>${fmt(a.loss,4)}</td></tr>`;
    };
    const caseRows=runs.map((r,i)=>`<tr class="${i===v.id?'chosen':''}"><td>${titles()[i]}<br><small>${tags()[i]}</small></td><td>${R.summary(r.weeks,0).n}/11</td>${[0,1,2,3,4].map(j=>`<td>${fmt(R.summary(r.weeks,j).median)}</td>`).join('')}</tr>`).join('');
    const variants=L.scenarios.slice(5).map(([s,p],i)=>row(s==='rotation'?t('Rotated ','घुमाइएको ')+p+'°':names()[2+Math.floor(i/2)]+' · '+p+[' kPa',' d',' m²/s'][Math.floor(i/2)],i+5)).join('');
    return `<section class="rSection" id="trResults"><div class="rTop"><h3>${t('External test · Kashmir + Dingri','बाह्य परीक्षण · कश्मीर + दिङ्ग्री')}</h3>
      <button id="trCSV">${t('All scores','सबै अङ्क')} ↓ CSV</button></div>
      <p>${t('Of 22 weeks, 14 had a qualifying event. Dynamic stress moved five estimates closer than Omori and left nine unchanged. All five gains came in the first three test weeks.','२२ मध्ये १४ सातामा योग्य घटना थिए। गतिशील तनावले ओमोरीभन्दा पाँच अनुमान नजिक ल्यायो र नौ उही रहे। सबै सुधार पहिलो तीन परीक्षण सातामा भए।')}</p>
      ${table(cols,names().map(row).join(''))}
      <p class="labSmall">${t('Lower distances and lower log loss are better. The three new models each start from the same Omori map. The previous 3D result is included only for comparison.','कम दूरी र कम लग हानि राम्रो हो। तीनै नयाँ मोडेल एउटै ओमोरी नक्साबाट सुरु हुन्छन्। अघिल्लो ३डी नतिजा तुलनाका लागि मात्र हो।')}</p>
      <h3>${t('Median miss by sequence · km','शृङ्खलाअनुसार मध्य त्रुटि · किमि')}</h3>
      ${table([t('Sequence','शृङ्खला'),t('Active','सक्रिय'),...names()],caseRows)}
      <details><summary>${t('Sensitivity and rotated shaking maps','संवेदनशीलता र घुमाइएका कम्पन नक्सा')}</summary>
      <p>${t('These checks change one setting at a time. Rotating the shaking map about the mainshock preserves distance but changes direction. Two rotations matched the original median at display precision. The original had lower log loss than all three rotations. This small sample cannot isolate a directional effect.','यी परीक्षणमा एक पटकमा एउटा मान फेरिन्छ। नक्सा घुमाउँदा दूरी उही र दिशा फरक हुन्छ। दुई घुमाइको मध्य दूरी उस्तै भयो। मूल नक्साको लग हानि कम थियो। दिशाको असर निश्चित छैन।')}</p>
      ${table(cols,variants)}
      <p>${t('The 14-day memory is an exploratory setting. The primary comparison retains seven days across all four sequences.','१४ दिने प्रभाव वैकल्पिक परीक्षण हो। मुख्य तुलनामा चारै शृङ्खलाका लागि सात दिन राखिएको छ।')}</p></details></section>`;
  }
  function methods(r){
    const g=r.shake,n=g.pgv.filter(x=>x!==null).length;
    return `<section class="rSection"><h3>${t('Evidence and assumptions','प्रमाण र मान्यता')}</h3>
    <p>${titles()[v.id]} · ${link(g.url,'USGS ShakeMap XML')} · ${date(g.updated)}<br>
    ${t('Mapped cells','नक्साका कोष')} ${n}/${g.pgv.length} · ${t('Seismic stations listed in the grid','ग्रिडमा सूचीकृत स्टेसन')} ${g.stations}</p>
    <p class="labSmall">${t('These later ShakeMap grids estimate surface motion. The Kashmir file lists zero seismic stations and Dingri lists one. Uncovered cells in Chamoli use a neutral multiplier. Pressure and friction parameters are assumed.','यी पछि तयार भएका नक्साले सतहको गति अनुमान गर्छन्। कश्मीरमा शून्य र दिङ्ग्रीमा एउटा स्टेसन सूचीकृत छ। चमोलीका खाली कोषमा तटस्थ गुणक छ। दबाब र घर्षणका मान अनुमान हुन्।')}</p>
    <details><summary>${t('Rate and state · stress step','दर र अवस्था · तनाव परिवर्तन')}</summary>
      <code>R(t)/r = 1 / [1 + (exp(−ΔCFS/Aσ) − 1) exp(−t/tₐ)]</code>
      <p>${t('Use the variable receiver stress at 5, 10 and 15 km. Integrate the rate ratio over each week with Aσ = 100 kPa and a relaxation time of 3,650 days. Reweight each baseline map and average the three normalized depth maps.','५, १० र १५ किमिको तनाव प्रयोग हुन्छ। Aσ = १०० kPa र ३६५० दिनको समय मानेर साप्ताहिक दर अनुपात गणना गरी तीन नक्साको औसत लिइन्छ।')} ${link('https://earthquake.usgs.gov/static/lfs/research/rockphysics/Dieterich-1994.pdf','Dieterich (1994)')}</p>
    </details>
    <details><summary>${t('Dynamic stress · transient shaking','गतिशील तनाव · क्षणिक कम्पन')}</summary>
      <code>τₚ ≈ G × PGV / vₛ<br>w = 1 + (τₚ / 1 MPa) × mean(exp(−t / 7 d))</code>
      <p>${t('Bilinear peak ground velocity from USGS, 30 GPa shear modulus and 3.5 km/s wave speed. The wave stress is transient. A hypothetical seven-day memory links the peak to later activity. The model cannot resolve wave polarity, frequency or stress at depth.','USGS को अधिकतम भूगति, ३० GPa कठोरता र ३.५ किमि/से गति प्रयोग हुन्छ। तरङ्ग क्षणिक हो। सात दिनको प्रभाव काल्पनिक हो। तरङ्गको दिशा, आवृत्ति वा गहिराइको तनाव मापन हुँदैन।')} ${link('https://seismo.berkeley.edu/~manga/Hill-Prejean-triggered-eq.pdf','Hill & Prejean')}</p>
    </details>
    <details><summary>${t('Pore pressure · delayed redistribution','तरल दबाब · ढिलो पुनर्वितरण')}</summary>
      <code>p₀ = −0.6 tr(Δσ) / 3 · ∂p/∂t = D ∇²p<br>w = exp[tanh(0.4 × mean(p − p₀) / 10 kPa)]</code>
      <p>${t('Start from mean stress with tension positive. Diffuse pressure in three dimensions at 1 m²/s on a 10 × 10 × 5 km mesh with daily steps and no flow through the edges. Use the weekly mean pressure change since the initial state. The coarse grid limits short-range effects. No well readings or permeability maps enter the test.','औसत तनावबाट सुरु गरी १० × १० × ५ किमि जालीमा दैनिक चरणमा १ m²/s प्रसार दर लिइन्छ। किनाराबाट बहाव हुँदैन। साप्ताहिक दबाब परिवर्तन प्रयोग हुन्छ। इनारको मापन प्रयोग भएको छैन।')} ${link('https://academic.oup.com/gji/article/183/3/1104/635774','GJI · pressure diffusion')}</p>
    </details>
    <details><summary>${t('Scoring, limits and files','अङ्क, सीमा र फाइलहरू')}</summary>
    <p>${t('The same M4.5+ catalogue, 250 km radius and 11 weeks starting on days 7–77 are used for every sequence. Dingri excludes the same Nepal event. We score distance to the first recorded event and −ln(weight of its nearest cell). Empty weeks have no location score. A 2% uniform floor is preserved. We compare locations conditional on an event, without predicting its date.','हरेक शृङ्खलामा M4.5+, २५० किमि क्षेत्र र दिन ७ देखि ७७ सम्म ११ साता प्रयोग हुन्छ। दिङ्ग्रीमा उही नेपाली घटना हटाइएको छ। पहिलो घटनाको दूरी र कोषको लग हानि हेरिन्छ। खाली सातामा स्थानको अङ्क हुँदैन। २% समान भार सुरक्षित छ।')}</p>
    <p>${t('The mainshock inversions and revised catalogue are retrospective. Weekly outcomes are correlated. Gorkha is a reference and Chamoli uses a reconstructed uniform rupture. Neither contributes to the external score. The maps have no warning function.','मुख्य भूकम्पको सतह र सूची पछि तयार भएका हुन्। साता आपसमा सम्बन्धित छन्। गोरखा सन्दर्भ र चमोली पुनर्निर्माण हो। दुवै बाह्य अङ्कमा समावेश छैनन्। यो चेतावनी होइन।')}</p>
    <p><a href="#tensor">${t('Tensor inputs','टेन्सर डेटा')}</a> · <a href="data/triggering.json" download>PGV JSON ↓</a> · ${link('https://github.com/eq-sentry-nepal/eqsentry/blob/main/scripts/trigger-inputs.py',t('Importer','आयात कोड'))} · ${link('https://github.com/eq-sentry-nepal/eqsentry/blob/main/assets/js/triggering.js',t('Model code','मोडेल कोड'))}</p>
    </details></section>`;
  }

  function render(focus){
    const r=runs[v.id],w=r.weeks[v.week],hit=w.hit,s=w.scores[v.model],b=w.scores[0],delta=hit?b.miss-s.miss:0;
    const primary=external(),selected=R.summary(primary,v.model);
    const open=[...root.querySelectorAll('details')].map(d=>d.open);
    const dateAt=q=>date(r.main.date+q.cut*86400000);
    const options=[t('Location weight','स्थान भार'),t('Change vs Omori','ओमोरीसँग फरक'),fields()[v.model-2]];
    const caption=[
      t('Teal shows greater location weight.','हरियोमा बढी स्थान भार छ।'),
      t('Blue loses weight and orange gains weight compared with Omori. The probe shows percentage points.','ओमोरीभन्दा कम भार नीलो र बढी सुन्तला। मान प्रतिशत बिन्दुमा छ।'),
      [t('Brighter teal means a higher mean relative rate across depths.','उज्यालो हरियोमा उच्च सापेक्ष दर।'),
        t('Teal shows modelled shaking memory in kPa. Grey means missing PGV.','हरियोमा अनुमानित बाँकी असर। खरानी रङमा गति उपलब्ध छैन।'),
        t('Orange shows pressure rise and blue shows pressure drop across the three depths.','सुन्तला रङमा औसत दबाब वृद्धि र नीलोमा कमी।')][v.model-2]
    ][v.layer];
    const caseButtons=titles().map((name,i)=>`<button id="trCase${i}" aria-pressed="${v.id===i}"><b>${name}</b><small>M${runs[i].main.m} · ${tags()[i]}</small></button>`).join('');
    const modelButtons=names().slice(2).map((name,i)=>`<button id="trModel${i+2}" aria-pressed="${i+2===v.model}">${name}</button>`).join('');
    const card=hit?`<p>${delta===0?t('Same miss as Omori','ओमोरी जत्तिकै दूरी'):fmt(Math.abs(delta),2)+' km '+(delta>0?t('closer than Omori','ओमोरीभन्दा नजिक'):t('farther than Omori','ओमोरीभन्दा टाढा'))}</p>
      <p>${link('https://earthquake.usgs.gov/earthquakes/eventpage/'+hit.id,'M'+hit.m+' · '+date(hit.date))}<br>${hit.lat}°N · ${hit.lon}°E · ${hit.z} km</p>
      <p>${t('Weight at observed cell','अभिलेखित कोषको भार')}<br>Omori ${fmt(100*b.grid[w.index],4)}% → ${fmt(100*s.grid[w.index],4)}%</p>`:`<p>${t('No qualifying earthquake. No location scored.','योग्य घटना छैन। दूरीको अङ्क छैन।')}</p>`;
    const chart=r.weeks.filter(q=>q.hit);
    const max=Math.max(1,...chart.flatMap(q=>[q.scores[0].miss,q.scores[v.model].miss]));
    const bars=chart.map(q=>{
      const a=q.scores[0].miss,h=q.scores[v.model].miss;
      return `<button id="trBar${q.cut}" aria-pressed="${q===w}" aria-label="${dateAt(q)} Omori ${fmt(a)} km · ${names()[v.model]} ${fmt(h)} km"><span>${dateAt(q).slice(5)}</span><span><i style="background:var(--aqua);width:${100*a/max}%"></i><i style="background:var(--orange);width:${100*h/max}%"></i></span><span>${fmt(h)} km</span></button>`;
    }).join('');
    root.innerHTML=`<div class="rTop"><div><div class="labKicker">${t('Three independent tests · aftershocks','तीन स्वतन्त्र परीक्षण · परकम्प')}</div><h2>${t('Which model comes closest to the next event?','कुन मोडेल अर्को घटनासँग नजिक छ?')}</h2></div>
      <button id="trJump">${t('Compare results','नतिजा तुलना')} ↓</button></div>
      <a href="#dynamic">${t('Dynamic stress vs Omori · all 37 events','गतिशील तनाव र ओमोरी · सबै ३७ घटना')} →</a>
      <div class="trModels">${modelButtons}</div>
      <p class="labSmall">${t('Kashmir + Dingri median miss','कश्मीर + दिङ्ग्री मध्य त्रुटि')} · Omori <b>${fmt(R.summary(primary,0).median)} km</b> → ${names()[v.model]} <b>${fmt(selected.median)} km</b> · ${selected.n} ${t('active weeks','सक्रिय साता')}</p>
      <div class="rCases">${caseButtons}</div>
      <div class="rFrame">
        <div class="rPlot">
          <div class="rTop"><span>${options[v.layer]}</span><button id="trRange">${v.full?t('Fit to events','घटनामा मिलाउनुहोस्'):t('Full area','पूरा क्षेत्र')}</button></div>
          <canvas width="1100" height="980" tabindex="0" id="trMap" role="img" aria-label="${titles()[v.id]} · ${names()[v.model]} · ${options[v.layer]}" aria-describedby="trProbe trHelp"></canvas>
          <div class="rKey"><span>◆ ${t('Model','मोडेल')}</span><span style="color:#8deeff">□ Omori</span><span style="color:#ffdd63">● ${t('Observed','अवलोकन')}</span><span>○ ${t('Probe','जाँच')}</span></div>
          <p class="rCaption" id="trHelp">${caption} ${t('Colours scale to each map. Tap or use arrow keys.','रङ हरेक नक्साअनुसार फेरिन्छ। थिच्नुहोस् वा तीर बटन चलाउनुहोस्।')}</p>
          <output class="rReadout" id="trProbe"></output>
        </div>
        <div class="rControls"><div class="trialCard rOptions">
          ${select('trWeek',t('Week starting · UTC','साताको सुरु · UTC'),r.weeks.map(q=>dateAt(q)+' · '+(q.hit?'M'+q.hit.m:'—')),v.week)}
          <div class="trSteps"><button id="trPrev" ${v.week?'':'disabled'}>← ${t('Earlier','पहिले')}</button><button id="trNext" ${v.week===10?'disabled':''}>${t('Later','पछि')} →</button></div>
          ${select('trField',t('Map layer','नक्सा तह'),options,v.layer)}
          <p>${[
            t('A stress step changes the relative rate of seismicity as the fault relaxes.','तनावपछि भ्रंश शिथिल हुँदा भूकम्पको सापेक्ष दर फेरिन्छ।'),
            t('ShakeMap surface velocity with an assumed seven-day memory. This is a proxy for dynamic triggering.','सतहको गति र अनुमानित सातदिने प्रभावबाट गतिशील उत्तेजना जाँचिन्छ।'),
            t('Pressure spreads through three depth layers. The model tests the delayed change alone.','तरल दबाब तीन तहमा फैलिन्छ। ढिलो परिवर्तन मात्र जाँचिन्छ।')
          ][v.model-2]}</p>
        </div><div class="trialCard" aria-live="polite"><h3>${t('Distance to first M4.5+ event','पहिलो M4.5+ घटनाको दूरी')}</h3>
          <div class="rScore"><div><small>Omori</small><b class="aqua">${fmt(b.miss)}${hit?' km':''}</b></div><div><small>${names()[v.model]}</small><b class="orange">${fmt(s.miss)}${hit?' km':''}</b></div></div>
          ${card}<button id="trGrid">${t('Map data','नक्सा डेटा')} ↓ CSV</button>
        </div></div>
      </div>
      <section class="rSection"><div class="rTop"><h3>${titles()[v.id]} · ${t('Weekly error','साप्ताहिक त्रुटि')}</h3>
      <div class="rKey"><span><i style="background:var(--aqua)"></i>Omori</span><span><i style="background:var(--orange)"></i>${names()[v.model]}</span></div></div>
      <p class="labSmall">${t('Select a week to see its map. Shorter bars indicate a closer estimate.','नक्सा हेर्न साता छान्नुहोस्। सानो पट्टी कम त्रुटि हो।')}</p>
      <div class="rChart">${bars}</div></section>
      ${compare()}${methods(r)}`;
    root.querySelectorAll('details').forEach((d,i)=>d.open=!!open[i]);
    draw($('trMap'),r,v,t);
    window.LabAtlas?.compare('trMap',r.main,s.grid,hit);
    const change=(id,patch)=>{Object.assign(v,patch);v.probe=runs[v.id].weeks[v.week].scores[v.model].peak;render(id)};
    runs.forEach((_,i)=>$('trCase'+i).onclick=()=>change('trCase'+i,{id:i,week:0}));
    for(const i of [2,3,4])$('trModel'+i).onclick=()=>change('trModel'+i,{model:i});
    $('trWeek').onchange=e=>change('trWeek',{week:+e.target.value});
    $('trPrev').onclick=()=>change(v.week===1?'trWeek':'trPrev',{week:v.week-1});
    $('trNext').onclick=()=>change(v.week===9?'trWeek':'trNext',{week:v.week+1});
    $('trField').onchange=e=>{v.layer=+e.target.value;render('trField')};
    $('trRange').onclick=()=>{v.full=!v.full;render('trRange')};
    $('trJump').onclick=()=>{$('trResults').tabIndex=-1;$('trResults').focus({preventScroll:true});$('trResults').scrollIntoView()};
    $('trCSV').onclick=()=>download('triggering-weekly',L.csv(runs));
    $('trGrid').onclick=()=>download(r.id+'-day-'+w.cut,L.cells(r,w));
    chart.forEach(q=>$('trBar'+q.cut).onclick=()=>{change('trMap',{week:q.cut/7-1});$('trMap').scrollIntoView({block:'center'})});
    if(focus)$(focus)?.focus({preventScroll:true});
  }
  let worker;
  function fail(){
    worker?.terminate();
    root.innerHTML=`<p role="alert">${t('Triggering study unavailable.','अध्ययन उपलब्ध छैन।')}</p><button id="trRetry">${t('Retry','पुनः प्रयास')}</button>`;
    $('trRetry').onclick=start;
  }
  async function start(){
    runs.length=0;
    root.innerHTML=`<div class="rBusy" role="status">${t('Computing weekly triggering maps…','साप्ताहिक नक्सा गणना हुँदैछ…')}<progress id="trBusy" max="4" value="0"></progress></div>`;
    try{
      const [sets,history,shakes]=await Promise.all(['ruptures','receivers','triggering'].map(async file=>{
        const response=await fetch('data/'+file+'.json');
        if(!response.ok)throw Error(file);
        return response.json();
      }));
      worker=new Worker('assets/js/triggering.js');worker.onerror=fail;
      worker.onmessage=({data})=>{
        runs.push(data);$('trBusy').value=runs.length;
        if(runs.length===4){worker.terminate();v.probe=runs[v.id].weeks[0].scores[v.model].peak;render()}
      };
      worker.postMessage({sets,history,shakes});
    }catch{fail()}
  }
  document.addEventListener('eq:langchange',()=>{if(runs.length===4)render()});
  start();
};
}
