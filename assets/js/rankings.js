/* Historical replay rankings. Uses only the frozen Lab grid and observed targets. */
(function(scope){
  'use strict';
  const tied=(a,b)=>Math.abs(a-b)<1e-7;
  const sum=a=>a.reduce((s,v)=>s+v,0);
  function collect(studies,peaks,cells){
    const seen=new Set(),events=[];
    studies.forEach(({seq,runs},i)=>runs.forEach(({targets,cut},j)=>{
      const hit=targets[0].hit;
      if(!hit)return;
      const main=seq[0],w=peaks[main.id][j];
      if(seen.has(hit.id)||w.hit!==hit.id||w.cut!==cut)throw Error('Misaligned weekly target');
      seen.add(hit.id);
      const distances={};
      for(const [key,cell] of Object.entries(w.points)){
        const [x,y]=cells[cell];
        const d=Math.hypot(hit.pos[0]-x,hit.pos[1]-y);
        if(!Number.isFinite(d))throw Error('Invalid distance');
        distances[key]=d;
      }
      const min=Math.min(...Object.values(distances));
      const closest=Object.keys(distances).filter(k=>tied(distances[k],min));
      events.push({i,j,main,hit,cut,distances,closest});
    }));
    return events.sort((a,b)=>a.hit.date-b.hit.date);
  }
  // Rank only on identical events. One point per event, divided equally in ties.
  function rank(events,keys,metric,radius){
    if(!events.length)return [];
    const full=keys.filter(k=>events.every(e=>Number.isFinite(e.distances[k])));
    const scores=full.map(key=>({key,solo:0,shared:0,credit:0}));
    for(const {distances:d} of events){
      const min=Math.min(...full.map(k=>d[k]));
      const winners=scores.filter(s=>tied(d[s.key],min));
      for(const s of winners){
        if(winners.length===1)s.solo++;else s.shared++;
        s.credit+=1/winners.length;
      }
    }
    for(const s of scores){
      const a=events.map(e=>e.distances[s.key]).sort((x,y)=>x-y),n=a.length;
      s.median=(a[(n-1)>>1]+a[n>>1])/2;
      s.mean=sum(a)/n;
      s.p90=a[Math.ceil(.9*n)-1];
      s.inside=a.filter(d=>d<=radius).length;
      s.rate=s.inside/n;
    }
    const high=metric==='rate'||metric==='credit';
    scores.sort((a,b)=>(a[metric]-b[metric])*(high?-1:1));
    scores.forEach((s,i)=>s.place=i&&tied(s[metric],scores[i-1][metric])?scores[i-1].place:i+1);
    return scores;
  }
  function pair(events,left,right){
    const rows=events.filter(e=>Number.isFinite(e.distances[left])&&Number.isFinite(e.distances[right]));
    const counts=[0,0,0];
    for(const e of rows){
      const a=e.distances[left],b=e.distances[right];
      counts[tied(a,b)?1:a<b?0:2]++;
    }
    return {rows,counts};
  }
  function scopes(events,keys){
    const groups=new Map();
    for(const key of keys){
      const sample=events.filter(e=>Number.isFinite(e.distances[key]));
      if(!sample.length)continue;
      const signature=sample.map(e=>e.hit.id).join(',');
      if(!groups.has(signature))groups.set(signature,{sample,keys:[]});
      groups.get(signature).keys.push(key);
    }
    return [...groups.values()].sort((a,b)=>b.sample.length-a.sample.length);
  }
  let group=0,metric='median',radius=25,left='omori',right='dynamic',selected=null;
  function mount(root,api){
    const {studies,peaks,t,km,date,cells,catalog,open}=api;
    const events=collect(studies,peaks,cells);
    const keys=Object.keys(catalog);
    const groups=scopes(events,keys);
    const $=id=>root.querySelector('#'+id);
    const name=k=>t(catalog[k][1],catalog[k][2]);
    const colour=k=>catalog[k][0];
    const series=e=>t(studies[e.i].name,studies[e.i].ne);
    const modelCount=n=>n+t(' models',' मोडेल');
    const count=n=>n+t(' events',' घटना');
    const pct=n=>(n*100).toFixed(1)+'%';
    const dot=k=>`<i class="rkDot" style="--key:${colour(k)}"></i>`;
    const opt=(k,s)=>`<option value="${k}">${s}</option>`;
    const title=g=>g.sample.length===events.length?t('Full archive','सम्पूर्ण अभिलेख'):
      g.keys.includes('rate')?t('Rupture studies','भ्रंश अध्ययन'):
      g.keys.includes('strain')?t('Nepal studies','नेपाल अध्ययन'):series(g.sample[0]);
    const samples=groups.map(g=>({...g,title:title(g)}));
    const added=events.filter(e=>!Number.isFinite(e.distances.rate));
    if(added.length)samples.push({sample:added,title:t('New Nepal tests','नयाँ नेपाल परीक्षण')});
    for(const [i,s] of studies.entries()){
      const sample=events.filter(e=>e.i===i);
      if(!sample.length||samples.some(a=>a.sample.length===sample.length&&a.sample.every((e,j)=>e===sample[j])))continue;
      samples.push({sample,title:t(s.name,s.ne)+' '+new Date(s.seq[0].date).getUTCFullYear()});
    }
    const metrics={
      median:[t('Median distance','मध्य दूरी'),t('Half the misses are this distance or less. Shorter is better.','आधा दूरीहरू यो मान वा त्यसभन्दा कम छन्। कम राम्रो हो।')],
      mean:[t('Mean distance','औसत दूरी'),t('The average includes large misses. Shorter is better.','ठूला त्रुटि पनि औसतमा पर्छन्। कम राम्रो हो।')],
      p90:[t('90th percentile','९०औँ प्रतिशतक'),t('At least 90% of estimates were this close or closer. Shorter is better.','कम्तीमा ९०% स्थान यो दूरीभित्र छन्। कम राम्रो हो।')],
      rate:[t('Within radius','दायराभित्र'),t('Share within the selected distance. Higher is better.','छानिएको दूरीभित्रका घटनाको अनुपात। बढी राम्रो हो।')],
      credit:[t('Closest most often','सबैभन्दा धेरै पटक नजिक'),t('Each event gives one point, split equally among models tied for closest. Higher is better.','प्रत्येक घटनाको एक अङ्क सबैभन्दा नजिकका मोडेलमा बराबर बाँडिन्छ। बढी राम्रो हो।')]
    };
    const value=s=>metric==='rate'?pct(s.rate):metric==='credit'?s.credit.toFixed(2)+t(' pts',' अङ्क'):km(s[metric]);
    root.innerHTML=`<div class="rkTop"><div><div class="labKicker">${t('Historical accuracy','ऐतिहासिक शुद्धता')} · ${modelCount(keys.length)}</div>
      <h2>${t('Which model came closest?','कुन मोडेल सबैभन्दा नजिक आयो?')}</h2></div>
      <button id="rkCSV">${t('All results','सबै नतिजा')} ↓ CSV</button></div>
      <p id="rkIntro"></p>
      <a class="rkLink" href="#dynamic">${t('Dynamic stress vs Omori · 37 events','गतिशील तनाव र ओमोरी · ३७ घटना')} →</a>
      <div class="rkFilters"><label>${t('Earthquake group','भूकम्प समूह')}<select id="rkGroup">${samples.map((g,i)=>opt(i,g.title+' · '+count(g.sample.length))).join('')}</select></label>
      <label>${t('Rank by','क्रमको आधार')}<select id="rkMetric">${Object.entries(metrics).map(([k,a])=>opt(k,a[0])).join('')}</select></label></div>
      <label id="rkRange" for="rkRadius" hidden>${t('Distance limit','दूरी सीमा')} <output for="rkRadius"></output><input id="rkRadius" aria-label="${t('Distance limit in kilometres','दूरी सीमा किमिमा')}" type="range" min="5" max="200" step="5" value="${radius}"></label>
      <section class="rkCard">
        <div id="rkSummary" aria-live="polite"></div>
        <div id="rkBoard"></div>
        <div class="rkExplain"><span id="rkHelp"></span><button id="rkJump">${t('See all models','सबै मोडेल हेर्नुहोस्')} ↓</button></div>
      </section>
      <section class="rkCard" id="rkPair">
        <h3>${t('Accuracy by earthquake','भूकम्पअनुसार शुद्धता')}</h3>
        <p>${t('Pick any two models. The plot uses only events where both have estimates. Lower dots are closer.','दुई मोडेल छान्नुहोस्। दुवैका साझा घटना मात्र देखिन्छन्। तलका बिन्दु वास्तविक स्थानको नजिक छन्।')}</p>
        <div class="rkDuel"><label><span id="rkLegendA"></span><select id="rkFirst" aria-label="${t('First model','पहिलो मोडेल')}"></select></label>
        <label><span id="rkLegendB"></span><select id="rkSecond" aria-label="${t('Second model','दोस्रो मोडेल')}"></select></label></div>
        <div id="rkSplit"></div><div id="rkPlot"></div><div id="rkDetail"></div>
      </section>
      <section class="rkCard" id="rkCoverage" tabindex="-1">
        <h3>${t('All models and event coverage','सबै मोडेल र उपलब्ध घटना')}</h3>
        <p>${t('Groups cover different earthquakes. Choose a model to rank it on its own events against all other models with matching coverage.','हरेक समूहमा भूकम्पको फरक सूची छ। मोडेल छानी उही सूचीमा परीक्षण भएका अरूसँग तुलना गर्नुहोस्।')}</p>
        <div id="rkAll"></div>
      </section>
      <details class="aGuide"><summary>${t('How the comparisons work','तुलना कसरी गरिन्छ')}</summary>
        <p>${t('Distance runs from the highest-weight point on a 10 km grid to the recorded epicentre. Each target is the first M4.5+ event in a seven-day window, starting one week after the main earthquake. Weeks without one are excluded.','१० किमि ग्रिडको शीर्ष बिन्दुदेखि वास्तविक अधिकेन्द्रसम्मको दूरी प्रयोग हुन्छ। मुख्य भूकम्पको एक सातापछिका हरेक साताको पहिलो ४.५ वा ठूलो घटना लिइन्छ। घटना नभएका साता हटाइन्छन्।')}</p>
        <p>${t('We rank before rounding. Equal distances share rank. Outright and shared firsts depend on which models qualify. The two-model chart counts a tie when the two distances match.','क्रम निर्धारण पूरा मानबाट हुन्छ। बराबर दूरीमा उही स्थान हुन्छ। एकल र साझा पहिलो स्थान योग्य मोडेलमा निर्भर छन्। दुई मोडेलको समान दूरीलाई बराबरी गनिन्छ।')}</p>
        <p>${t('Each event has equal weight, so longer sequences can count more. Aftershocks within one sequence are related. Some models use revised records or scenarios. These replays cannot establish future prediction skill.','सबै घटनाको भार बराबर छ। धेरै घटना भएका शृङ्खलाको प्रभाव बढी हुन्छ। एउटै शृङ्खलाका परकम्प सम्बन्धित हुन्छन्। केही मोडेलमा संशोधित तथ्याङ्क र परिकल्पना छन्। यो तुलनाले भविष्यवाणी क्षमता प्रमाणित गर्दैन।')}</p>
      </details>`;
    const common=events.filter(e=>keys.every(k=>Number.isFinite(e.distances[k])));
    const complete=keys.filter(k=>events.every(e=>Number.isFinite(e.distances[k]))).length;
    const commonGroup=samples.find(g=>g.sample.length===common.length&&g.sample.every((e,i)=>e===common[i]));
    $('rkIntro').textContent=commonGroup?t(
      `Only ${complete} models cover all ${events.length} events. Select ${commonGroup.title} to compare all ${keys.length} models on the same ${common.length} events.`,
      `सबै ${events.length} घटनामा ${complete} मोडेल मात्र उपलब्ध छन्। सबै ${keys.length} मोडेल उही ${common.length} घटनामा तुलना गर्न ${commonGroup.title} छान्नुहोस्।`
    ):t(
      'Each ranking uses only models that cover the whole selected group.',
      'हरेक वरीयतामा छानिएको समूहका सबै घटनामा उपलब्ध मोडेल मात्र छन्।'
    );
    $('rkGroup').value=group;$('rkMetric').value=metric;
    function board(){
      const sample=samples[group].sample,scores=rank(sample,keys,metric,radius);
      const lead=scores.filter(s=>s.place===1);
      const winner=lead.length<=2?lead.map(s=>name(s.key)).join(' + '):lead.length+t(' models tied',' मोडेल बराबर');
      const max=metric==='rate'?1:Math.max(.00001,...scores.map(s=>s[metric]));
      $('rkRange').hidden=metric!=='rate';
      $('rkRange').querySelector('output').textContent=km(radius);
      $('rkRadius').setAttribute('aria-valuetext',km(radius));
      $('rkSummary').innerHTML=`<div><small>${scores.length} ${t('of','मध्ये')} ${modelCount(keys.length)} · ${count(sample.length)} · ${metrics[metric][0]}</small>
        <strong>${winner}</strong></div><b>${value(lead[0])}</b>`;
      $('rkBoard').innerHTML=scores.map(s=>`<button data-key="${s.key}" style="--key:${colour(s.key)}" aria-pressed="${s.key===left}">
        <span class="rkPos">${s.place}</span><span class="rkLabel">${dot(s.key)}${name(s.key)}</span>
        <span class="rkTrack"><i style="width:${100*s[metric]/max}%"></i></span><b>${value(s)}</b>
        <small>${metric==='rate'?s.inside+' / '+sample.length:s.solo+t(' outright',' एकल')+' · '+s.shared+t(' tied first',' साझा पहिलो')}</small>
      </button>`).join('');
      $('rkBoard').classList.toggle('rkLong',scores.length>6);
      $('rkBoard').scrollTop=0;
      $('rkHelp').textContent=metrics[metric][1]+' '+t('Pick a row to compare below.','तल तुलना गर्न पङ्क्ति छान्नुहोस्।');
      $('rkBoard').querySelectorAll('button').forEach(b=>b.onclick=()=>{
        if(left!==b.dataset.key){right=left;left=b.dataset.key}
        showPair();$('rkPair').scrollIntoView({block:'start'});
      });
    }
    function showScope(k){
      const scores=rank(samples[group].sample,keys,metric,radius);
      left=k||scores[0].key;
      right=scores.find(s=>s.key!==left).key;
      selected=null;board();showPair();
    }
    function showPair(){
      const sample=samples[group].sample;
      const available=keys.filter(k=>sample.some(e=>Number.isFinite(e.distances[k])));
      const {rows,counts}=pair(sample,left,right);
      for(const [id,k,other] of [['rkFirst',left,right],['rkSecond',right,left]]){
        const menu=$(id);
        menu.innerHTML=available.filter(v=>v!==other&&pair(sample,v,other).rows.length).map(v=>opt(v,name(v))).join('');
        menu.value=k;
      }
      $('rkBoard').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.key===left));
      const colors=[colour(left),colour(right)];
      $('rkPair').style.setProperty('--first',colors[0]);$('rkPair').style.setProperty('--second',colors[1]);
      $('rkLegendA').innerHTML=dot(left)+t(' Model A',' मोडेल क');
      $('rkLegendB').innerHTML=dot(right)+t(' Model B',' मोडेल ख');
      const terms=[t('A closer','क नजिक'),t('Same distance','बराबर दूरी'),t('B closer','ख नजिक')];
      $('rkSplit').innerHTML=`<div>${terms.map((s,i)=>`<span>${s} <b>${counts[i]}</b></span>`).join('')}</div>
        <div>${counts.map((n,i)=>`<i style="background:${[colors[0],'var(--ink-faint)',colors[1]][i]};width:${100*n/rows.length}%"></i>`).join('')}</div>`;
      const a=e=>e.distances[left],b=e=>e.distances[right];
      const max=Math.ceil(Math.max(1,...rows.flatMap(e=>[a(e),b(e)]))/20)*20;
      const text=e=>series(e)+' · '+date(e.hit.date,true)+' · M'+e.hit.m;
      const detail=e=>text(e)+' · '+name(left)+' '+km(a(e))+' · '+name(right)+' '+km(b(e));
      const plot=$('rkPlot');
      plot.innerHTML=`<div class="rkAxis"><span>${max} km</span><span>${max/2}</span><span>0</span></div>
      <div class="rkX"><div class="rkDots" style="--n:${rows.length}">${rows.map(e=>
        `<button aria-label="${detail(e)}" title="${detail(e)}" style="--a:${100*a(e)/max}%;--b:${100*b(e)/max}%"><i></i><i></i><i></i></button>`).join('')}</div></div>
      <div class="rkYears"><span>${date(rows[0].hit.date,true)}</span><b>${count(rows.length)} · ${t('earliest to latest','पुरानोदेखि नयाँ')}</b><span>${date(rows.at(-1).hit.date,true)}</span></div>`;
      const buttons=[...plot.querySelectorAll('button')],scroller=plot.querySelector('.rkX');
      let current=Math.max(0,rows.findIndex(e=>e.hit.id===selected));
      const panel=$('rkDetail');
      panel.innerHTML=`<div><button aria-label="${t('Earlier event','अघिल्लो घटना')}">←</button><strong></strong><button aria-label="${t('Later event','पछिल्लो घटना')}">→</button></div>
        <p aria-live="polite"></p><button>${t('Open on 2D map','२डी नक्सामा हेर्नुहोस्')} ↗</button>`;
      const [prev,next,map]=panel.querySelectorAll('button');
      function select(i,scroll=false){
        current=i;
        const e=rows[i];selected=e.hit.id;
        buttons.forEach((el,j)=>el.setAttribute('aria-pressed',i===j));
        panel.querySelector('strong').textContent=(i+1)+' / '+rows.length+' · '+text(e);
        const diff=Math.abs(a(e)-b(e));
        panel.querySelector('p').innerHTML=`${dot(left)} ${name(left)} <b>${km(a(e))}</b> · ${dot(right)} ${name(right)} <b>${km(b(e))}</b>
          <span>${tied(a(e),b(e))?terms[1]:name(a(e)<b(e)?left:right)+t(' was closer by ',' नजिक थियो ')+km(diff)}</span>`;
        prev.disabled=!i;next.disabled=i===rows.length-1;
        if(scroll){
          const rect=buttons[i].getBoundingClientRect(),view=scroller.getBoundingClientRect();
          if(rect.left<view.left||rect.right>view.right)scroller.scrollLeft+=rect.left-view.left-view.width/2+rect.width/2;
        }
      }
      prev.onclick=()=>select(current-1,true);next.onclick=()=>select(current+1,true);
      map.onclick=()=>open(rows[current].i,rows[current].j,left);
      buttons.forEach((el,i)=>{
        el.onclick=el.onfocus=()=>select(i);
        el.onkeydown=e=>{
          if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
          e.preventDefault();buttons[i+(e.key==='ArrowLeft'?-1:1)]?.focus();
        };
      });
      function axis(){
        const years=plot.querySelector('.rkYears');
        const width=scroller.scrollWidth/rows.length;
        if(!width)return;
        const first=Math.max(0,Math.floor(scroller.scrollLeft/width));
        const last=Math.min(rows.length-1,Math.ceil((scroller.scrollLeft+scroller.clientWidth)/width)-1);
        years.firstChild.textContent=date(rows[first].hit.date,true);
        years.lastChild.textContent=date(rows[last].hit.date,true);
        years.children[1].textContent=scroller.scrollWidth>scroller.clientWidth?
          t('Scroll for more ↔','थप हेर्न सार्नुहोस् ↔'):count(rows.length)+' · '+t('earliest to latest','पुरानोदेखि नयाँ');
      }
      scroller.onscroll=axis;
      select(current,true);axis();
    }
    function coverage(){
      const all=$('rkAll');
      all.innerHTML=groups.map((g,i)=>{
        const scores=rank(g.sample,keys,'median',radius);
        const only=scores.filter(s=>g.keys.includes(s.key));
        return `<h4>${title(g)} · ${count(g.sample.length)}</h4>
          <div class="rkCols"><span>${t('Model','मोडेल')}</span><span>${t('Median','मध्य')}</span><span>${t('Mean','औसत')}</span><span>${t('Closest¹','नजिक¹')}</span></div>`+
          only.map(s=>{
            const wins=g.sample.filter(e=>e.closest.includes(s.key)).length;
            return `<button data-group="${i}" data-key="${s.key}"><span>${dot(s.key)}${name(s.key)}</span><b>${s.median.toFixed(1)}</b><span>${s.mean.toFixed(1)}</span><span>${wins}/${g.sample.length} ↗</span></button>`;
          }).join('');
      }).join('')+`<p>${t('Distances in km. ¹ Includes shared first places against all available models for each event, as on the map. These counts can change when ranking only models with complete coverage.','दूरी किमिमा। ¹ नक्सा जस्तै हरेक घटनाका सबै उपलब्ध मोडेलमध्ये साझा पहिलो स्थान पनि समावेश छन्। सबै घटनामा उपलब्ध मोडेल मात्र छान्दा यो सङ्ख्या बदलिन सक्छ।')}</p>`;
      all.querySelectorAll('button').forEach(el=>el.onclick=()=>{
        group=+el.dataset.group;$('rkGroup').value=group;
        showScope(el.dataset.key);
        $('rkBoard').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
        root.scrollIntoView({block:'start'});
      });
    }
    $('rkJump').onclick=()=>{$('rkCoverage').focus({preventScroll:true});$('rkCoverage').scrollIntoView({block:'start'})};
    $('rkGroup').onchange=e=>{group=+e.target.value;showScope()};
    $('rkMetric').onchange=e=>{metric=e.target.value;board()};
    $('rkRadius').oninput=e=>{radius=+e.target.value;board()};
    $('rkFirst').onchange=e=>{left=e.target.value;showPair()};
    $('rkSecond').onchange=e=>{right=e.target.value;showPair()};
    $('rkCSV').onclick=()=>{
      const csv=['mainshock_id,cut_day,event_id,utc,magnitude,model_id,model,distance_km,closest_in_archive,tied_first'];
      for(const e of events)for(const k of keys){
        const d=e.distances[k],best=e.closest.includes(k);
        csv.push([e.main.id,e.cut,e.hit.id,new Date(e.hit.date).toISOString(),e.hit.m,k,catalog[k][1],d?.toFixed(6)??'',
          d==null?'':+best,d==null?'':+(best&&e.closest.length>1)].join(','));
      }
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([csv.join('\r\n')+'\r\n'],{type:'text/csv'}));
      link.download='eqsentry-epicentre-accuracy.csv';link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),5000);
    };
    if(!samples[group].sample.some(e=>Number.isFinite(e.distances[right])))right='etas';
    coverage();board();showPair();
  }
  scope.ModelRankings={collect,rank,pair,scopes,mount};
})(globalThis);
