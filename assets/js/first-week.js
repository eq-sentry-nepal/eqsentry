/* Hourly next-event check. Forecast inputs and reviewed outcomes stay separate. */
(function(scope){
  'use strict';
  const T=scope.GorkhaTrials,H=3600000;
  const last=(a,cut)=>a.filter(v=>Math.max(v[0],v.at(-1))<cut).at(-1);
  function inputs(s,h){
    const time=s.start+h*H;
    const origin=last(s.changes[s.id],time);
    if(!origin||origin.length===2)return;
    const [update,date,m,lon,lat]=origin;
    const shake=s.grids.filter(v=>Math.max(v.updated,v.indexed)<time&&v.origin===update).at(-1);
    const xy=(x,y)=>[(x-lon)*111.2*Math.cos(lat*Math.PI/180),(y-lat)*111.2];
    const main={id:s.id,lon,lat,date,m,t:0,pos:[0,0],update,indexed:origin[5]};
    const past=[];
    for(const [id,versions] of Object.entries(s.changes)){
      const v=last(versions,time);
      if(!v||id===s.id||v.length===2)continue;
      const [stamp,when,mag,x,y]=v;
      if(when<=date||when>=time||mag<4.5)continue;
      const rad=Math.PI/180;
      const a=Math.sin((y-lat)*rad/2)**2+Math.cos(lat*rad)*Math.cos(y*rad)*Math.sin((x-lon)*rad/2)**2;
      if(12742*Math.asin(Math.sqrt(a))>250)continue;
      past.push({id,date:when,t:(when-date)/(24*H),m:mag,pos:xy(x,y),update:stamp,indexed:v[5]});
    }
    past.sort((a,b)=>a.date-b.date);
    return {main,past,time,shake,xy,cut:(time-date)/(24*H)};
  }
  function estimate(x){
    const {main,past,cut,shake}=x;
    const models=T.forecast([main,...past],cut);
    const result=scope.TriggerLab.dynamic(main,{models,cut,targets:[{}]},{...shake,id:main.id});
    return [models[1].grid,result.grid];
  }
  function score(s,h,x,target){
    const grids=estimate(x);
    const [id,date,m,lon,lat]=target,hit={id,date,m,lon,lat,pos:x.xy(lon,lat)};
    if(x.past.some(e=>e.id===id)||date<x.time||date>=x.time+H)throw Error('Target overlap');
    const dist=([a,b])=>Math.hypot(a-hit.pos[0],b-hit.pos[1]);
    const peaks=grids.map(g=>g.indexOf(Math.max(...g)));
    const [o,d]=peaks.map(i=>dist(T.cells[i]));
    return {...x,id:s.id,name:s.name,ne:s.ne,year:s.year,h,hit,grids,peaks,o,d,gain:o-d};
  }
  function replay(s){
    const rows=[];
    if(!s.start)return {s,rows};
    let empty=0,skipped=0,additional=0;
    for(let h=0;h<168;h++){
      const start=s.start+h*H;
      const targets=s.targets.filter(t=>t[1]>=start&&t[1]<start+H);
      if(!targets.length){empty++;continue}
      const x=inputs(s,h);
      if(!x?.shake||!x.past.length){skipped+=targets.length;continue}
      additional+=targets.length-1;
      rows.push(score(s,h,x,targets[0]));
    }
    return {s,rows,empty,skipped,additional};
  }
  function summary(rows){
    const describe=k=>{
      const a=rows.map(r=>r[k]).sort((a,b)=>a-b),n=a.length;
      return {mean:a.reduce((x,y)=>x+y,0)/n,median:(a[(n-1)>>1]+a[n>>1])/2,near:a.filter(v=>v<=25).length};
    };
    return {o:describe('o'),d:describe('d'),n:rows.length,
      counts:[1,0,-1].map(s=>rows.filter(r=>(Math.abs(r.gain)<1e-7?0:Math.sign(r.gain))===s).length)};
  }
  const utc=t=>new Date(t).toISOString();
  const stamp=t=>utc(t).slice(0,19).replace('T',' ');
  const known=e=>Math.max(e.update,e.indexed);
  const latest=r=>Math.max(r.shake.updated,r.shake.indexed,known(r.main),...r.past.map(known));
  function csv(rows){
    const header='main_id,hour,cutoff_utc,latest_input_utc,prior_count,main_update,main_index,main_lon,main_lat,shakemap_update,shakemap_index,target_id,target_utc,magnitude,target_lon,target_lat,omori_east_km,omori_north_km,dynamic_east_km,dynamic_north_km,omori_miss_km,dynamic_miss_km,km_saved,shakemap_xml,prior_ids_at_update_and_index_ms';
    return [header,...rows.map(r=>[r.id,r.h,utc(r.time),utc(latest(r)),r.past.length,
      utc(r.main.update),utc(r.main.indexed),r.main.lon,r.main.lat,utc(r.shake.updated),utc(r.shake.indexed),
      r.hit.id,utc(r.hit.date),r.hit.m,r.hit.lon,r.hit.lat,...r.peaks.flatMap(i=>T.cells[i]),r.o,r.d,r.gain,
      r.shake.url,r.past.map(p=>[p.id,p.update,p.indexed].join('@')).join('|')].join(','))].join('\r\n')+'\r\n';
  }
  let archive,group='',selected=0,model=1,request;
  async function mount(root,t){
    const token=request={};
    try{
      if(!archive){
        const res=await fetch('data/first-week.json');
        if(!res.ok)throw Error('Archive unavailable');
        const source=await res.json();
        if(request!==token)return;
        archive=source.map(replay);
      }
      render(root,t);
    }catch(error){
      if(request!==token)return;
      console.error(error);
      archive=null;
      root.innerHTML='<button>'+t('Reload the first week','पहिलो साता फेरि खोल्नुहोस्')+'</button>';
      root.firstChild.onclick=()=>mount(root,t);
    }
  }
  function render(root,t){
    const $=id=>root.querySelector('#'+id);
    const all=archive.flatMap(v=>v.rows);
    const eligible=archive.filter(v=>v.rows.length);
    const label=s=>t(s.name,s.ne)+' · '+s.year;
    const O=t('Omori','ओमोरी'),D=t('Dynamic stress','गतिशील तनाव');
    const km=v=>v.toFixed(2)+t(' km',' किमि');
    const product=id=>'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&eventid='+id+'&includesuperseded=true';
    const link=(url,txt)=>'<a target="_blank" rel="noopener" href="'+url+'">'+txt+' ↗</a>';
    const coverage=archive.slice().sort((a,b)=>a.s.year-b.s.year).map(({s,rows,skipped,additional})=>{
      const note=!s.start?(s.id==='us20002926'?
        t('2015 products were indexed years later. First-week access cannot be verified.','सन् २०१५ का सामग्री वर्षौँपछि सूचीकृत भए। त्यसबेला उपलब्धता पुष्टि हुन सकेन।'):
        t('No first-week ShakeMap. Earliest update ','पहिलो साताको नक्सा छैन। पहिलो अद्यावधिक ')+utc(s.earliest).slice(0,10)):
        !rows.length?t('No earlier eligible aftershock before the only target.','एक मात्र लक्ष्यअघि योग्य परकम्प थिएन।'):
        t(skipped+' without prior reports at cutoff · '+additional+' later in the same hour',skipped+' मा अघिल्लो विवरण थिएन · '+additional+' सोही घण्टामा पछि');
      return `<div>${link(product(s.id),label(s))}<b>${s.start?rows.length+' / '+s.targets.length:'—'}</b><span>${note}</span></div>`;
    }).join('');
    root.innerHTML=`
      <div class="dsHead"><div><div class="labKicker">${t('First 168 hours · historical replay','पहिलो १६८ घण्टा · ऐतिहासिक परीक्षण')}</div>
      <h2>${D} vs ${O}</h2></div><button id="fwCSV">${t('All results','सबै नतिजा')} ↓ CSV</button></div>
      <p>${t('Which model came closer in the first week? We checked every hour using only reports and shaking maps that had already been updated and indexed by USGS.','पहिलो सातामा कुन मोडेल नजिक पुग्यो? हरेक घण्टा त्यसअगाडि USGS ले अद्यावधिक र सूचीकृत गरेका विवरण र कम्पन नक्सा मात्र प्रयोग गरियो।')}</p>
      <div class="fwNote">${t('Only 2 of 10 sequences qualified. Dingri supplied 9 of the 10 results, so one sequence drives this comparison.','१० मध्ये २ शृङ्खला मात्र योग्य भए। १० मध्ये ९ नतिजा दिङ्ग्रीका हुन्। त्यसैले एउटै शृङ्खलाको प्रभाव धेरै छ।')} <a href="#fwCoverage" id="fwWhy">${t('Why only two?','दुई मात्र किन?')} ↓</a></div>
      <div id="fwFilters">${[null,...eligible].map(v=>`<button data-group="${v?v.s.id:''}">${v?label(v.s):t('All sequences','सबै शृङ्खला')} <b>${v?v.rows.length:all.length}</b></button>`).join('')}</div>
      <section class="dsPanel" aria-live="polite" id="fwSummary"></section>
      <section class="dsPanel">
        <h3>${t('Distance from the recorded epicentre','वास्तविक अधिकेन्द्रबाट दूरी')}</h3>
        <p>${t('Shorter is closer. Select a row to see the map and the reports available at that hour.','छोटो धर्का नजिक हो। त्यो घण्टाको नक्सा र उपलब्ध विवरण हेर्न पङ्क्ति छान्नुहोस्।')}</p>
        <div class="dsLegend"><span>● ${O}</span><span>◆ ${D}</span></div>
        <div id="fwRows"></div>
        <div id="fwDetail" tabindex="-1"><h3 id="fwTitle"></h3>
          <div id="fwModels"><button></button><button></button></div>
          <div id="fwMap"></div>
          <p id="fwCaption"></p>${scope.LabAtlas.credits()}
          <div id="fwAudit"></div>
        </div>
      </section>
      <section class="dsPanel" id="fwCoverage" tabindex="-1">
        <h3>${t('Coverage across 10 mainshocks','१० मुख्य भूकम्पको विवरण')}</h3>
        <p>${t('Scored / recorded M4.5+ events. A dash means timing could not be verified. Open a sequence to inspect the USGS product history.','अङ्कित / अभिलेखित ४.५ वा माथिका घटना। समय पुष्टि नभएमा ड्यास छ। USGS विवरणका लागि शृङ्खला खोल्नुहोस्।')}</p>
        ${coverage}
      </section>
      <section class="dsPanel"><h3>${t('How this test works','परीक्षण विधि')}</h3>
        <p>${t('The clock starts at the mainshock time in the first indexed USGS origin. At each whole hour through hour 167 we check the first M4.5+ event in the next hour. Empty hours get no distance score. Both models need an earlier M4.5+ aftershock. No estimate is made at the instant of the mainshock.','पहिलो सूचीकृत मुख्य भूकम्पको समयबाट हरेक घण्टा अर्को एक घण्टाको पहिलो ४.५ वा माथिको घटना जाँचिन्छ। खाली घण्टामा दूरी नापिँदैन। अघिल्लो ४.५ वा माथिको परकम्प अनिवार्य छ।')}</p>
        <p>${t('Both the update and index timestamps must precede the cutoff. We take the latest qualifying USGS origin versions within 250 km and the latest eligible ShakeMap. The reviewed catalogue supplies the outcomes only. Archive timestamps are a conservative proxy for access. Missing or reindexed reports may reduce coverage.','अद्यावधिक र सूचीकरण दुवै समय परीक्षणभन्दा अगाडिको हुनुपर्छ। २५० किमिभित्रका योग्य विवरण र कम्पन नक्साको पछिल्लो संस्करण लिइन्छ। अन्तिम सूची नतिजा जाँच्न मात्र प्रयोग हुन्छ। पुनः सूचीकरण वा छुटेका विवरणले परीक्षण घटाउन सक्छ।')}</p>
        <p>${t('Only the scoring schedule changed. The 10 km grid, 25 km smoothing, 2% floor, 30 GPa shear modulus, 3.5 km/s wave speed, 1 MPa scale and seven-day decay and averaging stay fixed. These scores measure location only. Keep them separate from the later weekly tests.','अङ्कन तालिका मात्रै बदलिएको छ। १० किमि ग्रिड, २५ किमि फैलावट, २% आधार, ३० GPa, ३.५ किमि/से, १ MPa र सातदिने क्षय तथा औसत उस्तै छन्। स्थानको नतिजा पछिको साप्ताहिक परीक्षणबाट अलग छ।')}</p>
        <a href="#dynamic">${t('Later weeks · 37 events','पछिका साता · ३७ घटना')}</a> · <a href="data/first-week.json" download>JSON ↓</a> · ${link('https://github.com/eq-sentry-nepal/eqsentry/blob/main/scripts/first-week.py',t('Source preparation','स्रोत तयारी'))}
      </section>`;
    const scroll=id=>{$(id).focus({preventScroll:true});$(id).scrollIntoView({block:'start'})};
    $('fwWhy').onclick=e=>{e.preventDefault();scroll('fwCoverage')};
    let rows;
    function detail(){
      const r=rows[selected];
      [...$('fwRows').children].forEach((el,i)=>el.setAttribute('aria-pressed',String(i===selected)));
      $('fwTitle').textContent=label(r)+' · M'+r.hit.m+' · '+stamp(r.hit.date)+' UTC';
      [...$('fwModels').children].forEach((el,i)=>{
        el.textContent=[O,D][i]+' · '+km([r.o,r.d][i]);
        el.setAttribute('aria-pressed',String(model===i));
        el.onclick=()=>{model=i;detail()};
      });
      scope.LabAtlas.map($('fwMap'),r.main,r.grids[model],r.hit,r.past);
      $('fwCaption').textContent=t('◆ Model estimate · ● Recorded epicentre','◆ अनुमान · ● वास्तविक अधिकेन्द्र')+' · '+km(model?r.d:r.o);
      $('fwAudit').innerHTML=`<h3>${t('What was available?','कुन विवरण उपलब्ध थियो?')}</h3>
        <p>${t('Cutoff','परीक्षण समय')} · ${stamp(r.time)} UTC<br>${t('Latest input','पछिल्लो विवरण')} · ${stamp(latest(r))} UTC<br>
        ${link(r.shake.url,'ShakeMap XML')} · ${link(product(r.hit.id),t('Recorded event','वास्तविक घटना'))}</p>
        <details><summary>${t('Input timestamps','विवरणका समय')} · ${r.past.length} ${t('prior aftershocks','अघिका परकम्प')}</summary>
          <p>${t('USGS update / index time in UTC','USGS अद्यावधिक / सूचीकरण समय UTC')}</p>
          ${[r.shake,r.main,...r.past].map(e=>`<div>${e===r.shake?'ShakeMap':link(product(e.id),e.id)} · ${stamp(e.update??e.updated)} / ${stamp(e.indexed)}</div>`).join('')}
        </details>`;
    }
    function draw(){
      rows=all.filter(r=>!group||r.id===group);
      const {o,d,counts,n}=summary(rows);
      [...$('fwFilters').children].forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.group===group)));
      const names=[t('Dynamic closer','गतिशील नजिक'),t('Tied','बराबर'),t('Omori closer','ओमोरी नजिक')];
      const metrics=[[t('Median miss','मध्य दूरी'),km(o.median),km(d.median)],[t('Mean miss','औसत दूरी'),km(o.mean),km(d.mean)],
        [t('Within 25 km','२५ किमिभित्र'),o.near+' / '+n,d.near+' / '+n]];
      $('fwSummary').innerHTML=`<div class="dsScore">${counts.map((v,i)=>`<div><b>${v}</b>${names[i]}</div>`).join('')}</div>
        <div class="dsStrip">${counts.map(v=>`<i style="width:${100*v/n}%"></i>`).join('')}</div>
        <div class="fwMetric"><span></span><b>● ${O}</b><b>◆ ${D}</b></div>
        ${metrics.map(([k,a,b])=>`<div class="fwMetric"><span>${k}</span><b>${a}</b><b>${b}</b></div>`).join('')}`;
      const max=Math.max(...all.flatMap(r=>[r.o,r.d]));
      $('fwRows').innerHTML=rows.map(r=>`<button aria-label="${label(r)} +${r.h} h · ${O} ${km(r.o)} · ${D} ${km(r.d)}">
        <span>${t(r.name,r.ne)} · M${r.hit.m}<small>+${r.h} ${t('hours','घण्टा')}</small></span>
        <span class="dsBars">${[r.o,r.d].map(v=>`<span><i><em style="width:${100*v/max}%"></em></i><b>${km(v)}</b></span>`).join('')}</span>
        <span>${Math.abs(r.gain)<1e-7?names[1]:r.gain>0?names[0]:names[2]} ↓</span></button>`).join('');
      [...$('fwRows').children].forEach((el,i)=>el.onclick=()=>{selected=i;detail();scroll('fwDetail')});
      detail();
    }
    [...$('fwFilters').children].forEach(el=>el.onclick=()=>{group=el.dataset.group;selected=0;draw()});
    $('fwCSV').onclick=()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([csv(all)],{type:'text/csv'}));
      a.download='first-week.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    };
    draw();
  }
  scope.FirstWeek={inputs,estimate,replay,summary,csv,mount};
})(globalThis);
