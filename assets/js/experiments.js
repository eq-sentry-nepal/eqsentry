/* Nepal 1980–2023 | historical model comparisons. Times in elapsed days.
   A/B see only prior catalogue rows. C is a later, retrospective inversion. */
(function (scope) {
  "use strict";
  const day = 86400000, rad = Math.PI / 180, origin = [84.7314, 28.2305];
  const eastAt = lat => 111.2 * Math.cos(lat * rad);
  const xy = (lon, lat, center=origin) => [(lon-center[0])*eastAt(center[1]), (lat-center[1])*111.2];
  const sum = a => a.reduce((x,y) => x+y, 0);
  const mean = a => sum(a)/a.length;
  const dot = (x,y) => x[0]*y[0]+x[1]*y[1]+x[2]*y[2];
  const dist = (a,b) => (a[0]-b[0])**2+(a[1]-b[1])**2;
  const range = n => Array.from({length:n}, (_,i)=>i);
  function catalogue(rows,id="us20002926") {
    const main = rows.find(r=>r[0]===id), t=main[1], center=main.slice(4,6);
    return rows.filter(r=>r[2]>=4.5 && r[1]>=t && r[1]<t+90*day)
      .map(r=>({id:r[0],t:(r[1]-t)/day,date:r[1],m:r[2],pos:xy(r[4],r[5],center),z:r[6],lon:r[4],lat:r[5]}))
      .sort((a,b)=>a.t-b.t);
  }
  const cells = [];
  for(let x=-250;x<=250;x+=10) for(let y=-250;y<=250;y+=10)
    if(x*x+y*y<=250*250) cells.push([x,y]);
  const nearest = (a,p) => a.reduce((k,v,i)=>dist(v,p)<dist(a[k],p)?i:k,0);
  const norm = a => {const s=sum(a); return a.map(x=>x/s)};
  const decay = age => Math.log1p(age/0.05);
  const interval = age => Math.log1p(7/(age+0.05));
  function forecast(past, cut, kernels = new Map()) {
    const observed = past.filter(e=>e.t<cut);
    const n = observed.length-1;
    if(!(n>0 && cut>0 && observed[0].t===0))throw Error("Insufficient history");
    const uniform = cells.map(()=>1/cells.length);
    const smooth = cells.map(()=>0), triggered = smooth.slice();
    let exposure=0, future=0;
    for(const e of observed) {
      if(!kernels.has(e)) kernels.set(e,norm(cells.map(p=>Math.exp(-dist(p,e.pos)/(2*25**2)))));
      const kernel=kernels.get(e);
      const age=cut-e.t, productivity=10**(0.5*(e.m-4.5));
      const w=productivity*interval(age);
      exposure+=productivity*decay(age);
      future+=w;
      for(let i=0;i<cells.length;i++) {
        if(e.t>0)smooth[i]+=kernel[i];
        triggered[i]+=w*kernel[i];
      }
    }
    const mix = a => norm(a).map(p=>0.98*p+0.02/cells.length);
    return [
      {mu:n*7/cut, grid:uniform},
      {mu:n*interval(cut)/decay(cut), grid:mix(smooth)},
      {mu:n*future/exposure, grid:mix(triggered)}
    ];
  }
  function weeks(seq) {
    const cache=new Map();
    return range(11).map(i=>{
      const cut=7*(i+1);
      const models=forecast(seq.filter(e=>e.t<cut),cut,cache);
      const targets=[4.5,6].map(m=>{
        const hit=seq.find(e=>e.t>=cut&&e.t<cut+7&&e.m>=m);
        const index=hit?nearest(cells,hit.pos):-1;
        const scores=models.map(({mu,grid})=>{
          const rate=mu*10**(4.5-m);
          const p=-Math.expm1(-rate);
          return {p,brier:(p-Number(!!hit))**2,loss:hit?-Math.log(p*grid[index]):rate};
        });
        return {m,hit,index,scores};
      });
      return {cut,targets,models};
    });
  }

  // Two separate LOD comparisons. Estimate scalers on the training slice only.
  function slow({rotation:{years},counts},last=2014) {
    const data=range(last-1977+1).map(i=>{
      const year=1977+i;
      return {year,x:mean([1,2,3].map(j=>years[year-j])),y:counts[year]};
    });
    const fit=data.slice(0,23), base=mean(fit.map(r=>r.y)), x=mean(fit.map(r=>r.x));
    const slope=sum(fit.map(r=>(r.y-base)*(r.x-x)))/sum(fit.map(r=>(r.x-x)**2));
    return data.slice(23).map(r=>({...r,base,plus:Math.max(0,base+slope*(r.x-x))}));
  }
  function dayRows(seq,{rotation:{first,daily:lod}}) {
    const i0=Math.floor((seq[0].date-Date.parse(first))/day);
    const counts=range(90).map(()=>0);
    for (const e of seq) if(e.t>0)counts[Math.floor(e.t)]++;
    const rows=range(89).map(i=>({
      d:i+1,y:+(counts[i+1]>0),features:[Math.log(i+1),Math.log1p(counts[i]),lod[i0+i]-lod[i0+i-1]]
    }));
    return rows;
  }
  function daily(seq,drivers,calibration) {
    const rows=dayRows(seq,drivers);
    const train=(calibration||rows).slice(0,13);
    function logistic(k) {
      const center=range(k).map(j=>mean(train.map(r=>r.features[j])));
      const scale=center.map((v,j)=>Math.sqrt(mean(train.map(r=>(r.features[j]-v)**2)))||1);
      const features=r=>[1,...center.map((v,j)=>(r.features[j]-v)/scale[j])];
      const w=range(k+1).map(()=>0);
      const probability=x=>1/(1+Math.exp(-sum(w.map((v,j)=>v*x[j]))));
      const inputs=train.map(features);
      // Minimize summed log loss + 0.5 ||slopes||² by full-batch descent.
      for(let step=0;step<500;step++) {
        const error=inputs.map((x,i)=>probability(x)-train[i].y);
        const grad=w.map((v,j)=>(j?v:0)+sum(error.map((err,i)=>err*inputs[i][j])));
        grad.forEach((g,j)=>w[j]-=0.05*g);
      }
      return r=>probability(features(r));
    }
    const base=logistic(2), plus=logistic(3);
    return rows.slice(13).map(r=>({d:r.d,y:r.y,x:r.features[2],base:base(r),plus:plus(r)}));
  }

  // Full-space Kelvin point moments, ν=0.25 (λ=G). Coordinates N,E,down in m.
  // Differentiate the regularized displacement analytically in the receiver
  // basis. Use the same strike, dip and thrust direction for every receiver.
  function stress({patches,geometry:g},seq,variant=0,depth=15,core=15) {
    const strike=g.strike*rad, dip=g.dip*rad;
    const s=[Math.cos(strike),Math.sin(strike),0];
    const up=[s[1]*Math.cos(dip),-s[0]*Math.cos(dip),-Math.sin(dip)];
    const normal=[-s[1]*Math.sin(dip),s[0]*Math.sin(dip),-Math.cos(dip)];
    const points=patches.map(r=>{
      const rake=r[3+2*variant]*rad, slip=r[4+2*variant]/100;
      const u=s.map((v,i)=>v*Math.cos(rake)+up[i]*Math.sin(rake));
      const pos=xy(r[0],r[1]);
      return {pos,z:r[2],u,slip,moment:30e9*g.length*g.width*1e6*slip};
    });
    const values=points.map(target=>{
      let cfs=0;
      for(const src of points) {
        if(!src.moment)continue;
        const r=[(target.pos[1]-src.pos[1])*1000,(target.pos[0]-src.pos[0])*1000,(depth-src.z)*1000];
        const R2=dot(r,r)+(core*1000)**2;
        const rn=dot(r,normal),ru=dot(r,src.u),rt=dot(r,up),ut=dot(src.u,up);
        const q=2*rn*ru;
        // M = u nᵀ + n uᵀ, v = M r. Unsmoothed displacement ∝ v/R³ + 3r q/R⁵.
        const vn=ru,vt=ut*rn;
        // Smooth the biharmonic potential r -> R. The corresponding source
        // density is 15 core⁴/(8πR⁷). Subtract its moment density from C:ε
        // so the source cells include the imposed slip (stress drop).
        const h=(core*1000)**2/R2;
        const df=(ab,m,a,b,va,vb)=>m*(1+4.5*h)+
          ((-3-22.5*h)*va*b+3*ab*q+6*a*vb)/R2-15*a*q*b/(R2*R2);
        const shear=df(0,ut,rt,rn,vt,vn)+df(0,ut,rn,rt,vn,vt)-22.5*h*h*ut;
        const trace=(12-22.5*h)*q/R2-15*q*dot(r,r)/(R2*R2);
        const tension=trace+2*df(1,0,rn,rn,vn,vn);
        cfs+=(shear+0.4*tension)*src.moment/(12*Math.PI*R2**1.5)/1000;
      }
      return cfs;
    });
    const top=new Set(range(values.length).sort((a,b)=>values[b]-values[a]).slice(0,66));
    // Exact 22 × 15 rectangular mask in projected strike / down-dip coordinates.
    const index=e=>{
      const dn=e.pos[1]-points[0].pos[1], de=e.pos[0]-points[0].pos[0];
      const col=Math.round((dn*s[0]+de*s[1])/g.length);
      const row=Math.round((-dn*s[1]+de*s[0])/(g.width*Math.cos(dip)));
      return col>=0&&col<22&&row>=0&&row<15?row*22+col:-1;
    };
    const later=seq.filter(e=>e.t>=7);
    const inside=later.map(e=>({...e,i:index(e)})).filter(e=>e.i>=0);
    return {points,values,inside,total:later.length,hits:inside.filter(e=>top.has(e.i)).length};
  }
  const loading = coupling => 30e9*coupling*0.0178/100000/1000;
  // A regional test whose later start falls inside another test's 90-day,
  // 250 km window is retained for inspection but excluded from pooled scores.
  function comparisons(archive,drivers,extra) {
    const reference=catalogue(archive.events);
    const training=dayRows(reference,drivers).slice(0,13);
    const studies=extra.sequences.map((item,i)=>{
      const seq=catalogue(item.rows,item.rows[0][0]);
      const overlap=extra.sequences.slice(0,i).some(earlier=>
        earlier.rows.some(row=>row[0]===seq[0].id));
      return {seq,runs:weeks(seq),days:daily(seq,item,training),overlap};
    });
    const rows=studies.filter(s=>!s.overlap);
    const annual=slow({rotation:{years:{...drivers.rotation.years,...extra.years}},
      counts:{...drivers.counts,...extra.counts}},2025).filter(r=>r.year>2014);
    return {studies,pooled:rows.flatMap(r=>r.runs),dailyTest:rows.flatMap(r=>r.days),annual};
  }
  const metric=(runs,i,j,k)=>mean(runs.map(w=>w.targets[j].scores[i][k]));
  const frequency=(runs,j)=>runs.filter(w=>w.targets[j].hit).length;
  const error=(rows,k)=>mean(rows.map(r=>Math.abs(r.y-r[k])**(r.year?1:2)));
  function offset(w,i,j){
    const {grid}=w.models[i],e=w.targets[j].hit;
    if(!e||!i)return null;
    return Math.sqrt(dist(e.pos,cells[grid.indexOf(Math.max(...grid))]));
  }
  scope.GorkhaTrials={comparisons,weeklyCSV,error,metric,offset,frequency,catalogue,cells,forecast,weeks,daily,slow,stress,loading};
  if(typeof document==="undefined")return;
  const el=id=>document.getElementById(id);
  const tr=(en,ne)=>window.EQ.getLang()==="ne"?ne:en;
  const pct=p=>p>0.9995?">99.9%":p<0.0005?"<0.1%":(p*100).toFixed(1)+"%";
  const date=t=>new Date(t).toISOString().slice(5,10);
  const select=(id,label,options,value)=>'<label>'+label+'<select id="'+id+'">'+
    options.map((s,i)=>'<option value="'+i+'"'+(value===i?' selected':'')+'>'+s+'</option>').join('')+'</select></label>';
  const details=(title,body)=>'<details><summary>'+title+'</summary>'+body+'</details>';
  const p=s=>'<p>'+s+'</p>';
  const link=(url,s)=>'<a href="'+url+'">'+s+' ↗</a>';
  const names=()=>[tr('Constant','स्थिर'),tr('Omori + clusters','ओमोरी + समूह'),tr('ETAS-style','ETAS शैली')];
  const state={study:4,week:0,model:1,variant:0,depth:1,core:1,layer:0,coupling:1,yaw:15};
  function renderWeeks(seq,runs){
    const {models,targets,cut}=runs[state.week], model=models[state.model];
    const peak=model.grid.indexOf(Math.max(...model.grid)), pos=cells[peak];
    const cards=targets.map(({m,scores,hit,index},j)=>{
      const prob=scores[state.model].p, count=runs.filter(r=>r.targets[j].hit).length;
      const obs=hit?'M'+hit.m.toFixed(1)+' · '+date(hit.date)+' UTC'+
        (state.model?' · '+Math.round(Math.sqrt(dist(hit.pos,pos)))+tr(' km from peak',' किमि शिखरबाट'):'')+
        '<br>'+tr('Observed cell, given an event','घटना भएमा वास्तविक कोष')+' '+(model.grid[index]*100).toFixed(3)+'%':
        tr('No qualifying event','यस स्तरको घटना भएन');
      return '<div class="trialCard"><h3>'+('AB'[j])+' · '+tr('Next M','अर्को M')+m.toFixed(1)+'+</h3><b class="aqua">'+pct(prob)+'</b>'+
        p(tr('At least one','कम्तीमा एक')+' · '+tr('None','शून्य')+' '+pct(1-prob))+
        p('<span class="orange">'+tr('Observed','अवलोकन')+'</span> · '+obs)+
        p(count+'/11 '+tr('weeks with events','साता घटना भएका'))+'</div>';
    });
    const agg=(i,j,key)=>metric(runs,i,j,key).toFixed(j===1&&key==='brier'?6:3);
    el("weekResults").innerHTML=`<div class="trialGrid"><div class="trialMap">
      <canvas width="800" height="710" id="trialDensity" role="img" aria-label="${tr('Spatial weights for the next event','अर्को घटनाका लागि स्थानगत भार')}"></canvas>
      <div class="trialCaption">${tr('Brighter cells have more weight. White ring marks the peak, orange marks A and a violet diamond marks B.','उज्यालो कोषमा बढी भार छ। सेतो घेरा उच्चतम, सुन्तला A र बैजनी हीरा B।')}<br>
      ${state.model?tr('Peak','शिखर')+' '+(seq[0].lat+pos[1]/111.2).toFixed(2)+'° N · '+(seq[0].lon+pos[0]/eastAt(seq[0].lat)).toFixed(2)+'° E':tr('Equal weights, no unique peak','समान भार, एकल शिखर छैन')}</div>
      </div><div class="trialCards">${cards.join('')}</div></div>`;
    const ctx=el("trialDensity").getContext('2d');
    ctx.scale(2,2);ctx.translate(200,177);
    const point=([x,y])=>[x*0.63,-y*0.63];
    cells.forEach((v,i)=>{
      const w=state.model?Math.sqrt(model.grid[i]/model.grid[peak]):0.25;
      const [x,y]=point(v);
      ctx.fillStyle='rgb('+Math.round(19+w*70)+','+Math.round(49+w*188)+','+Math.round(70+w*143)+')';
      ctx.fillRect(x-3.1,y-3.1,6.2,6.2);
    });
    function ring(v,r,color,fill=false){
      ctx.beginPath();ctx.arc(...point(v),r,0,Math.PI*2);ctx.lineWidth=2;
      ctx.fillStyle=ctx.strokeStyle=color;
      if(fill)ctx.fill();else ctx.stroke();
    }
    for(const e of seq)if(e.t<cut)ring(e.pos,e.t===0?3:1.4,'#071624aa',true);
    if(state.model)ring(pos,7,'#fff');
    if(targets[1].hit) {
      const [x,y]=point(targets[1].hit.pos);
      ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
      ctx.strokeStyle='#d7baff';ctx.lineWidth=3;ctx.strokeRect(-8,-8,16,16);ctx.restore();
    }
    if(targets[0].hit)ring(targets[0].hit.pos,5,'#ff9259',true);
    ctx.fillStyle='#e6f2fa';ctx.font='12px monospace';ctx.fillText('N ↑',-181,-149);
    ctx.fillText('100 km',-181,146);ctx.fillRect(-181,152,63,2);ctx.fillText('R 250 km',119,155);
    el("trialRows").innerHTML=names().map((name,i)=>'<tr class="'+(i===state.model?'selected':'')+'"><td>'+name+'</td>'+
      [0,1].map(j=>'<td>'+agg(i,j,'brier')+'</td><td>'+agg(i,j,'loss')+'</td>').join('')+'</tr>').join('');
  }

  function renderFault(seq,drivers) {
    const depth=[10,15,20,25][state.depth],core=[10,15,20][state.core];
    const coupling=[0.5,0.8,1][state.coupling];
    const {points,values,inside,total,hits}=stress(drivers,seq,state.variant,depth,core);
    const slip=state.layer===1;
    const weights=slip?points.map(p=>p.slip):values;
    const max=Math.max(...weights),min=Math.min(...weights);
    const fill=w=>{
      const a=Math.sqrt(Math.abs(w/(w<0?min:max||1)));
      const end=slip?[101,240,219]:w<0?[83,169,255]:[255,147,79];
      return 'rgb('+end.map((v,i)=>Math.round([29,49,69][i]*(1-a)+a*v)).join(',')+')';
    };
    const fmt=x=>slip?x.toFixed(2)+' m':Math.round(x)+' kPa';
    const vec=points[0].pos;
    function draw(){
      const angle=state.yaw*rad,c=Math.cos(angle),s=Math.sin(angle);
      // Local 3D projection. First grid axis points east-southeast.
      const project=(x,y,z)=>[320+1.91*(c*x-s*y),115-0.85*(s*x+c*y)+z*3.35];
      const projected=i=>{
        const j=i%22,k=Math.floor(i/22),x=(10.5-j)*10,y=(k-7)*9.85;
        const z=slip?points[i].z:depth, w=weights[i];
        const corners=[[-5,-4.925],[5,-4.925],[5,4.925],[-5,4.925]];
        return '<polygon stroke="#0c1b2c" stroke-width=".75" fill="'+fill(w)+'" points="'+
          corners.map(([a,b])=>project(x+a,y+b,z).join(',')).join(' ')+'"><title>'+
          drivers.patches[i][1].toFixed(2)+'°N '+drivers.patches[i][0].toFixed(2)+'°E · '+z.toFixed(1)+' km · '+fmt(w)+'</title></polygon>';
      };
      const dots=inside.map(e=>{
        const x=e.pos[0]-vec[0], y=e.pos[1]-vec[1], a=290*rad;
        const u=105-x*Math.sin(a)-y*Math.cos(a),v=x*Math.cos(a)-y*Math.sin(a)-7*9.85;
        const [X,Y]=project(u,v,e.z), to=project(u,v,slip?points[e.i].z:depth)[1];
        return '<path stroke="#fff7" d="M'+X+' '+Y+'V'+to+'"/><circle cx="'+X+'" cy="'+Y+'" r="'+(e.m>=6?5:2.7)+'" fill="#fff" stroke="#102037"><title>M'+e.m+' · '+e.z+' km</title></circle>';
      });
      const axis=[[-115,-74],[115,-74],[115,74],[-115,74]];
      const frame=[0,30].map(z=>'<polygon fill="none" stroke="#7594ad" stroke-dasharray="4 4" points="'+axis.map(([x,y])=>project(x,y,z).join(',')).join(' ')+'"/>').join('');
      el('faultMesh').innerHTML=frame+points.map((_,i)=>projected(i)).join('')+dots.join('')+
        '<text x="12" y="21">WNW</text><text x="600" y="21">ESE</text><text x="12" y="323">'+
        fmt(min)+' … '+fmt(max)+'</text><text x="474" y="323">220 × 150 km</text>';
    }
    draw();
    el('turnFault').oninput=e=>{state.yaw=Number(e.target.value);draw()};
    el('faultLegend').textContent=(slip?tr('Slip on the dipping fault, brighter teal means more slip.','ढल्केको भ्रंशमा बढी सरेको भाग उज्यालो छ।'):
      tr('ΔCFS at ','ΔCFS गहिराइ ')+depth+tr(' km. Orange indicates increased stress, blue decreased.',' किमि। सुन्तला वृद्धि, निलो कमी।'))+
      tr(' White dots show M4.5+ hypocentres from day 7 to 90. Vertical scale ×1.75.',' सेता बिन्दु दिन ७ देखि ९० का M4.5+ उद्गम हुन्। ठाडो मापन ×1.75।');
    el('faultResult').innerHTML=`<div class="trialCard"><h3>${tr('Highest ΔCFS fifth','उच्चतम ΔCFS भएका २०%')}</h3><b>${hits} / ${inside.length}</b>
      ${p(tr('Epicentres over the 66 highest ranked cells at ','उच्चतम ६६ कोषमाथिका अधिकेन्द्र, गहिराइ ')+depth+' km · '+(total-inside.length)+tr(' outside grid',' ग्रिड बाहिर'))}</div>
      <div class="trialCard"><h3>${tr('Uniform loading scenario','समान भारको परिदृश्य')}</h3><b>${loading(coupling).toFixed(2)} kPa/${tr('yr','वर्ष')}</b>
      ${p(tr('Assumed coupling','मानिएको लकिङ')+' '+Math.round(coupling*100)+'% · 17.8 mm/'+tr('yr convergence','वर्ष अभिसरण'))}</div>`;
  }
  function rotationCard(title,rows,annual,description) {
    const metric=k=>mean(rows.map(r=>Math.abs(r.y-r[k])**(annual?1:2))).toFixed(3);
    const max=annual?Math.max(...rows.map(r=>Math.max(r.y,r.plus,r.base))):1;
    const x=i=>12+i*316/(rows.length-1), y=v=>92-80*v/max;
    const lines=['base','plus'].map((k,i)=>'<polyline stroke="'+(i?'var(--aqua)':'var(--iris)')+
      '" stroke-width="2" fill="none" points="'+rows.map((r,j)=>x(j)+','+y(r[k])).join(' ')+'"/>').join('');
    const marks=rows.map((r,i)=>'<circle fill="var(--orange)" cx="'+x(i)+'" cy="'+y(r.y)+'" r="2.6"/>').join('');
    return `<div class="trialCard"><h3>${title}</h3>
      <b><span style="color:var(--iris)">${metric("base")}</span> → <span class="aqua">${metric("plus")}</span></b>
      ${p((annual?tr('Mean absolute error · 15 years','औसत निरपेक्ष त्रुटि · १५ वर्ष'):'Brier · 14 / 76 '+tr('days with events','दिनमा घटना'))+' · ↓')}
      <svg viewBox="0 0 340 116" role="img" aria-label="${title}">
      ${lines+marks}<text y="15">${max}</text><text y="95">0</text>
      <text x="12" y="112">${annual?'2000':'D14'}</text><text x="330" text-anchor="end" y="112">${annual?'2014':'D89'}</text></svg>
      ${p(description)}</div>`;
  }
  function comparisonPanel(group,all) {
    const t=tr, {pooled,dailyTest,annual}=group;
    const km=pooled.map(w=>offset(w,1,0)).filter(Number.isFinite).sort((a,b)=>a-b);
    const median=mean([km[Math.floor((km.length-1)/2)],km[Math.floor(km.length/2)]]);
    const after=group.studies.filter(s=>!s.overlap&&s.seq[0].date>all.at(-1).seq[0].date).flatMap(s=>s.days);
    const row=(name,cases)=>'<tr><td>'+name+'</td><td>'+frequency(cases,0)+'/11</td>'+
      names().map((_,i)=>'<td>'+metric(cases,i,0,'brier').toFixed(3)+'</td>').join('')+'</tr>';
    const pair=(label,rows)=>'<tr><td>'+label+'</td><td>'+rows.length+'</td><td>'+error(rows,'base').toFixed(3)+
      '</td><td>'+error(rows,'plus').toFixed(3)+'</td></tr>';
    return `<section class="labBlock" id="compare">
      <div class="labKicker">${t('Historical validation','ऐतिहासिक परीक्षण')} / 1980 – 2023</div>
      <div class="labTitle"><h2>${t('How well did the models work across Nepal?','गोरखाका मोडेल अन्यत्र कति प्रभावकारी भए?')}</h2>
        <button id="allCsv">${t('All weeks','सबै साता')} ↓ CSV</button></div>
      ${p(t('We replayed six other earthquakes with the same equations. Five sequences contribute to the scores below. Jajarkot falls inside the 2023 Bajhang study window and is shown separately.','उही समीकरणले अरू छ भूकम्प परीक्षण गरियो। तल पाँचको नतिजा छ। जाजरकोट २०२३ को बझाङ अध्ययनमा पर्ने भएकाले छुट्टै देखाइएको छ।'))}
      <div class="labStats">
        <div>${t('Test weeks','परीक्षण साता')}<b>${pooled.length}</b></div>
        <div>${t('Weeks with M4.5+','M4.5+ भएका साता')}<b>${frequency(pooled,0)}</b></div>
        <div>${t('Weeks with M6+','M6+ भएका साता')}<b>${frequency(pooled,1)}</b></div>
        <div>${t('Omori median miss','ओमोरी मध्य त्रुटि')}<b>${Math.round(median)} km</b></div>
      </div>
      <div class="labScroll"><table class="trialTable"><thead><tr><th>${t('Model','मोडेल')}</th><th>M4.5+ Brier</th>
        <th>M4.5+ ${t('Log loss','लग हानि')}</th><th>M6+ Brier</th></tr></thead><tbody>
        ${names().map((s,i)=>'<tr><td>'+s+'</td><td>'+metric(pooled,i,0,'brier').toFixed(3)+'</td><td>'+
          metric(pooled,i,0,'loss').toFixed(3)+'</td><td>'+metric(pooled,i,1,'brier').toFixed(6)+'</td></tr>').join('')}
        </tbody></table></div>
      ${p(t('Lower scores are better. Omori had the lowest average error for M4.5+, but its peak was 5 to 237 km from the first recorded epicentre in the 12 active weeks. With zero M6+ weeks, we cannot judge detection of large events.','सानो अङ्क राम्रो हो। M4.5+ मा ओमोरीको औसत त्रुटि सबैभन्दा कम भए पनि १२ सक्रिय सातामा यसको शिखर पहिलो अधिकेन्द्रबाट ५ देखि २३७ किमि टाढा थियो। M6+ घटना नभएकाले ठूला घटना पत्ता लगाउने क्षमता जाँच्न सकिँदैन।'))}
      <h3>${t('Which weeks had an M4.5+ event?','कुन सातामा M4.5+ घटना भयो?')}</h3>
      ${p(t('Choose a week to open its forecast and the first event. Orange dots show active weeks. Dashes show quiet weeks. Each row starts seven days after its mainshock.','अनुमान र पहिलो घटना हेर्न साता छान्नुहोस्। सुन्तला थोप्ला सक्रिय र धर्का शान्त साता हुन्। हरेक पङ्क्ति मुख्य धक्काको सात दिनपछि सुरु हुन्छ।'))}
      <div class="seqList">${all.map(({runs,label,overlap},k)=>`<div class="seqLine">
        <span>${label}${overlap?' *':''}</span><div>${runs.map(({cut,targets},w)=>{
          const hit=targets[0].hit;
          const tip=label+' · '+t('Day ','दिन ')+cut+' · '+(hit?'M'+hit.m:t('None','शून्य'));
          return '<button aria-label="'+tip+'" title="'+tip+'" data-study="'+k+'" data-week="'+w+'" class="'+(hit?'activeWeek':'')+'">'+(hit?'●':'–')+'</button>';
        }).join('')}</div></div>`).join('')}</div>
      <p class="labSmall">* ${t('Overlapping follow-up. Gorkha is the original reference. Both are excluded from the pooled results.','अवधि दोहोरिएको। गोरखा मूल अध्ययन हो। यी दुवैलाई संयुक्त नतिजामा राखिएको छैन।')}</p>
      ${details(t('Brier scores by earthquake · M4.5+','भूकम्पअनुसार ब्रायर अङ्क · M4.5+'),
        '<div class="labScroll"><table class="trialTable"><thead><tr><th>'+t('Earthquake','भूकम्प')+'</th><th>'+t('Active','सक्रिय')+'</th>'+
        names().map(n=>'<th>'+n+'</th>').join('')+'</tr></thead><tbody>'+all.map(s=>row(s.label,s.runs)).join('')+'</tbody></table></div>'+
        p(t('The constant model beat Omori in Udayapur. A low error for Jajarkot reflects 11 quiet test weeks.','उदयपुरमा स्थिर मोडेल ओमोरीभन्दा राम्रो रह्यो। जाजरकोटका सबै ११ परीक्षण साता शान्त थिए।')))}
      ${details(t('Earth rotation across sequences','अन्य भूकम्पमा पृथ्वीको घूर्णन'),
        p(t('Adding daily changes in length of day (LOD) raised the error in every new sequence. The longer regional comparison went the other way. These outcomes have different units.','दिनको लम्बाइ (LOD) को दैनिक परिवर्तन थप्दा सबै नयाँ शृङ्खलामा त्रुटि बढ्यो। क्षेत्रीय वार्षिक परीक्षणमा घट्यो। यी त्रुटिका एकाइ फरक छन्।'))+
        '<div class="labScroll"><table class="trialTable"><thead><tr><th>'+t('Test','परीक्षण')+'</th><th>N</th><th>'+t('Baseline','आधार')+'</th><th>+ LOD</th></tr></thead><tbody>'+
        pair(t('Daily Brier · pooled','दैनिक ब्रायर · संयुक्त'),dailyTest)+pair(t('Daily · after 2015 only','दैनिक · २०१५ पछि मात्र'),after)+
        all.slice(0,-1).map(s=>pair(s.label,s.days)).join('')+pair(t('Annual MAE · 2015–25','वार्षिक त्रुटि · २०१५–२५'),annual)+'</tbody></table></div>'+
        p(t('The daily model keeps the Gorkha coefficients and scaling fixed. Days 14–89 are scored. The older sequences are retrospective transfers. The post-2015 subset uses Doti and Bajhang. Daily Brier scores cover M4.5+ activity. Annual mean absolute error uses the original 1977–99 fit and 11 more years of regional counts. Neither test establishes a physical cause.','दैनिक मोडेलमा गोरखाको गुणाङ्क र मापन उही छन्। दिन १४–८९ को परीक्षण छ। पहिलाका शृङ्खला विगतको तुलना मात्र हुन्। २०१५ पछिका डोटी र बझाङ पनि छुट्टै देखाइएका छन्। वार्षिक मोडेलमा १९७७–९९ कै गुणाङ्कले थप ११ वर्षको क्षेत्रीय सङ्ख्या जाँचिएको छ।'))+
        '<button id="rotationCsv">'+t('Rotation tests','घूर्णन परीक्षण')+' ↓ CSV</button>')}
      ${details(t('Study design, data and exclusions','विधि, तथ्याङ्क र सीमा'),
        p(t('These are selected case studies with at least one M4.5+ report during the first week. The original equations require that history. Each replay recentres the same grid on its own mainshock. Weekly rates update only with previous events. No thresholds, smoothing scales, decay constants or model weights were tuned.','पहिलो सातामा कम्तीमा एक M4.5+ घटना भएका उदाहरण छानिएका छन्। मूल समीकरणलाई त्यो इतिहास चाहिन्छ। उही ग्रिड मुख्य धक्कामा केन्द्रित छ। साप्ताहिक दर अघिल्ला घटनाबाट मात्र अद्यावधिक हुन्छ। सीमा, समतलीकरण, क्षय स्थिराङ्क र भार परिवर्तन गरिएका छैनन्।'))+
        p(t('USGS reports within 250 km include cross-border events and unrelated earthquakes. Reporting and magnitude scales vary over time. Pooled scores weight each week equally. The fault experiment requires a separate rupture reconstruction for each earthquake, so C remains specific to Gorkha.','२५० किमिभित्र USGS का सीमापार र असम्बन्धित घटना पनि पर्छन्। अभिलेख र मापन विधि समयसँगै फरक छन्। संयुक्त अङ्कमा हरेक साताको बराबर भार छ। भ्रंश प्रयोगमा छुट्टाछुट्टै विस्थापन मोडेल चाहिने भएकाले C गोरखामा सीमित छ।'))+
        link('data/nepal-replays.json','USGS + IERS · JSON')+' · '+link('https://maia.usno.navy.mil/products/bulletin-a.htm','IERS / USNO'))}
      </section>`;
  }
  function download(name,lines) {
    const anchor=document.createElement('a');
    anchor.href=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/csv'}));
    anchor.download=name;
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(anchor.href),5000);
  }
  function weeklyCSV(items) {
    const csv=['mainshock_id,sample,start_UTC,threshold,model_id,p_event,p_none,first_id,first_m,first_UTC,lat,lon,peak_miss_km,brier,joint_nll,observed_cell_given_event'];
    items.forEach(({seq,runs,sample})=>runs.forEach(r=>r.targets.forEach(({m,scores,hit,index},j)=>scores.forEach((score,i)=>{
      csv.push([seq[0].id,sample,new Date(seq[0].date+day*r.cut).toISOString(),m,['constant','omori','etas_style'][i],
        score.p,1-score.p,hit?.id,hit?.m,hit&&new Date(hit.date).toISOString(),hit?.lat,hit?.lon,
        offset(r,i,j),score.brier,score.loss,r.models[i].grid[index]].join(','));
    }))));
    return csv;
  }
  async function init(){
    const [archive,d,extra]=await Promise.all(['gorkha','drivers','nepal-replays'].map(async id=>{
      const r=await fetch('data/'+id+'.json');
      if(!r.ok)throw Error('Archive unavailable');
      return r.json();
    }));
    const seq=catalogue(archive.events),runs=weeks(seq),a=slow(d),b=daily(seq,d);
    const group=comparisons(archive,d,extra);
    let ready,geo,loads;
    const drivers=fetch('data/loading.json').then(r=>r.ok?r.json():null).catch(()=>null);
    const geography=fetch('data/spatial.json').then(r=>r.ok?r.json():null).catch(()=>null);
    const spatial=geography;
    if(location.hash==='#replay'){state.study=6;state.week=1}
    function render(){
      const t=tr;
      const all=group.studies.map((s,i)=>({
        ...s,label:t(extra.sequences[i].name,extra.sequences[i].ne)+' '+new Date(s.seq[0].date).getUTCFullYear(),
        sample:s.overlap?'overlap':'pool'
      }));
      all.push({seq,runs,days:b,label:t('Gorkha 2015','गोरखा 2015'),sample:'reference'});
      el('experiments').innerHTML=`
      <nav class="trialNav">
        <a href="#loading">${t('Stress through time','समयअनुसार तनाव')}</a>
        <a href="#spatial">${t('Epicentre accuracy','अधिकेन्द्रको शुद्धता')}</a>
        <a href="#compare">${t('Nepal comparison','नेपाल तुलना')}</a>
        <a href="#replay">A + B · ${t('Weekly replay','साप्ताहिक परीक्षण')}</a>
        <a href="#transfer">C · ${t('Fault stress','भ्रंश तनाव')}</a>
        <a href="#rotation">${t('Earth rotation','पृथ्वीको घूर्णन')}</a>
        <a href="#originalStudy">${t('Counts & waveforms','सङ्ख्या र तरङ्ग')} ↓</a>
      </nav>
      <section class="labBlock" id="loading" aria-label="${t('Stress through time','समयअनुसार तनाव')}">
        ${t('Replaying weekly loading…','साप्ताहिक भार गणना हुँदैछ…')}
      </section>
      <section class="labBlock" id="spatial" aria-label="${t('Epicentre accuracy','अधिकेन्द्रको शुद्धता')}">
        ${t('Calculating spatial comparisons…','स्थानगत तुलना गणना हुँदैछ…')}
      </section>
      ${comparisonPanel(group,all)}
      <section class="labBlock" id="replay">
        <div class="labKicker">A + B / ${t('Historical replay','ऐतिहासिक परीक्षण')}</div>
        <div class="labTitle"><h2>${t('Where was the next earthquake?','अर्को भूकम्प कहाँ गयो?')}</h2>
        <button id="trialCsv">↓ CSV</button></div>
        ${p(t('Each model uses only earlier events. Compare the chance of at least one event in seven days with the first one recorded at each threshold. These are historical experiments only.','हरेक मोडेलले अघिल्ला घटना मात्र लिन्छ। सात दिनमा कम्तीमा एक घटना हुने सम्भावना र प्रत्येक स्तरमा देखिएको पहिलो घटना तुलना गर्नुहोस्। यो ऐतिहासिक प्रयोग मात्र हो।'))}
        <div class="trialSet">
        ${select('studyPick',t('Earthquake','भूकम्प'),all.map(s=>s.label),state.study)}
        ${select('week',t('Window · MM-DD UTC','अवधि · महिना-दिन UTC'),[],state.week)}
        ${select('model',t('Model','मोडेल'),names(),state.model)}</div>
        <p class="labSmall" id="caseSource" aria-live="polite"></p>
        <div id="weekResults" aria-live="polite"></div>
        ${p(t('Black dots show prior events. The map shows the location distribution if an event occurs. Both thresholds share it because magnitude is assumed independent of location.','काला बिन्दु अघिल्ला घटना हुन्। घटना भएमा स्थानको वितरण देखाइएको छ। परिमाण र स्थान स्वतन्त्र मानिएकाले दुवै स्तरमा नक्सा समान छ।'))}
        <h3>${t('All 11 test weeks','सबै ११ परीक्षण साता')}</h3>
        <div class="labScroll"><table class="trialTable"><thead><tr><th>${t('Model','मोडेल')}</th>
          <th>A · Brier</th><th>A · ${t('Log loss','लग हानि')}</th><th>B · Brier</th><th>B · ${t('Log loss','लग हानि')}</th>
        </tr></thead><tbody id="trialRows"></tbody></table></div>
        ${p(t('Lower is better. Brier scores the chance of any event. Log loss scores the first 10 km cell or no event.','सानो अङ्क राम्रो हो। ब्रायरले घटना हुने सम्भावना र लग हानिले पहिलो १० किमि कोष वा शून्य घटना जाँच्छ।'))}
        <p id="caseLimits"></p>
        ${details(t('Equations and replay rules','समीकरण र नियम'),
          p(t('Start on day 7. Advance by seven days through day 84, excluding the final partial week. Count N earlier M4.5+ aftershocks. Use a local flat grid within 250 km. Positions snap to the nearest centre. Rates use a Poisson approximation and Gutenberg–Richter b = 1.','दिन ७ देखि ८४ सम्म पूरा साता लिइन्छ। N अघिका M4.5+ परकम्प हुन्। २५० किमि भित्रको समतल ग्रिडमा नजिकको केन्द्र लिइन्छ। पोइसन र गुटेनबर्ग–रिक्टर b = 1 मानिन्छ।'))+
          '<code>P(M ≥ m) = 1 − exp(−μ × 10^(4.5 − m))<br>F(t) = ln(1 + t/0.05), D(t) = F(t + 7) − F(t)<br>μ₀ = 7N/t &nbsp; · &nbsp; μ₁ = N D(t)/F(t)<br>μ₂ = N Σ wᵢD(ageᵢ) / Σ wᵢF(ageᵢ), wᵢ = 10^[0.5(Mᵢ − 4.5)]</code>'+
          p(t('Constant uses equal cells. Omori gives equal weight to prior aftershocks. The ETAS approximation includes the mainshock and weights each source by wᵢD. It omits future generations within the week. Both use normalized 25 km Gaussian kernels and a 2% uniform floor. Catalogue revisions and missed small events can bias this replay.','स्थिर मोडेलमा सबै कोष बराबर छन्। ओमोरीमा अघिका परकम्प बराबर र ETAS शैलीमा मुख्य धक्का सहित wᵢD भार छ। साताभित्र थप पुस्ता गणना हुँदैन। दुवैमा २५ किमि गाउसियन र २% समान भार छ। छुटेका घटना र संशोधनले असर पर्न सक्छ।')))}
      </section>
      <section class="labBlock" id="transfer">
        <div class="labKicker">C / Gorkha 2015 · ${t('Retrospective only','घटनापछिको विश्लेषण मात्र')}</div>
        <h2>${t('Gorkha slip and stress on the Main Himalayan Thrust','गोरखा · मुख्य हिमाली थ्रस्टमा विस्थापन र तनाव')}</h2>
        ${p(t('Switch between three satellite reconstructions of the same rupture. The 3D view compares inferred slip and a simplified Coulomb stress change with the later earthquakes. These reconstructions never enter A or B.','एउटै भूकम्पका तीन उपग्रह मोडेल बदल्नुहोस्। त्रिआयामिक दृश्यमा विस्थापन र सरल कुलम्ब तनाव परिवर्तनलाई पछिका घटनासँग तुलना गरिन्छ। A वा B मा यो प्रयोग हुँदैन।'))}
        <div class="trialSet">
          ${select('variant',t('Slip model','विस्थापन मोडेल'),['GSI 5a','GSI 5b','GSI 5c'],state.variant)}
          ${select('layer',t('Layer','तह'),['ΔCFS',t('Slip','विस्थापन')],state.layer)}
          ${select('depth',t('Receiver depth','गणना गहिराइ'),['10 km','15 km','20 km','25 km'],state.depth)}
          ${select('core',t('Smoothing','समतलीकरण'),['10 km','15 km','20 km'],state.core)}
          ${select('coupling',t('Coupling','लकिङ'),['50%','80%','100%'],state.coupling)}
        </div>
        <div class="trialGrid">
          <div class="trialMap"><svg viewBox="0 0 640 338" id="faultMesh" role="img" aria-label="${t('Fault patches and observed hypocentres','भ्रंश खण्ड र भूकम्प उद्गम')}"></svg><div class="trialCaption" id="faultLegend"></div></div>
          <div class="trialCards" id="faultResult" aria-live="polite"></div>
        </div>
        <label class="labSlider">${t('Rotate fault view','दृश्य घुमाउनुहोस्')}<input type="range" id="turnFault" min="-32" max="32" value="${state.yaw}"></label>
        ${p(t('The count compares horizontal locations, regardless of earthquake depth. The two largest May 12 events belong to the same cluster. Vary depth and smoothing to check sensitivity. These estimates cannot identify a fault about to fail.','गन्तीमा घटनाको गहिराइ नलिई सतही स्थान तुलना गरिन्छ। मे १२ का दुई ठूला घटना एउटै समूहमा छन्। गहिराइ र समतलीकरण बदल्नुहोस्। यसले फुट्न लागेको भ्रंश पहिचान गर्न सक्दैन।'))}
        ${details(t('Stress assumptions and sources','तनावका मान्यता र स्रोत'),
        '<code>ΔCFS = Δτ + 0.4 Δσₙ &nbsp; · &nbsp; loading = G C V / L</code>'+
        p(t('330 smooth double couples in an infinite elastic medium. G = 30 GPa, ν = 0.25. Receivers strike 290°, dip 10°, rake 90°. Tension is positive. No free surface, local pore pressure or absolute stress. Smoothing regularizes near-source values. The independent loading scenario assumes uniform coupling C over 100 km and cannot rank cells.','अनन्त प्रत्यास्थ माध्यममा ३३० स्रोत। G = ३० GPa, ν = ०.२५। दिशा २९०°, झुकाव १०°, रेक ९०°। तन्य तनाव धनात्मक। स्वतन्त्र सतह, स्थानीय तरल चाप र निरपेक्ष तनाव समावेश छैन। छुट्टै भारको नमुनामा १०० किमिमा समान लकिङ C मानिन्छ।'))+
        link('https://research-opendata.gsi.go.jp/tech_data/2025-014-C/download-e.html','GSI · Kobayashi et al. (2015), Fig. 5a–c')+' · '+link('https://web.gps.caltech.edu/~avouac/publications/Ader_JGR2012.pdf','Ader et al. (2012)'))}
      </section>
      <section class="labBlock" id="rotation">
        <div class="labKicker">${t('Independent tests','छुट्टाछुट्टै परीक्षण')} / IERS</div>
        <h2>${t('Original rotation tests · Gorkha and regional history','मूल घूर्णन परीक्षण · गोरखा र क्षेत्रीय इतिहास')}</h2>
        ${p(t('We compare excess length of day (LOD) with two different outcomes. Steady rotation is constant at this site and cannot distinguish one day from another. Neither test measures accumulated stress or proves triggering.','दिनको लम्बाइको अन्तर (LOD) दुई फरक नतिजासँग तुलना गरिन्छ। स्थिर घूर्णनले यहाँ दुई दिन छुट्याउँदैन। यी परीक्षणले सञ्चित तनाव मापन वा कारण प्रमाणित गर्दैनन्।'))}
        <div class="labLegend"><span style="color:var(--iris)">● ${t('Baseline','आधार')}</span><span class="aqua">● + LOD</span><span class="orange">● ${t('Observed','अवलोकन')}</span></div>
        <div class="trialPair">
          ${rotationCard(t('Slow changes · Regional counts','दीर्घकालीन परिवर्तन · क्षेत्रीय सङ्ख्या'),a,true,t('Prior three-year mean LOD increased the annual count error versus a constant mean. Catalogue coverage and clustering can change over decades.','अघिल्ला तीन वर्षको औसत LOD थप्दा वार्षिक त्रुटि बढ्यो। दशकौँमा अभिलेख र समूह बदलिन सक्छन्।'))}
          ${rotationCard(t('Daily changes · Gorkha','दैनिक परिवर्तन · गोरखा'),b,false,t('Adding the previous change in LOD slightly lowered the error for a day with M4.5+ activity. Only 13 days were used to fit the model. The difference may be noise.','अघिल्लो LOD परिवर्तन थप्दा M4.5+ हुने दिनको त्रुटि अलि घट्यो। १३ दिन मात्र सिकाइमा प्रयोग भएकाले यो संयोग हुन सक्छ।'))}
        </div>
        ${details(t('Training splits and inputs','सिकाइ अवधि र तथ्याङ्क'),
        p(t('Annual regression uses 1977–1999 to estimate M4.5+ counts in 26–31°N, 79–89°E. Test years are 2000–2014. The daily ridge logistic models use log elapsed days and log(1 + prior 24 h count), with or without LOD yesterday minus two days ago in ms. Train on elapsed days 1–13 and score days 14–89. Revised records can arrive late. Tests are exploratory and the two errors have different units.','वार्षिक रेखीय मोडेलमा १९७७–१९९९ का २६–३१°N, ७९–८९°E का M4.5+ तथ्याङ्क र २०००–२०१४ को परीक्षण छ। दैनिक लजिस्टिक मोडेलमा समय र अघिल्लो २४ घण्टाको सङ्ख्याको लग र अघिल्ला दुई दिनको LOD अन्तर (ms) सहित र बिना परीक्षण छ। दिन १–१३ सिकाइ र १४–८९ परीक्षण हो। अभिलेख ढिलो आउन सक्छ र त्रुटिका एकाइ फरक छन्।'))+
        link('https://maia.usno.navy.mil/products/bulletin-a.htm','IERS / USNO · finals2000A')+' · '+link('data/nepal_earthquakes.geojson','USGS')+' · <a href="data/drivers.json" download>↓ '+t('Research inputs','अनुसन्धान तथ्याङ्क')+' JSON</a>')}
      </section>`;
      function refreshReplay(changeStudy=false){
        const selected=all[state.study];
        const {seq:events,runs:windows}=selected,main=events[0];
        const iso=new Date(main.date).toISOString();
        if(changeStudy){
          el('studyPick').value=state.study;
          el('week').replaceChildren(...windows.map(({cut},i)=>new Option(
            date(main.date+cut*day)+' → '+date(main.date+(cut+7)*day),String(i))));
          el('week').value=state.week;
          el('caseSource').innerHTML=link('https://earthquake.usgs.gov/earthquakes/eventpage/'+main.id,
            selected.label+' · M'+main.m.toFixed(1))+' · '+iso.slice(0,10)+' '+iso.slice(11,19)+' UTC · '+
            main.lat+'° N · '+main.lon+'° E · '+main.z+' km · '+(events.length-1)+
            t(' later M4.5+ reports in 90 days',' थप M4.5+ घटना ९० दिनमा');
          el('caseLimits').textContent=state.study===all.length-1?
            t('Only one Gorkha test week had an M6+ event.','गोरखामा एक मात्र परीक्षण सातामा M6+ थियो।'):
            t('No M6+ event was recorded in these 11 test weeks. A low M6+ score only reflects quiet weeks.','यी ११ परीक्षण सातामा M6+ घटना थिएन। यसको सानो अङ्कले शान्त साता मात्र जनाउँछ।');
        }
        el('compare').querySelectorAll('[data-study]').forEach(node=>{
          node.setAttribute('aria-pressed',String(+node.dataset.study===state.study&&+node.dataset.week===state.week));
        });
        renderWeeks(events,windows);
      }
      el('compare').querySelectorAll('[data-study]').forEach(node=>{
        node.onclick=()=>{
          state.study=+node.dataset.study;
          state.week=+node.dataset.week;
          refreshReplay(true);
          el('studyPick').focus({preventScroll:true});
          el('replay').scrollIntoView();
        };
      });
      el('studyPick').onchange=e=>{
        state.study=+e.target.value;
        refreshReplay(true);
      };
      refreshReplay(true);
      renderFault(seq,d);
      const root=el('spatial');
      ready=spatial.then(data=>{
        if(!root.isConnected)return;
        if(!data)throw Error("Missing geographic inputs");
        const {cells}=scope.GorkhaTrials;
        geo??=all.map(item=>({...scope.SpatialLab.evaluate(cells,item,data),sample:item.sample}));
        scope.SpatialLab.mount(root,geo,all.map(item=>item.label),{tr,select,details,download,cells});
      }).catch(err=>{
        root.textContent=t('Spatial inputs unavailable. Reload to retry.','स्थानगत तथ्याङ्क लोड गर्न फेरि प्रयास गर्नुहोस्।');
        console.error(err);
      });
      const target=el('loading');
      const loadingReady=Promise.all([geography,drivers]).then(([data,inputs])=>{
        if(!target.isConnected)return;
        if(!data||!inputs)throw Error('Missing loading inputs');
        const {cells}=scope.GorkhaTrials;
        loads??=all.map(item=>({...scope.LoadLab.evaluate(cells,item,data,inputs),sample:item.sample}));
        scope.LoadLab.mount(target,loads,all.map(item=>item.label),{tr,select,details,download,cells});
      }).catch(err=>{
        target.textContent=t('Loading study unavailable. Reload to retry.','तनावको अध्ययनका लागि फेरि लोड गर्नुहोस्।');
        console.error(err);
      });
      ready=Promise.all([ready,loadingReady]);
      for(const key of ['model','week','variant','layer','depth','core','coupling']){
        el(key).onchange=e=>{
          state[key]=Number(e.target.value);
          if(key==='model'||key==='week')refreshReplay();
          else renderFault(seq,d);
        };
      }
      el('allCsv').onclick=()=>download('nepal-weekly-models.csv',weeklyCSV(all));
      el('trialCsv').onclick=()=>download(all[state.study].seq[0].id+'-weekly.csv',weeklyCSV([all[state.study]]));
      el('rotationCsv').onclick=()=>{
        const csv=['source,sample,day_or_year,observed,baseline,with_lod,lod_feature_ms'];
        for(const {seq,days,sample} of all)for(const r of days)
          csv.push([seq[0].id,sample,r.d,r.y,r.base,r.plus,r.x].join(','));
        for(const r of group.annual)csv.push(['region','annual',r.year,r.y,r.base,r.plus,r.x].join(','));
        download('nepal-rotation.csv',csv);
      };
    }
    render();
    document.addEventListener('eq:langchange',render);
    await ready;
    if(['#loading','#spatial','#compare','#replay','#transfer','#rotation','#originalStudy'].includes(location.hash))el(location.hash.slice(1)).scrollIntoView();
  }
  init().catch(err=>{
    el('experiments').textContent=tr('Model comparison unavailable. Reload to retry.','मोडेल तुलना उपलब्ध छैन। पुनः लोड गर्नुहोस्।');
    console.error(err);
  });
})(globalThis);
