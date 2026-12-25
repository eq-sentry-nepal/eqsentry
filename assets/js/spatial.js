/* Geographic hypotheses for the existing Nepal replays. Static regional
   inputs. All event kernels are constructed from previous observations. */
(function (scope) {
  "use strict";
  const labels=["omori","etas_style","strain","geometry","joint"];
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const mean=a=>sum(a)/a.length;
  const sq=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2;
  const normal=a=>{const total=sum(a);return a.map(v=>v/total)};
  const median=values=>{
    if(!values.length)return null;
    const a=values.slice().sort((x,y)=>x-y);
    return (a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2;
  };
  // Weighted least squares with a local intercept, solved using centered
  // cross-products. Convert mm/yr/km to nanostrain/yr. Rigid rotation cancels.
  function strain([x,y],sites) {
    let n=0,w=0,w2=0,X=0,Y=0,E=0,N=0,xx=0,yy=0,xy=0,xe=0,ye=0,xn=0,yn=0;
    for(const site of sites){
      const a=site[0]-x,b=site[1]-y,r2=a*a+b*b;
      if(r2>300**2) continue;
      const h=Math.exp(-r2/20000),e=site[2],v=site[3];
      n++;w+=h;w2+=h*h;X+=h*a;Y+=h*b;E+=h*e;N+=h*v;
      xx+=h*a*a;yy+=h*b*b;xy+=h*a*b;
      xe+=h*a*e;ye+=h*b*e;xn+=h*a*v;yn+=h*b*v;
    }
    if(n<6||w*w<4*w2)return null;
    xx-=X*X/w;yy-=Y*Y/w;xy-=X*Y/w;
    xe-=X*E/w;ye-=Y*E/w;xn-=X*N/w;yn-=Y*N/w;
    const det=xx*yy-xy*xy;
    if(det<=0.01*(xx+yy)**2)return null;
    const ex=(yy*xe-xy*ye)/det,ey=(xx*ye-xy*xe)/det;
    const nx=(yy*xn-xy*yn)/det,ny=(xx*yn-xy*xn)/det;
    return 1000*Math.sqrt(ex*ex+ny*ny+0.5*(ey+nx)**2);
  }
  function segment(a,b){
    const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
    return len?{x:a[0],y:a[1],u:dx/len,v:dy/len,len}:null;
  }
  function closest([x,y],lines){
    let d2=Infinity,nearest=null;
    for(const s of lines){
      const a=x-s.x,b=y-s.y,z=Math.min(s.len,Math.max(0,a*s.u+b*s.v));
      const r=(a-z*s.u)**2+(b-z*s.v)**2;
      if(r<d2){nearest=s;d2=r}
    }
    return {axis:d2<=75**2?nearest:null,weight:1+Math.exp(-d2/1250)};
  }
  function layers(cells,main,data){
    const east=111.2*Math.cos(main.lat*Math.PI/180);
    const project=([lon,lat])=>[(lon-main.lon)*east,(lat-main.lat)*111.2];
    const sites=data.gps.stations.map(p=>[...project(p),p[2],p[3]])
      .filter(p=>p[0]**2+p[1]**2<=550**2);
    const traces=data.faults.traces.map(line=>line.map(project))
      .filter(line=>line.some(([x,y])=>x*x+y*y<400**2));
    const lines=traces.flatMap(line=>line.slice(1).map((b,i)=>segment(line[i],b))).filter(Boolean);
    if(!lines.length)throw Error("No mapped segments");
    const rate=cells.map(c=>strain(c,sites)),valid=rate.filter(Number.isFinite);
    const middle=median(valid);
    if(!(middle>0))throw Error("No strain support");
    const weight=rate.map(v=>v===null?1:Math.min(4,Math.max(.25,v/middle)));
    const fault=cells.map(c=>closest(c,lines).weight);
    return {sites,traces,lines,rate,weight,fault,supported:valid.length,east};
  }
  // Apply the same normalization and 2% uniform floor as the original.
  function variants(cells,field,past,cache=new Map()){
    const round=new Float64Array(cells.length),along=round.slice();
    for(const event of past){
      if(!cache.has(event)){
        const {axis}=closest(event.pos,field.lines);
        const circular=normal(cells.map(c=>Math.exp(-sq(c,event.pos)/1250)));
        const ellipse=axis?normal(cells.map(([x,y])=>{
          const dx=x-event.pos[0],dy=y-event.pos[1];
          return Math.exp(-0.5*(((dx*axis.u+dy*axis.v)/50)**2+((dy*axis.u-dx*axis.v)/25)**2));
        })):circular;
        cache.set(event,{circular,ellipse});
      }
      const {circular,ellipse}=cache.get(event);
      for(let i=0;i<cells.length;i++){round[i]+=circular[i];along[i]+=ellipse[i]}
    }
    const grid=(a,b,c)=>normal(a.map((v,i)=>v*b[i]*(c?c[i]:1))).map(v=>.98*v+.02/cells.length);
    return [grid(round,field.weight),grid(along,field.fault),grid(along,field.fault,field.weight)];
  }
  function peak(grid){
    let k=0;
    for(let i=1;i<grid.length;i++)if(grid[i]>grid[k])k=i;
    return k;
  }
  function evaluate(cells,item,data){
    const {seq,runs}=item,main=seq[0],field=layers(cells,main,data),cache=new Map();
    const windows=runs.map(({cut,models,targets})=>{
      const past=seq.filter(e=>e.t>0&&e.t<cut);
      const grids=[models[1].grid,models[2].grid,...variants(cells,field,past,cache)];
      const results=grids.map(grid=>{
        const index=peak(grid),pos=cells[index];
        const scores=targets.map(t=>t.hit?{
          km:Math.sqrt(sq(pos,t.hit.pos)),nll:-Math.log(grid[t.index])
        }:null);
        return {grid,pos,lon:main.lon+pos[0]/field.east,lat:main.lat+pos[1]/111.2,scores};
      });
      return {cut,targets,results,main,past};
    });
    return {field,windows};
  }
  function summary(windows,j=0) {
    const active=windows.filter(w=>w.targets[j].hit);
    return labels.map((_,i)=>{
      const errors=active.map(w=>w.results[i].scores[j].km);
      const delta=active.map((w,k)=>errors[k]-w.results[0].scores[j].km);
      return {n:active.length,median:median(errors),mean:errors.length?mean(errors):null,
        within:errors.filter(km=>km<=50).length,won:delta.filter(v=>v<0).length,
        lost:delta.filter(v=>v>0).length,tied:delta.filter(v=>v===0).length,
        loss:errors.length?mean(active.map(w=>w.results[i].scores[j].nll)):null};
    });
  }
  function exportRows(studies){
    const rows=['mainshock,sample,week_start_utc,min_mag,model,peak_lon,peak_lat,first_id,observed_lon,observed_lat,miss_km,cell_log_loss,delta_km_vs_omori'];
    for(const study of studies)for(const w of study.windows){
      w.targets.forEach(({hit,m},j)=>w.results.forEach((result,i)=>{
        const score=result.scores[j];
        rows.push([w.main.id,study.sample,new Date(w.main.date+86400000*w.cut).toISOString(),m,labels[i],
          result.lon,result.lat,hit?.id,hit?.lon,hit?.lat,score?.km,score?.nll,
          score?score.km-w.results[0].scores[j].km:''].join(','));
      }));
    }
    return rows;
  }

  scope.SpatialLab={mount,strain,segment,closest,layers,variants,evaluate,summary,labels,exportRows};
  if(typeof document==="undefined")return;
  const choice={cohort:0,event:4,window:3,model:4,layer:0,threshold:0};
  function map(canvas,field,w,cells,chosen,layer,hit){
    const ctx=canvas.getContext('2d');
    ctx.setTransform(2,0,0,2,410,370);
    ctx.clearRect(-205,-185,410,370);
    const result=w.results[chosen],values=layer===1?field.rate:layer===2?field.fault:result.grid;
    const max=Math.max(...values),scale=.665;
    const plot=([x,y])=>[x*scale,-y*scale];
    const circle=(pos,r,color,fill=false,width=1.6)=>{
      ctx.beginPath();ctx.arc(...plot(pos),r,0,2*Math.PI);
      ctx.lineWidth=width;ctx.strokeStyle=ctx.fillStyle=color;
      if(fill)ctx.fill();else ctx.stroke();
    };
    ctx.save();
    ctx.beginPath();ctx.arc(0,0,250*scale,0,2*Math.PI);ctx.clip();
    cells.forEach((pos,i)=>{
      const [x,y]=plot(pos);
      const a=layer===2?values[i]-1:layer===1?values[i]/max:Math.sqrt(values[i]/max);
      ctx.fillStyle=values[i]===null?'#4b5263':
        'rgb('+[16+55*a,44+177*a,66+141*a].map(Math.round).join(',')+')';
      ctx.fillRect(x-3.3,y-3.3,6.6,6.6);
    });
    ctx.beginPath();
    for(const line of field.traces){
      ctx.moveTo(...plot(line[0]));
      for(const pos of line.slice(1))ctx.lineTo(...plot(pos));
    }
    ctx.strokeStyle='#cbb7ff';ctx.lineWidth=1.15;ctx.stroke();
    if(layer===1)for(const pos of field.sites)circle(pos,1.65,'#091422',true);
    if(!layer)for(const e of w.past)circle(e.pos,1.8,'#081523',true);
    ctx.restore();
    circle([0,0],250*scale,'#93c6d865',false,1);
    if(hit){
      ctx.beginPath();ctx.moveTo(...plot(result.pos));ctx.lineTo(...plot(hit.pos));
      ctx.strokeStyle='#ffe0bd';ctx.setLineDash([4,3]);ctx.stroke();ctx.setLineDash([]);
    }
    const [bx,by]=plot(w.results[0].pos);
    ctx.lineWidth=2;ctx.strokeStyle='#ffe072';ctx.strokeRect(bx-8,by-8,16,16);
    circle(result.pos,5.5,'#071523',false,4);circle(result.pos,5.5,'white',false,2);
    if(hit){circle(hit.pos,4.1,'#281725',true);circle(hit.pos,3.4,'#ff895b',true)}
    ctx.fillStyle='#dceefa';ctx.font='12px monospace';
    ctx.fillText('N ↑',-189,-157);ctx.fillText('100 km',-189,157);
    ctx.fillRect(-189,163,100*scale,2);ctx.fillText('R 250 km',119,165);
    return max;
  }
  function mount(root,studies,names,{tr:t,select,details,download,cells}){
    const id=k=>root.querySelector('#'+k);
    const models=['Omori',t('ETAS-style','ETAS शैली'),t('Omori + strain','ओमोरी + विकृति'),t('Omori + faults','ओमोरी + भ्रंश'),t('Omori + both','ओमोरी + दुवै')];
    const pooled=studies.filter(s=>s.sample==='pool');
    const pools=[pooled,pooled.filter(s=>s.windows[0].main.date>=Date.UTC(2020,0)),...studies.map(s=>[s])];
    const formats=[t('Five pooled sequences','संयुक्त पाँच शृङ्खला'),t('2022–23 · Doti & Bajhang','२०२२–२३ · डोटी र बझाङ'),...names];
    const stamp=ms=>new Date(ms).toISOString().slice(0,10);
    const table=(heads,rows)=>'<div class="labScroll" tabindex="0"><table class="trialTable geoRows"><thead><tr>'+
      heads.map(k=>'<th>'+k+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
    const observed=t('Observed','अवलोकन'),peakText=t('Model peak','मोडेल शिखर');
    const fmt=(v,k=1)=>v===null?'—':v.toFixed(k);
    root.innerHTML=`
      <div class="labKicker">${t('Spatial experiment','स्थानगत परीक्षण')} / 01</div>
      <div class="labTitle"><h2>${t('Can strain and faults improve the epicentre estimate?','विकृति र भ्रंशले अधिकेन्द्रको अनुमान सुधार्छन्?')}</h2>
        <button id="geoCSV">${t('Spatial results','स्थानगत नतिजा')} ↓ CSV</button></div>
      <p>${t('Across the 12 active weeks, none of the three additions reduced the median distance to the first M4.5+ epicentre. The combined model assigned more probability to the observed cells on a log scale.','१२ सक्रिय सातामा तीनमध्ये कुनै पनि नयाँ मोडेलले पहिलो M4.5+ अधिकेन्द्रसम्मको मध्य दूरी घटाएन। संयुक्त मोडेलको लग स्कोरमा वास्तविक कोषको सम्भावना बढ्यो।')}</p>
      <div class="trialSet">
        ${select('geoCohort',t('Compare sequences','शृङ्खला तुलना'),formats,choice.cohort)}
        ${select('geoThreshold',t('First earthquake','पहिलो भूकम्प'),['M4.5+','M6.0+'],choice.threshold)}
      </div>
      <div id="geoStats" aria-live="polite"></div>
      <div id="geoTable"></div>
      <p class="labSmall">${t('Median and mean measure the distance from the highest-weight 10 km cell centre to the recorded epicentre. Log loss scores the entire location map, conditional on an event. Lower is better for all three. The chance of an event stays unchanged.','मध्य र औसतले सर्वाधिक भार भएको १० किमि कोषको केन्द्रदेखि वास्तविक अधिकेन्द्रसम्मको दूरी नाप्छन्। घटना भएको अवस्थामा लग हानिले पूरै नक्सा जाँच्छ। तीनैमा सानो अङ्क राम्रो हो। घटना हुने सम्भावना यथावत् छ।')}</p>
      <details><summary>${t('Paired results against Omori','ओमोरीसँग जोडीगत तुलना')}</summary><div id="geoPairs"></div></details>
      <h3>${t('Replay one week','एक साताको परीक्षण')}</h3>
      <div class="trialSet">
        ${select('geoEvent',t('Sequence','शृङ्खला'),names,choice.event)}
        ${select('geoWindow',t('Week starting · UTC','साता सुरु · UTC'),[],choice.window)}
        ${select('geoModel',t('Location model','स्थान मोडेल'),models,choice.model)}
        ${select('geoLayer',t('Map shading','नक्साको तह'),[t('Location weight','स्थानको भार'),t('GPS strain rate','GPS विकृति दर'),t('Fault proximity','भ्रंशको निकटता')],choice.layer)}
      </div>
      <div class="trialGrid">
        <div class="trialMap"><canvas id="geoCanvas" width="820" height="740" role="img" aria-label="${t('Fault traces, model peak and actual epicentre','भ्रंश रेखा, मोडेल शिखर र वास्तविक अधिकेन्द्र')}"></canvas>
          <div class="trialCaption" id="geoLegend"></div>
        </div>
        <div class="trialCards" id="geoOutcome" aria-live="polite"></div>
      </div>
      <p class="labSmall">${t('The fault traces and GPS field are static. The three oldest sequences predate both datasets. Use the 2022–23 comparison to isolate the two later, non-overlapping cases. Gorkha is the reference. Jajarkot overlaps Bajhang. None of these replays are live predictions.','भ्रंश रेखा र GPS क्षेत्र स्थिर छन्। तीन पुराना शृङ्खला दुवै स्रोतभन्दा अघिका हुन्। २०२२–२३ छानेर दुई पछिल्ला नदोहोरिएका घटना हेर्नुहोस्। गोरखा सन्दर्भ हो। जाजरकोट बझाङसँग दोहोरिन्छ। यी प्रत्यक्ष भविष्यवाणी होइनन्।')}</p>
      ${details(t('Equations, assumptions and geographic inputs','समीकरण, मान्यता र भौगोलिक तथ्याङ्क'),
        '<p>'+t('Strain uses a local linear fit of horizontal GPS velocities relative to India. The Gaussian length scale is 100 km, truncated at 300 km. At least six locations, four effective samples and adequate angular coverage are required. Grey cells lack support and get neutral weight. Strain rate measures deformation per year. Absolute fault stress is unknown.','भारतको सापेक्ष तेर्सो GPS वेगमा स्थानीय रेखीय मोडेल लगाइन्छ। गाउसियन मापन १०० किमि र सीमा ३०० किमि हो। कम्तीमा छ स्थान, चार प्रभावकारी नमुना र पर्याप्त कोणीय फैलावट चाहिन्छ। खैरो कोषमा अपर्याप्त तथ्याङ्क भएकाले तटस्थ भार हुन्छ। यो वार्षिक विकृति दर हो। निरपेक्ष तनाव अज्ञात छ।')+'</p>'+
        '<code>ε̇ = (∇v + ∇vᵀ) / 2 &nbsp; · &nbsp; S = ‖ε̇‖F<br>wₛ = clamp(S / median(S), 0.25, 4)</code>'+
        '<p>'+t('For each earlier M4.5+ aftershock within 75 km of a mapped trace, the geometry model extends the kernel from 25 to 50 km along its nearest segment. The cross-fault scale stays 25 km. The fault weight uses horizontal distance d in km. The combined model multiplies both weights, normalizes and retains the same 2% uniform floor. Surface traces only approximate buried faults.','नक्साको भ्रंशबाट ७५ किमिभित्रका अघिल्ला M4.5+ परकम्पमा निकटतम रेखाको दिशामा कर्नेल २५ बाट ५० किमि बनाइन्छ। लम्ब दिशामा २५ किमि नै रहन्छ। d तेर्सो दूरी हो। संयुक्त मोडेलले दुवै भार गुणन गरी सामान्यीकरण गर्छ र २% समान भार राख्छ। सतही रेखा भूमिगत भ्रंशको अनुमान मात्र हो।')+'</p>'+
        '<code>w_f = 1 + exp(−d² / (2 × 25²))</code>'+
        '<p><a href="https://geodesy.unr.edu/GSRM/README">GSRM 2.1 · GPS_IN.gmt</a> · Kreemer, Blewitt &amp; Klein (2014), <a href="https://doi.org/10.1002/2014GC005407">doi:10.1002/2014GC005407</a>. '+t('Regional 0.01° bin means and derived strain maps','क्षेत्रीय ०.०१° औसत र विकृति नक्सा')+' · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>.</p>'+
        '<p><a href="https://github.com/HimaTibetMap/HimaTibetMap/tree/f2ae0dda93c0d0785f0e6b6e7f252f05989764c6/geojson">HimaTibetMap</a> © 2013 Richard Styron &amp; Michael Taylor. '+t('Regional traces simplified from the 2019 file.','सन् २०१९ का सरलीकृत क्षेत्रीय रेखा।')+' <a href="https://opendatacommons.org/licenses/by/1-0/">ODC-By 1.0</a> · <a href="data/spatial.json" download>↓ GPS + '+t('faults','भ्रंश')+' JSON</a></p>')}
    `;
    function scores(){
      const j=choice.threshold,windows=pools[choice.cohort].flatMap(s=>s.windows);
      const stats=summary(windows,j),n=stats[0].n;
      const intro=n?t('Only weeks with a qualifying event have a location to score.','घटना भएका साताको मात्र स्थान जाँचिन्छ।'):
        t('No qualifying event. There is no location to score.','योग्य घटना नभएकाले स्थानको अङ्क छैन।');
      id('geoStats').innerHTML='<strong class="aqua">'+n+' / '+windows.length+' '+t('active weeks','सक्रिय साता')+'</strong> · '+intro;
      id('geoTable').innerHTML=n?table([t('Model','मोडेल'),t('Median km','मध्य किमि'),t('Mean km','औसत किमि'),'≤ 50 km',t('Log loss','लग हानि')],
        stats.map((r,i)=>'<tr class="'+(i===choice.model?'selected':'')+'"><td>'+models[i]+'</td><td>'+fmt(r.median)+'</td><td>'+fmt(r.mean)+'</td><td>'+r.within+'/'+n+'</td><td>'+fmt(r.loss,3)+'</td></tr>')):'';
      id('geoPairs').innerHTML=n?table([t('Model','मोडेल'),t('Closer','नजिक'),t('Same','उस्तै'),t('Farther','टाढा')],
        stats.slice(1).map((r,i)=>'<tr><td>'+models[i+1]+'</td><td>'+r.won+'</td><td>'+r.tied+'</td><td>'+r.lost+'</td></tr>')):intro;
    }
    function weeks(){
      const {windows}=studies[choice.event];
      id('geoWindow').replaceChildren(...windows.map((w,i)=>new Option(stamp(w.main.date+w.cut*86400000)+
        (w.targets[choice.threshold].hit?' · ●':' · –'),String(i))));
      id('geoWindow').value=choice.window;
    }
    function chart(){
      const {field,windows}=studies[choice.event],w=windows[choice.window],j=choice.threshold;
      const target=w.targets[j].hit,result=w.results[choice.model],base=w.results[0];
      const high=map(id('geoCanvas'),field,w,cells,choice.model,choice.layer,target);
      window.LabAtlas?.compare('geoCanvas',w.main,result.grid,target);
      const pos=e=>e.lat.toFixed(3)+'° N · '+e.lon.toFixed(3)+'° E';
      const legend=[
        t('Brighter cells carry more weight. Dark points are earlier events.','उज्याला कोषमा बढी भार छ। गाढा बिन्दु अघिल्ला घटना हुन्।'),
        t('GPS sites in black. Peak strain rate','कालो बिन्दु GPS हुन्। उच्चतम विकृति दर')+' '+fmt(high)+' nε/yr · '+field.supported+'/'+cells.length+' '+t('supported cells','पर्याप्त कोष'),
        t('Brighter cells lie closer to mapped fault traces.','उज्याला कोष नक्साका भ्रंश नजिक छन्।')
      ];
      id('geoLegend').innerHTML='<div class="geoKey"><span style="color:#ffe072">□ Omori</span><span style="color:#fff">○ '+peakText+'</span><span style="color:#ff996e">● '+observed+'</span><span style="color:#cbb7ff">━ '+t('Faults','भ्रंश')+'</span></div>'+legend[choice.layer];
      const delta=target?result.scores[j].km-base.scores[j].km:0;
      const change=delta===0?t('Same distance as Omori','ओमोरी बराबर'):fmt(Math.abs(delta))+' km '+(delta<0?t('closer than Omori','ओमोरीभन्दा नजिक'):t('farther than Omori','ओमोरीभन्दा टाढा'));
      const event=target?'<a href="https://earthquake.usgs.gov/earthquakes/eventpage/'+target.id+'">M'+target.m.toFixed(1)+' · '+stamp(target.date)+' UTC ↗</a><p>'+pos(target)+'</p>':
        t('No qualifying event in this week.','यो सातामा योग्य घटना छैन।');
      id('geoOutcome').innerHTML='<div class="trialCard"><h3>'+models[choice.model]+' · '+peakText+'</h3><p>'+pos(result)+'</p>'+
        (target?'<b class="aqua">'+fmt(result.scores[j].km)+' km</b><p>'+change+'</p><p>Omori · '+fmt(base.scores[j].km)+' km</p>':
        '<p>'+t('No distance to score.','दूरीको अङ्क छैन।')+'</p>')+'</div>'+
        '<div class="trialCard"><h3>'+observed+' · M'+w.targets[j].m.toFixed(1)+'+</h3>'+event+'</div>';
    }
    for(const [key,control] of Object.entries({event:'geoEvent',window:'geoWindow',model:'geoModel',layer:'geoLayer',cohort:'geoCohort',threshold:'geoThreshold'})){
      id(control).onchange=e=>{
        choice[key]=Number(e.target.value);
        if(key==='event'||key==='threshold')weeks();
        scores();chart();
      };
    }
    id('geoCSV').onclick=()=>download('nepal-epicentre-validation.csv',exportRows(studies));
    scores();weeks();chart();
  }
})(globalThis);
