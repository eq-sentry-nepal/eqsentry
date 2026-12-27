/* Frozen seven-day dynamic stress replay. */
(function study(scope){
  'use strict';
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  const median=a=>{
    const v=a.slice().sort((x,y)=>x-y);
    return (v[(v.length-1)>>1]+v[v.length>>1])/2;
  };
  function records(studies,peaks,cells){
    const events=scope.ModelRankings.collect(studies,peaks,cells);
    return events.map(e=>{
      const s=studies[e.i],w=s.runs[e.j],r=s.dynamic[e.j],shake=s.shake;
      const p=peaks[e.main.id][e.j].points;
      const base=w.models[1].grid,actual=w.targets[0].index;
      if(r.peak!==p.dynamic||base.indexOf(Math.max(...base))!==p.omori)throw Error('Replay grid and archive disagree');
      return {...e,shake,added:s.added,omori:e.distances.omori,dynamic:r.miss,
        delta:e.distances.omori-r.miss,changed:p.dynamic!==p.omori,
        weightO:base[actual],weightD:r.grid[actual],pgv:shake.pgv[actual],
        omoriPoint:cells[p.omori],dynamicPoint:cells[p.dynamic],
        start:e.main.date+w.cut*86400000};
    });
  }
  function summary(rows){
    const describe=(k,p)=>{
      const a=rows.map(e=>e[k]);
      return {mean:mean(a),median:median(a),near:a.filter(v=>v<=25).length,loss:mean(rows.map(e=>-Math.log(e[p])))};
    };
    return {omori:describe('omori','weightO'),dynamic:describe('dynamic','weightD'),
      wins:rows.filter(e=>e.delta>1e-7).length,ties:rows.filter(e=>Math.abs(e.delta)<=1e-7).length,
      losses:rows.filter(e=>e.delta< -1e-7).length,
      late:rows.filter(e=>e.shake.updated>e.start).length,
      moved:rows.filter(e=>e.changed).length,improvement:mean(rows.map(e=>e.delta))};
  }
  const header='sample,main_id,cut_day,cutoff_utc,target_id,target_utc,magnitude,target_lon,target_lat,omori_east_km,omori_north_km,dynamic_east_km,dynamic_north_km,omori_miss_km,dynamic_miss_km,km_saved,omori_cell_weight,dynamic_cell_weight,nearest_cell_pgv_cm_s,stations,shakemap_updated_utc,updated_after_cutoff,shakemap_xml';
  const utc=ms=>new Date(ms).toISOString();
  function csv(rows){
    return [header,...rows.map(e=>[e.added?'added':'original',e.main.id,e.cut,utc(e.start),e.hit.id,
      utc(e.hit.date),e.hit.m,e.hit.lon,e.hit.lat,...e.omoriPoint,...e.dynamicPoint,e.omori,e.dynamic,e.delta,
      e.weightO,e.weightD,e.pgv,e.shake.stations,utc(e.shake.updated),e.shake.updated>e.start,e.shake.url].join(','))].join('\r\n')+'\r\n';
  }
  let filter=0,sort='gain';
  function mount(root,api){
    const {studies,peaks,cells,t,km,date,label,open}=api;
    const all=records(studies,peaks,cells);
    const $=id=>root.querySelector('#'+id);
    const dyn=t('Dynamic stress','गतिशील तनाव'),base=t('Omori','ओमोरी');
    const site=e=>t(studies[e.i].name,studies[e.i].ne);
    const options=[all,all.filter(e=>e.added),all.filter(e=>!e.added)];
    const titles=[t('All events','सबै घटना'),t('New tests','नयाँ परीक्षण'),t('Original tests','पहिलेका परीक्षण')];
    const same=t('Same distance','बराबर दूरी');
    const eventLabel=e=>`${site(e)} · ${date(e.hit.date,true)} · M${e.hit.m}`;
    const win=e=>Math.abs(e.delta)<=1e-7?same:(e.delta>0?dyn:base)+' · '+km(Math.abs(e.delta));
    const gridLink=s=>`<a href="${s.url}" target="_blank" rel="noopener">USGS XML ↗</a>`;
    root.innerHTML=`
      <div class="dsHead"><div><div class="labKicker">${t('Fixed parameters · historical replay','स्थिर मापदण्ड · ऐतिहासिक परीक्षण')}</div>
      <h2>${dyn} vs ${base}</h2></div><button id="dsCSV">${t('All events','सबै घटना')} ↓ CSV</button></div>
      <p>${t('Omori uses clusters of earlier aftershocks. Dynamic stress adds the main earthquake’s estimated shaking, with less influence as time passes. Did it move the estimate closer?','ओमोरीले पहिलेका परकम्पको समूह प्रयोग गर्छ। गतिशील तनावले मुख्य भूकम्पको अनुमानित कम्पन थप्छ। यसको प्रभाव समयसँगै घट्छ। के यसले अनुमान नजिक ल्यायो?')}</p>
      <a class="rkLink" href="#first-week">${t('First seven days · time-stamped inputs','पहिलो सात दिन · समयसहितका तथ्याङ्क')} →</a>
      <div id="dsFilters">${titles.map((v,i)=>`<button>${v} <b>${options[i].length}</b></button>`).join('')}</div>
      <section class="dsPanel"><div id="dsSummary" aria-live="polite"></div><div id="dsMeasures"></div></section>
      <section class="dsPanel"><div class="dsHead"><h3>${t('Distance from the epicentre','अधिकेन्द्रबाट दूरी')}</h3>
        <select id="dsSort" aria-label="${t('Sort earthquakes','घटना क्रम')}"><option value="gain">${t('Biggest gain first','सबैभन्दा बढी सुधार')}</option><option value="date">${t('Oldest first','पुरानो पहिले')}</option><option value="miss">${t('Largest misses first','ठूलो त्रुटि पहिले')}</option></select></div>
        <p>${t('Shorter bars are closer. Select an earthquake to open both locations on the map. A shared marker means both models picked the same point.','छोटो धर्का नजिक हो। नक्सामा दुवै स्थान हेर्न घटना छान्नुहोस्। एउटै चिह्न दुवैको साझा स्थान हो।')}</p>
        <div class="dsLegend"><span>● ${base} · ${t('Past clusters','अघिका समूह')}</span><span>◆ ${dyn}</span></div>
        <div id="dsEvents"></div></section>
      <section class="dsPanel">
        <h3>${t('How strong is the evidence?','प्रमाण कति बलियो छ?')}</h3>
        <p id="dsTiming"></p><p id="dsWeights"></p>
        <details><summary>${t('ShakeMap sources and coverage','कम्पन नक्साको स्रोत र क्षेत्र')}</summary>
          <p>${t('Each mainshock supplies one USGS peak ground velocity (PGV) grid. Stations are the seismic station counts listed in each XML file. Zero means the surface is an estimate without listed seismic stations. Outside the grid the model leaves the local multiplier at one.','हरेक मुख्य भूकम्पको USGS उच्चतम जमिन गति (PGV) ग्रिड प्रयोग हुन्छ। केन्द्र सङ्ख्या XML बाट लिइएको हो। शून्यमा सूचीबद्ध केन्द्रबिना अनुमान गरिएको छ। ग्रिडबाहिर गुणक एक रहन्छ।')}</p>
          <div id="dsSources"></div>
        </details>
        <details><summary>${t('Equations and scoring','समीकरण र अङ्क')}</summary>
          <p>${t('USGS ShakeMap PGV in cm/s is interpolated bilinearly and converted to m/s. Shear modulus stays at 30 GPa, wave speed at 3.5 km/s and the stress scale at 1 MPa. The time factor averages the seven-day exponential decay over the test week starting on day t.','USGS कम्पन नक्साको गति सेमि/से बाट मि/सेमा रूपान्तरण गरिन्छ। कतरनी गुणाङ्क ३० GPa, तरङ्ग गति ३.५ किमि/से र तनाव मापन १ MPa राखिएको छ। समयको गुणक परीक्षण साताको सातदिने घाताङ्कीय क्षयको औसत हो।')}</p>
          <code>τ = G × PGV / vₛ<br>m(t) = exp(−t/7) × (1 − exp(−1))<br>w = 1 + m(t) × τ / (1 MPa)</code>
          <p>${t('We multiply the clustered part of the Omori grid by w, normalise and restore the 2% uniform floor. Both models use a 10 km grid within 250 km, with eleven weekly windows starting on days 7 to 77. We measure the distance to the first recorded M4.5+ event of each week. Empty weeks have no distance score.','ओमोरीको समूह भारलाई w ले गुणा र सामान्यीकरण गरी २% समान भार फिर्ता राखिन्छ। दुवैले २५० किमिभित्र १० किमि ग्रिड र दिन ७ देखि ७७ मा सुरु हुने ११ साता प्रयोग गर्छन्। प्रत्येक साताको पहिलो ४.५ वा माथिको घटनाको दूरी मापन हुन्छ। घटना नभए दूरी गणना हुँदैन।')}</p>
          <p>${t('The original set covers Kashmir, Dingri, Gorkha and Chamoli. The extension covers the remaining Nepal sequences. Jajarkot contributes no qualifying test week. This is a retrospective comparison on related earthquakes, not a prospective trial.','पहिलो समूहमा कश्मीर, दिङ्ग्री, गोरखा र चमोली छन्। बाँकी नेपालको शृङ्खला थपिएका छन्। जाजरकोटमा योग्य साता छैन। यो सम्बन्धित भूकम्पको ऐतिहासिक तुलना हो।')}</p>
          <a href="data/triggering.json" download>PGV JSON ↓</a> · <a href="https://github.com/eq-sentry-nepal/eqsentry/blob/main/scripts/trigger-inputs.py">${t('Grid importer','ग्रिड आयात')} ↗</a> · <a href="#rankings">${t('Model rankings','मोडेल वरीयता')} →</a>
        </details>
      </section>`;
    function chart(rows){
      const max=Math.max(1,...rows.flatMap(e=>[e.omori,e.dynamic]));
      const list=rows.slice().sort((a,b)=>sort==='gain'?b.delta-a.delta:sort==='miss'?b.dynamic-a.dynamic:a.hit.date-b.hit.date);
      $('dsEvents').innerHTML=list.map(e=>`<button aria-label="${eventLabel(e)} · ${base} ${km(e.omori)} · ${dyn} ${km(e.dynamic)}">
        <span>${site(e)} · M${e.hit.m}<small>${date(e.hit.date,true)} UTC</small></span>
        <span class="dsBars">${[e.omori,e.dynamic].map(v=>`<span><i><em style="width:${100*v/max}%"></em></i><b>${km(v)}</b></span>`).join('')}</span>
        <span class="${e.changed?'dsShift':''}">${win(e)} ↗</span></button>`).join('');
      [...$('dsEvents').children].forEach((el,k)=>el.onclick=()=>open(list[k].i,list[k].j,'dynamic'));
      $('dsEvents').scrollTop=0;
    }
    function render(){
      const rows=options[filter],s=summary(rows),n=rows.length;
      [...$('dsFilters').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===filter)));
      const stats=[s.wins,s.ties,s.losses];
      const labels=[t('Dynamic closer','गतिशील नजिक'),same,t('Omori closer','ओमोरी नजिक')];
      const moved=rows.filter(e=>e.changed);
      const note=moved.length===0?
        t('Shaking changed the weights, but both models still selected the same point every time.','कम्पनले भार परिवर्तन गरे पनि दुवैले हरेक पटक एउटै स्थान छाने।'):
        t('All location gains came from the original sample, in weeks starting on days 7, 14 or 21.','स्थानमा सबै सुधार पहिलो समूहका दिन ७, १४ वा २१ मा सुरु भएका सातामा देखिए।');
      $('dsSummary').innerHTML=`<div class="dsScore">${stats.map((v,i)=>`<div><b>${v}</b>${labels[i]}</div>`).join('')}</div>
        <div class="dsStrip">${stats.map(v=>`<i style="width:${100*v/n}%"></i>`).join('')}</div>
        <p><b>${s.improvement>0?t('Mean distance fell by ','औसत दूरी घट्यो ')+s.improvement.toFixed(2)+t(' km.',' किमि।'):t('No change in location accuracy.','स्थानको शुद्धतामा परिवर्तन छैन।')}</b> ${note}</p>`;
      const metrics=[[t('Median miss','मध्य दूरी'),'median'],[t('Mean miss','औसत दूरी'),'mean'],[t('Within 25 km','२५ किमिभित्र'),'near']];
      const value=(k,v)=>k==='near'?v+' / '+n:km(v);
      $('dsMeasures').innerHTML=`<div><span></span><b>● ${base}</b><b>◆ ${dyn}</b></div>`+metrics.map(([label,k])=>`<div><span>${label}</span><b>${value(k,s.omori[k])}</b><b>${value(k,s.dynamic[k])}</b></div>`).join('');
      const zero=rows.filter(e=>!e.shake.stations).length;
      $('dsTiming').textContent=t(
        'The ShakeMap versions used here were updated after the replay cutoff for '+s.late+' of '+n+' events. For '+zero+' events the grid lists no seismic stations. The results describe revised historical data and cannot establish forecasting skill.',
        n+' मध्ये '+s.late+' घटनामा प्रयोग भएका नक्सा परीक्षण सुरु भएपछि अद्यावधिक भए। '+zero+' घटनाका ग्रिडमा भूकम्प मापन केन्द्र सूचीबद्ध छैनन्। यी नतिजाले भविष्यवाणी क्षमता प्रमाणित गर्दैनन्।');
      const higher=rows.filter(e=>e.weightD>e.weightO).length;
      $('dsWeights').textContent=t('Dynamic stress put more weight on the recorded cell in '+higher+' of '+n+' cases. Mean cell log loss went from '+s.omori.loss.toFixed(3)+' to '+s.dynamic.loss.toFixed(3)+'. A lower loss means more weight at the recorded cells overall, even if the top location stays the same.',
        n+' मध्ये '+higher+' घटनामा गतिशील तनावले वास्तविक कोषमा बढी भार दियो। औसत लग लस '+s.omori.loss.toFixed(3)+' बाट '+s.dynamic.loss.toFixed(3)+' भयो। कम मानले शीर्ष स्थान नबदलिए पनि वास्तविक कोषमा समग्र भार बढी भएको देखाउँछ।');
      $('dsSources').innerHTML=studies.filter(s=>rows.some(e=>e.main.id===s.seq[0].id)).map(s=>{
        const g=s.shake;
        return `<div><span>${label(s)}<small>${date(g.updated,true)} UTC · ${g.stations} ${t('stations','केन्द्र')} · ${g.pgv.filter(Number.isFinite).length}/${cells.length} ${t('cells','कोष')}</small></span>${gridLink(g)}</div>`;
      }).join('');
      chart(rows);
    }
    $('dsSort').value=sort;
    $('dsSort').onchange=e=>{sort=e.target.value;chart(options[filter])};
    [...$('dsFilters').children].forEach((b,i)=>b.onclick=()=>{filter=i;render()});
    $('dsCSV').onclick=()=>{
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([csv(all)],{type:'text/csv'}));
      link.download='dynamic-vs-omori.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000);
    };
    render();
  }
  scope.DynamicStudy={records,summary,csv,mount};
})(globalThis);
