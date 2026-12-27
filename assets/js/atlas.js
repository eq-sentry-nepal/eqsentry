/* Historical map and chart readers. The archive models remain the source of all scores. */
(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const t=(en,ne)=>window.EQ.getLang()==='ne'?ne:en;
  const T=window.GorkhaTrials, day=86400000;
  const km=n=>n.toFixed(1)+t(' km',' किमि');
  const date=(ms,year=false)=>new Date(ms).toLocaleDateString(t('en-GB','ne-NP'),{day:'numeric',month:'short',year:year?'numeric':undefined,timeZone:'UTC'});
  const read=async file=>{
    const res=await fetch('data/'+file+'.json');
    if(!res.ok)throw Error(file);
    return res.json();
  };
  const limit=(v,a,b)=>Math.min(b,Math.max(a,v));
  const peak=grid=>T.cells[grid.indexOf(Math.max(...grid))];
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const credits=()=>`<details class="aCredits"><summary>${t('Map sources and boundaries','नक्साका स्रोत र सीमा')}</summary>
    <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles · Mapzen / AWS</a> ·
    <a href="https://naturalearthdata.com/">Natural Earth</a> · <a href="https://www.geonames.org/">GeoNames</a> (<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>)
    <p>${t('Relief derived from elevation. Rivers, borders and town labels simplified for display. Dashed borders are approximate. Distances use the study’s local grid.','उचाइबाट बनाइएको भूभाग। नदी, सीमा र स्थानका नाम सरलीकृत छन्। टुटेका सीमा रेखा अनुमानित हुन्। दूरी अध्ययनको स्थानीय ग्रिडमा आधारित छ।')}</p></details>`;
  let relief,places;
  const refresh=()=>document.querySelectorAll('.aMap canvas, #allView canvas').forEach(c=>c.redraw?.());
  read('places').then(v=>{places=v;refresh()}).catch(()=>{});
  read('terrain').then(([west,north,east,south,url])=>{
    const img=new Image();
    img.onload=()=>{relief={img,west,north,east,south};refresh()};
    img.src='data:image/webp;base64,'+url;
  }).catch(()=>{});
  const resize=new ResizeObserver(entries=>entries.forEach(e=>e.target.redraw?.()));
  function map(host,main,grid,hit,history=[]){
    const model=grid&&peak(grid),actual=hit?.pos;
    const east=111.2*Math.cos(main.lat*Math.PI/180);
    const xy=(lon,lat)=>[(lon-main.lon)*east,(lat-main.lat)*111.2];
    const point=pos=>(main.lat+pos[1]/111.2).toFixed(3)+'°N  '+(main.lon+pos[0]/east).toFixed(3)+'°E';
    const estimate=t('Model estimate','मोडेलको अनुमान'),observed=t('Recorded','वास्तविक');
    const caption=[model&&'◆ '+estimate+' · '+point(model),actual&&'● '+observed+' M'+hit.m+' · '+point(actual)].filter(Boolean).join('   /   ');
    const one=model||actual||[0,0],two=actual||one;
    let zoom=1,cx,cy,scale,down,heat=false,prior=false,marks=[];
    function reset(){zoom=1;cx=(one[0]+two[0])/2;cy=(one[1]+two[1])/2}
    reset();
    if(host.querySelector('canvas'))resize.unobserve(host.querySelector('canvas'));
    host.innerHTML=`<div class="aMap">
      <canvas role="img" tabindex="0" aria-label="${caption}. ${t('Arrow keys move the map. Plus and minus zoom. Home resets.','तीरले सार्नुहोस्। थपघट गर्न + र − प्रयोग गर्नुहोस्। Home ले मूल दृश्य देखाउँछ।')}"></canvas>
      <div class="aZoom"><button aria-label="${t('Zoom in','ठूलो बनाउनुहोस्')}">+</button><button aria-label="${t('Zoom out','सानो बनाउनुहोस्')}">−</button>
      <button aria-label="${t('Reset map','नक्सा पुनः मिलाउनुहोस्')}">⌖</button></div>
      <div class="aLayers">${grid?`<button data-layer="heat" aria-pressed="false">${t('Model shading','मोडेलको रङ')}</button>`:''}
      ${history.length?`<button data-layer="past" aria-pressed="false">${t('Earlier quakes','अघिका भूकम्प')} (${history.length})</button>`:''}</div>
      <output></output></div>`;
    const canvas=host.querySelector('canvas'),ctx=canvas.getContext('2d'),out=host.querySelector('output');
    const hint=()=>out.innerText=[heat?t('Brighter cyan means more model weight, scaled to this map.','चम्किलो नीलोमा यो नक्साको सापेक्ष भार बढी छ।'):'',prior?t('Tap a white dot for details.','विवरणका लागि सेतो थोप्ला छुनुहोस्।'):''].filter(Boolean).join(' ');
    const redraw=canvas.redraw=()=>{
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      const dpr=Math.min(2,devicePixelRatio||1);
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.scale(dpr,dpr);
      scale=zoom*Math.min((w-120)/Math.max(100,Math.abs(one[0]-two[0])*1.38),(h-166)/Math.max(66,Math.abs(one[1]-two[1])*1.35));
      const screen=([x,y])=>[w/2+(x-cx)*scale,h/2-8-(y-cy)*scale];
      ctx.fillStyle='#122b37';ctx.fillRect(0,0,w,h);
      if(relief){
        const {west,north,east,south,img}=relief;
        const [x,y]=screen(xy(west,north)),[x2,y2]=screen(xy(east,south));
        ctx.drawImage(img,x,y,x2-x,y2-y);
      }
      const line=(a,b,ink,width,dash=[])=>{
        ctx.strokeStyle=ink;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([]);
      };
      for(const key of ['rivers','borders']){
        const border=key==='borders';
        ctx.beginPath();
        for(const points of places?.[key]||[]){
          points.forEach(([lon,lat],i)=>{
            const [x,y]=screen(xy(lon,lat));if(!i)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          });
        }
        ctx.setLineDash(border?[5,5]:[]);ctx.strokeStyle=border?'#e6d8a0ae':'#70bcf1ac';ctx.lineWidth=border?1.45:1.1;ctx.stroke();ctx.setLineDash([]);
      }
      if(heat){
        const max=Math.max(...grid);
        T.cells.forEach((p,i)=>{
          const [x,y]=screen(p);
          ctx.fillStyle=`rgba(14,227,246,${.61*Math.sqrt(grid[i]/max)})`;ctx.fillRect(x-scale*5,y-scale*5,10*scale,10*scale);
        });
      }
      const dot=([x,y],r,ink,edge='#102033',diamond=false)=>{
        ctx.beginPath();
        if(diamond){ctx.moveTo(x-r,y);ctx.lineTo(x,y-r);ctx.lineTo(x+r,y);ctx.lineTo(x,y+r);ctx.closePath()}
        else ctx.arc(x,y,r,0,Math.PI*2);
        ctx.fillStyle=ink;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle=edge;ctx.stroke();
      };
      marks=[];
      if(prior)for(const e of history){
        const p=screen(e.pos);dot(p,Math.max(3,e.m-1),'#f4fcffcc');
        marks.push([p,'M'+e.m+' · '+date(e.date,true)+' · '+km(e.z)+' '+t('deep','गहिरो')]);
      }
      const cyan='#72f3fb',gold='#ffae69';
      ctx.textBaseline='middle';ctx.lineJoin='round';
      const ink=(text,x,y,color,font)=>{
        ctx.font=font;ctx.strokeStyle='#091b2b';ctx.lineWidth=3;ctx.strokeText(text,x,y);ctx.fillStyle=color;ctx.fillText(text,x,y);
      };
      const boxes=[[w-66,0,w,160],[0,0,w,47],[0,h-45,w,h]];
      const free=(x,y,a,b)=>x>3&&y>3&&a<w-3&&b<h-3&&!boxes.some(([p,q,r,s])=>x<r&&a>p&&y<s&&b>q);
      let endpoints=[];
      if(model)endpoints.push([screen(model),estimate,cyan,true,point(model)]);
      if(actual)endpoints.push([screen(actual),observed+' M'+hit.m,gold,false,point(actual)]);
      if(model&&actual){
        line(screen(model),screen(actual),'#102232',4);
        line(screen(model),screen(actual),'#ffffff',2,[5,4]);
      }
      for(const [[x,y]] of endpoints)boxes.push([x-14,y-14,x+14,y+14]);
      for(const [[x,y],label,col,diamond,coords] of endpoints){
        if(x<0||y<0||x>w||y>h)continue;
        ctx.font='bold 13px system-ui';
        const len=ctx.measureText(label).width+20;
        const sign=endpoints.length===2&&(y<endpoints[diamond?1:0][0][1]||(!diamond&&y===endpoints[0][0][1]))?-1:1;
        for(const dy of [sign*38,-sign*38,sign*70,-sign*70,0]){
          const mid=y+dy;
          let done=false;
          for(const left of [x-len/2,x+22,x-len-22,5,w-len-6].map(a=>limit(a,5,w-len-6))){
            if(!free(left-1,mid-16,left+len+1,mid+16))continue;
            boxes.push([left-1,mid-16,left+len+1,mid+16]);
            line([x,y],[limit(x,left+6,left+len-6),mid],col,1.5);
            ctx.fillStyle=col;ctx.beginPath();ctx.roundRect(left,mid-14,len,28,7);ctx.fill();
            ctx.fillStyle='#07192a';ctx.fillText(label,left+10,mid);
            done=true;break;
          }
          if(done)break;
        }
        marks.unshift([[x,y],label+' · '+coords]);
      }
      for(const [p,,col,d] of endpoints){
        dot(p,18,col+'30',col+'50');dot(p,d?12:8,col,'#091a26',d);if(!d)dot(p,2,'#102033');
      }
      for(const [lon,lat,name] of places?.towns||[]){
        const [x,y]=screen(xy(lon,lat));if(x<8||x>w-8||y<15||y>h-15)continue;
        const font='600 12px system-ui';ctx.font=font;
        const l=ctx.measureText(name).width;
        if(!free(x-5,y-5,x+5,y+5))continue;
        // Try both sides, then above and below in narrow viewports.
        const left=limit(x-l/2,10,w-l-10);
        const label=[[x+8,y],[x-l-8,y],[left,y+16],[left,y-16]]
          .find(([u,v])=>free(u-4,v-9,u+l+4,v+9));
        if(!label)continue;
        const [u,v]=label;
        boxes.push([x-6,y-6,x+6,y+6],[u-8,v-12,u+l+8,v+12]);
        dot([x,y],3,'#fff');ink(name,u,v,'#f4fbff',font);
      }
      const size=[.5,1,2,5,10,20,50,100,200,500,1000].filter(k=>k*scale<w*.22).pop()||.5;
      const font='bold 12px system-ui';
      ink(size+t(' km',' किमि'),16,h-27,'white',font);
      line([16,h-15],[16+size*scale,h-15],'white',2);
      for(const x of [16,16+size*scale])line([x,h-21],[x,h-14],'white',2);
      ink('↑ N',w-45,h-22,'#fff',font);
      if(!places||!relief)ink(t('Base map incomplete','अपूर्ण नक्सा'),w/2-55,h-20,'white',font);
    };
    resize.observe(canvas);redraw();
    const setZoom=n=>{zoom=limit(zoom*n,.19,5);redraw()};
    const [plus,minus,fit]=host.querySelectorAll('button');
    plus.onclick=()=>setZoom(1.5);minus.onclick=()=>setZoom(1/1.5);
    fit.onclick=()=>{reset();hint();redraw()};
    for(const b of host.querySelectorAll('[data-layer]'))b.onclick=()=>{
      const on=b.getAttribute('aria-pressed')!=='true';b.setAttribute('aria-pressed',on);
      if(b.dataset.layer==='heat')heat=on;else prior=on;
      if(b.dataset.layer==='past'){
        reset();redraw();
        if(on){
          const all=[one,two,...history.map(e=>e.pos)];
          const span=k=>[Math.min(...all.map(p=>p[k])),Math.max(...all.map(p=>p[k]))];
          const [x1,x2]=span(0),[y1,y2]=span(1);
          cx=(x1+x2)/2;cy=(y1+y2)/2;
          zoom=Math.min(1,(canvas.clientWidth-110)/Math.max(1,(x2-x1)*scale/zoom),
            (canvas.clientHeight-155)/Math.max(1,(y2-y1)*scale/zoom));
        }
      }
      hint();redraw();
    };
    canvas.onkeydown=e=>{
      const action={Home:fit.onclick,'+':plus.onclick,'=':plus.onclick,'-':minus.onclick,ArrowLeft:()=>cx-=40/scale,ArrowRight:()=>cx+=40/scale,ArrowUp:()=>cy+=40/scale,ArrowDown:()=>cy-=40/scale}[e.key];
      if(action){e.preventDefault();action();redraw()}
    };
    canvas.onpointerdown=e=>{down=[e.clientX,e.clientY,cx,cy];canvas.setPointerCapture(e.pointerId)};
    canvas.onpointermove=e=>{
      if(!down)return;
      cx=down[2]-(e.clientX-down[0])/scale;cy=down[3]+(e.clientY-down[1])/scale;redraw();
    };
    canvas.onpointercancel=()=>down=null;
    canvas.onpointerup=e=>{
      if(down&&distance(down,[e.clientX,e.clientY])<6){
        const d=p=>distance(p,[e.offsetX,e.offsetY]);
        const nearest=marks.slice().sort(([a],[b])=>d(a)-d(b))[0];
        if(nearest&&d(nearest[0])<18)out.innerText=nearest[1];else hint();
      }
      down=null;
    };
  }
  const models=()=>[
    [t('Past clusters','अघिका समूह'),t('Omori puts the most weight near groups of earlier aftershocks.','ओमोरीले अघिका परकम्पका समूह नजिक बढी भार दिन्छ।')],
    [t('Recent & large quakes','हालका ठूला भूकम्प'),t('The ETAS-style model gives larger and more recent earthquakes more influence.','ETAS शैलीले ठूला र हालका घटनालाई बढी महत्त्व दिन्छ।')],
    [t('3D fault stress','३डी भ्रंश तनाव'),t('This model adds stress changes on faults at different depths and angles.','यसले फरक गहिराइ र कोणमा भ्रंशको तनाव परिवर्तन थप्छ।')],
    [t('Rate and state','दर र अवस्था'),t('This tests how a sudden change in stress affects the rate of later earthquakes.','यसले तनावको अचानक परिवर्तनले पछिका भूकम्पको दरमा पार्ने असर जाँच्छ।')],
    [t('Dynamic stress','गतिशील तनाव'),t('This tests whether stronger shaking leaves a temporary effect on nearby faults.','यसले कडा कम्पनको अस्थायी असर नजिकका भ्रंशमा जाँच्छ।')],
    [t('Pore diffusion','तरल प्रसार'),t('This simulates pressure changes spreading through fluid in rock.','यसले चट्टानको तरलमा फैलिने दबाबको परिवर्तन जाँच्छ।')]
  ];
  const root=$('explore');
  const none=()=>t('No M4.5+ event recorded','४.५ वा माथिको घटना छैन');
  let studies,opened=false,index=0,week=1,model=0,compareAll=true,peaks;
  const modelOptions=()=>(peaks?'<option value="-1">'+t('All models','सबै मोडेल')+'</option>':'')+options(choices().map(v=>v[0]));
  const label=s=>t(s.name,s.ne)+' · '+new Date(s.seq[0].date).getUTCFullYear()+' · M'+s.seq[0].m;
  const choices=()=>{
    const list=models(),s=studies[index];
    if(s.dynamic)[list[2],list[4]]=[list[4],list[2]];
    return list.slice(0,s.extra?6:s.dynamic?3:2);
  };
  function weights(i,j){
    const s=studies[index];
    if(i<2)return s.runs[j].models[i+1].grid;
    if(s.dynamic&&i===2)return s.dynamic[j].grid;
    const slot=s.dynamic&&i===4?2:i;
    return s.extra[j].scores[slot-1].grid;
  }
  const miss=(i,j)=>{
    const hit=studies[index].runs[j].targets[0].hit;
    return hit?distance(peak(weights(i,j)),hit.pos):null;
  };
  const options=list=>list.map((s,i)=>`<option value="${i}">${s}</option>`).join('');
  function controls(){
    const {seq,runs}=studies[index];
    $('aCase').value=index;
    $('aModel').innerHTML=modelOptions();
    $('aModel').value=model;
    $('aWeek').innerHTML=options(runs.map(({cut,targets})=>{
      const hit=targets[0].hit;
      return date(seq[0].date+cut*day)+' · '+(hit?'M'+hit.m:none());
    }));
    render();
  }
  let rankedModel=null;
  function render(focus){
    const {seq,runs}=studies[index],main=seq[0],{cut,targets}=runs[week],hit=targets[0].hit;
    root.dataset.multiple=String(compareAll);
    window.Epicentres.close();
    $('allView').hidden=!compareAll;
    if(compareAll){
      $('aModel').value=-1;$('aWeek').value=week;
      $('aBack').disabled=!week;$('aNext').disabled=week===runs.length-1;
      window.Epicentres.show($('allView'),{studies,peaks,index,week,t,km,date,label,credits,rankedModel,terrain:()=>({relief,places}),
        pick:(i,j)=>{
          index=i;week=j;controls();
          $('aCase').focus({preventScroll:true});$('labBody').scrollIntoView({block:'start'});
        }});
      rankedModel=null;
      return;
    }
    const grid=weights(model,week),apart=miss(model,week),start=main.date+cut*day;
    $('aModel').value=model;$('aWeek').value=week;
    map($('aGeo'),main,grid,hit,seq.filter(e=>e.t<cut));
    const gap=hit?`<b>${km(apart)}</b> ${t('apart','फरक')}`:`<strong>${none()}</strong>`;
    $('aInfo').innerHTML=`<div class="aEyebrow">${t('Distance from the epicentre','अधिकेन्द्रबाट दूरी')}</div>
      <div class="aGap">${gap}</div>
      <p>${hit?t('The dashed line joins the model’s top location to the first recorded M4.5+ earthquake that week.','टुटेको रेखाले मोडेलको शीर्ष स्थान र साताको पहिलो ४.५ वा माथिको भूकम्प जोड्छ।'):t('There is no recorded location to compare this week. A missing distance does not mean zero error.','यो साता तुलना गर्ने स्थान छैन। दूरी नभएको अर्थ शून्य त्रुटि होइन।')}</p>
      <div class="aFact"><span class="aqua">◆</span> <b>${choices()[model][0]}</b><p>${choices()[model][1]}</p></div>
      ${hit?`<div class="aFact"><span class="orange">●</span> <b>${t('Recorded','वास्तविक')} · ${date(hit.date,true)}</b>
        <p>${t('Magnitude','म्याग्निच्युड')} ${hit.m} · ${km(hit.z)} ${t('deep','गहिरो')}</p>
        <a href="https://earthquake.usgs.gov/earthquakes/eventpage/${hit.id}" target="_blank" rel="noopener">${t('USGS event record','USGS विवरण')} ↗</a></div>`:''}`;
    const misses=runs.map((_,i)=>miss(model,i)),max=Math.max(1,...misses.filter(Number.isFinite));
    $('aDates').textContent=date(start,true)+' – '+date(start+7*day,true)+' UTC';
    const text=(i)=>date(main.date+runs[i].cut*day,true)+' · '+(misses[i]===null?none():km(misses[i]));
    $('aBars').innerHTML=misses.map((v,i)=>`<button aria-label="${text(i)}" aria-pressed="${week===i}" title="${text(i)}">
      <span>${v===null?'–':Math.round(v)}</span><i style="height:${v===null?0:Math.max(2,Math.round(64*v/max))}px"></i><small>${runs[i].cut}</small></button>`).join('');
    [...$('aBars').children].forEach((b,i)=>{
      b.onclick=()=>{week=i;render('aBars')};
      b.onpointerenter=b.onfocus=()=>$('aPeek').textContent=text(i);
      b.onpointerleave=b.onblur=()=>$('aPeek').textContent=text(week);
    });
    $('aPeek').textContent=text(week);
    $('aBack').disabled=!week;$('aNext').disabled=week===runs.length-1;
    ranks(hit);
    if(focus)$(focus).querySelector('[aria-pressed=true]').focus({preventScroll:true});
  }
  function ranks(hit){
    const differences=choices().map((_,i)=>miss(i,week));
    const top=Math.max(1,...differences.filter(Number.isFinite));
    $('aRanks').innerHTML=choices().map(([name],i)=>`<button aria-pressed="${model===i}"><span>${name}</span><i><em style="width:${100*(differences[i]||0)/top}%"></em></i>
      <b>${hit?km(differences[i]):'–'}</b></button>`).join('');
    [...$('aRanks').children].forEach((b,i)=>b.onclick=()=>{model=i;render('aRanks')});
    $('aNote').textContent=hit?t('Select a model to see its location above. Shorter bars are closer for this week only.','माथि हेर्न मोडेल छान्नुहोस्। छोटो धर्का यो सातामा नजिक छ।'):none();
  }
  function layout(){
    window.Epicentres.close();
    root.innerHTML=`<div class="aControls">
      <label>${t('Earthquake','भूकम्प')}<select id="aCase">${options(studies.map(label))}</select></label>
      <label>${t('Location model','स्थान मोडेल')}<select id="aModel"></select></label>
      <label>${t('Week starting (UTC)','साता सुरु (UTC)')}<select id="aWeek"></select></label>
      <div><button id="aBack" aria-label="${t('Previous week','अघिल्लो साता')}">←</button><button id="aNext" aria-label="${t('Next week','अर्को साता')}">→</button></div></div>
      <div id="allView" hidden></div>
      ${peaks?'':'<p role="alert">'+t('The full comparison could not load. Showing individual models.','तुलना खुलेन। अलग मोडेल देखाइँदै छ।')+'</p>'}
      <div class="aFrame"><div id="aGeo"></div><div id="aInfo" aria-live="polite"></div></div>
      <div class="aUnder"><span>${t('Drag to move. Tap a marker for details.','सार्न तान्नुहोस्। विवरणका लागि चिह्न छुनुहोस्।')}</span>${credits()}</div>
      <div class="aCharts">
        <section><h2>${t('How close was each week?','हरेक साता कति नजिक थियो?')}</h2>
        <p>${t('Choose a bar. Height shows distance in km. A dash means no M4.5+ event.','धर्का छान्नुहोस्। उचाइ किमिमा दूरी हो। ड्यासले ४.५ वा माथिको घटना छैन जनाउँछ।')}</p>
        <div id="aBars"></div><div class="aAxis">${t('Days after the main earthquake','मुख्य भूकम्पपछिका दिन')}</div><output id="aPeek"></output><button class="aReturn">${t('See this week on the map','यो साता नक्सामा हेर्नुहोस्')} ↑</button></section>
        <section><h2>${t('Compare models','मोडेल तुलना')}</h2><div id="aDates"></div><div id="aRanks"></div><p id="aNote"></p><button class="aReturn">${t('See this model on the map','यो मोडेल नक्सामा हेर्नुहोस्')} ↑</button></section>
      </div>
      <details class="aGuide"><summary>${t('What do the map and numbers mean?','नक्सा र अङ्कको अर्थ के हो?')}</summary>
      <p>${t('An epicentre is the point on the surface directly above where a quake begins. Magnitude (M) describes its size. Depth is how far below the surface it began.','अधिकेन्द्र भूकम्प सुरु भएको स्थानको ठीक माथि सतहको बिन्दु हो। म्याग्निच्युडले आकार र गहिराइले सतहमुनिको दूरी देखाउँछ।')}</p>
      <p>${t('We start seven days after the main earthquake and replay 11 weeks within 250 km. Each week ends at the start of the next one. We compare the highest-weight point on a 10 km grid with the first event of magnitude 4.5 or larger. Nearby earthquakes can be unrelated.','मुख्य भूकम्पको सात दिनपछि २५० किमिभित्र ११ साताको परीक्षण गर्छौँ। हरेक साता अर्को साता सुरु हुँदा सकिन्छ। १० किमि ग्रिडको सर्वाधिक भार हुने बिन्दु र पहिलो ४.५ वा ठूलो घटनाको स्थान तुलना गर्छौँ। नजिकका भूकम्प असम्बन्धित पनि हुन सक्छन्।')}</p>
      <p>${t('These historical replays use revised records. Dynamic stress uses the mainshock ShakeMap. Four sequences also include the other stress models. The Dingri comparison excludes one event inside Nepal. A close match in one week cannot establish forecasting skill.','ऐतिहासिक परीक्षणमा संशोधित अभिलेख प्रयोग हुन्छ। चार शृङ्खलामा थप तनाव मोडेल उपलब्ध हुन्छन्। दिङ्ग्रीमा नेपालभित्रको एक घटना हटाइएको छ। एक साताको नतिजाले भविष्यवाणी गर्ने क्षमता प्रमाणित गर्दैन।')}</p>
      <a href="#triggering">${t('Explore the triggering models','उत्तेजन मोडेल हेर्नुहोस्')} →</a></details>`;
    root.querySelectorAll('.aReturn').forEach(button=>button.onclick=()=>{
      $('aGeo').querySelector('canvas').focus({preventScroll:true});
      $('aGeo').scrollIntoView({block:'center'});
    });
    $('aCase').onchange=e=>{
      index=+e.target.value;
      week=Math.max(0,studies[index].runs.findIndex(r=>r.targets[0].hit));
      if(model>=choices().length)model=0;
      controls();
    };
    $('aWeek').onchange=e=>{week=+e.target.value;render()};
    $('aModel').onchange=e=>{compareAll=e.target.value==='-1';if(!compareAll)model=+e.target.value;render()};
    $('aBack').onclick=()=>{week--;render()};
    $('aNext').onclick=()=>{week++;render()};
    controls();
  }
  async function more(sets){
    let worker;
    function stop(){worker?.terminate()}
    try{
      const history=await read('receivers'),shakes=studies.map(s=>s.shake);
      if(shakes.some(s=>!s))return;
      worker=new Worker('assets/js/triggering.js');
      worker.onerror=stop;
      let done=0;
      worker.onmessage=({data})=>{
        const study=studies.find(s=>s.seq[0].id===data.id);
        study.extra=data.weeks;
        if(study===studies[index]){
          $('aModel').innerHTML=modelOptions();
          $('aModel').value=compareAll?-1:model;
          if(!compareAll)ranks(study.runs[week].targets[0].hit);
        }
        if(++done===sets.length)stop();
      };
      worker.postMessage({sets,history,shakes});
    }catch{stop()}
  }
  function rank(){
    const target=$('rankings'),panel=$('dynamic');
    if(!peaks){
      target.innerHTML='<button>'+t('Reload the model archive','मोडेल अभिलेख फेरि खोल्नुहोस्')+'</button>';
      target.firstChild.onclick=()=>location.reload();
      panel.innerHTML=target.innerHTML;
      panel.firstChild.onclick=target.firstChild.onclick;
      return;
    }
    const shared={studies,peaks,t,km,date,label,cells:T.cells,catalog:window.Epicentres.catalog,
      open:(i,j,k)=>{
        index=i;week=j;compareAll=true;rankedModel=k;
        // Wait for the workbench to reveal the map before fitting its bounds.
        window.addEventListener('hashchange',controls,{once:true});
        location.hash='explore';
      }};
    window.ModelRankings.mount(target,shared);
    if(studies.every(s=>s.dynamic))window.DynamicStudy.mount(panel,shared);
    else{
      panel.innerHTML='<button>'+t('Reload the ShakeMap archive','कम्पन अभिलेख फेरि खोल्नुहोस्')+'</button>';
      panel.firstChild.onclick=()=>location.reload();
    }
  }
  async function start(){
    if(opened)return;
    opened=true;
    root.innerHTML='<p role="status">'+t('Opening the earthquake archive…','भूकम्प अभिलेख खोल्दै…')+'</p>';
    try{
      const [sets,other,locations,shakes]=await Promise.all([read('ruptures'),read('nepal-replays'),read('atlas-peaks').catch(()=>null),read('triggering').catch(()=>[])]);
      const names=[['Kashmir','कश्मीर'],['Dingri','दिङ्ग्री'],['Gorkha','गोरखा'],['Chamoli','चमोली']];
      studies=[...[2,0,1,3].map(i=>({rows:sets[i].rows,name:names[i][0],ne:names[i][1]})),...other.sequences].map(({rows,name,ne})=>{
        const seq=T.catalogue(rows.filter(r=>r[0]!=='us6000pvwf'),rows[0][0]);
        const runs=T.weeks(seq),shake=shakes.find(g=>g.id===seq[0].id);
        const dynamic=shake&&runs.map(w=>window.TriggerLab.dynamic(seq[0],w,shake));
        return {name,ne,seq,runs,shake,dynamic,added:!sets.some(g=>g.id===seq[0].id)};
      });
      peaks=window.Epicentres.valid(studies,locations)?locations:null;
      compareAll=!!peaks;
      layout();rank();more(sets);
    }catch{
      opened=false;
      rank();
      root.innerHTML=`<button>${t('Retry loading the archive','अभिलेख फेरि खोल्नुहोस्')}</button>`;
      root.firstChild.onclick=start;
    }
  }
  document.addEventListener('eq:langchange',()=>{if(studies){layout();rank()}});
  // Each research plot retains its native depth, probe and layer controls.
  function compare(id,main,grid,hit){
    const plot=$(id).closest('.rPlot,.trialMap');
    if(!plot)return;
    plot.querySelector('.aSwitch')?.remove();
    plot.classList.remove('geoOpen');
    if(!grid)return;
    const box=document.createElement('div');
    box.className='aSwitch';
    box.innerHTML=`<button aria-expanded="false"></button><div hidden><div class="aInset"></div><p></p>${credits()}</div>`;
    plot.prepend(box);
    const [button,panel]=box.children;
    const title=t('See this result on a 2D map','यो नतिजा २डी नक्सामा हेर्नुहोस्');
    button.textContent=title;
    button.onclick=()=>{
      const on=panel.hidden;
      panel.hidden=!on;button.setAttribute('aria-expanded',on);
      button.textContent=on?t('← Back to study layers','← अध्ययनको तहमा फर्कनुहोस्'):title;
      plot.classList.toggle('geoOpen',on);
      if(on){
        map(panel.firstChild,main,grid,hit);
        panel.querySelector('p').textContent=hit?km(distance(peak(grid),hit.pos))+t(' between estimate and recorded epicentre',' अनुमान र वास्तविक अधिकेन्द्रबीच'):t('No qualifying event this week','यो सातामा योग्य घटना छैन');
      }
    };
  }
  // One slider for a chart or an entire group of aligned traces.
  function probe(host,n,format,x1,x2){
    const svg=host.matches('svg')?host:host.querySelector('svg');
    if(!svg||!n)return;
    const anchor=host.matches('svg')?host.parentElement:host;
    const wrap=document.createElement('div');
    wrap.className='aProbe';
    wrap.innerHTML=`<input type="range" min="0" max="${n-1}" value="0" aria-label="${t('Inspect data points','तथ्याङ्क हेर्नुहोस्')}"><output></output>`;
    if(anchor===host)anchor.append(wrap);else svg.after(wrap);
    const slider=wrap.firstChild;
    const cursors=[...(host.matches('svg')?[host]:host.querySelectorAll('svg'))].map(s=>{
      const l=document.createElementNS(s.namespaceURI,'line');
      l.setAttribute('y1',0);l.setAttribute('y2',s.viewBox.baseVal.height-(s.dataset.rotation?20:0));
      l.setAttribute('stroke','var(--ink)');l.setAttribute('opacity','.7');l.setAttribute('stroke-dasharray','3 2');
      s.append(l);
      const point=e=>{
        const rect=s.getBoundingClientRect();
        const x=(e.clientX-rect.left)*s.viewBox.baseVal.width/rect.width;
        slider.value=Math.round((n-1)*(x-x1)/(x2-x1));update();
      };
      s.onpointermove=e=>{if(e.pointerType==='mouse')point(e)};
      s.onclick=point;
      return l;
    });
    function update(){
      const i=+slider.value,x=x1+i*(x2-x1)/Math.max(1,n-1);
      for(const l of cursors){l.setAttribute('x1',x);l.setAttribute('x2',x)}
      wrap.lastChild.textContent=format(i);slider.setAttribute('aria-valuetext',format(i));
    }
    slider.oninput=update;update();
  }
  function inspect(svg){
    const points=[...svg.querySelectorAll('circle title, polygon title')].map(q=>q.parentNode);
    const box=svg.parentElement;
    box.querySelector('.aMark')?.remove();
    if(!points.length)return;
    const view=document.createElement('div');view.className='aMark';
    view.innerHTML=`<label>${t('Inspect a point','बिन्दु हेर्नुहोस्')} <input type="range" min="0" max="${points.length-1}" value="0"></label><output></output>`;
    box.append(view);
    const slider=view.querySelector('input');
    let previous;
    function update(i){
      previous?.classList.remove('aSelected');
      previous=points[i];previous.classList.add('aSelected');
      slider.value=i;view.lastChild.textContent=previous.querySelector('title').textContent;
      slider.setAttribute('aria-valuetext',view.lastChild.textContent);
    }
    points.forEach((p,i)=>{p.onclick=p.onpointerenter=()=>update(i)});
    slider.oninput=()=>update(+slider.value);update(0);
  }
  function graph(table){
    const scroll=table.closest('.labScroll');
    if(!scroll||!table.tHead?.rows.length||!table.tBodies.length)return;
    const names=[...table.tHead.rows[0].cells].map(c=>c.textContent.trim());
    const rows=[...table.tBodies[0].rows].filter(r=>r.cells.length===names.length);
    const number=s=>{
      const raw=s.trim().replace(/[०-९]/g,d=>'०१२३४५६७८९'.indexOf(d)).replace(/−/g,'-');
      return /^[+-]?\d+(?:\.\d+)?(?:\s*(?:%|km|किमि|cm\/s²|mww|mw|mb|ms|mwc|mwb))?$/i.test(raw)?parseFloat(raw):null;
    };
    const columns=names.map((name,i)=>({name,i,values:rows.map(r=>number(r.cells[i].textContent))}))
      .filter(({i,values})=>i&&values.filter(Number.isFinite).length>=2);
    const old=scroll.previousElementSibling?.classList.contains('aTable')?scroll.previousElementSibling:null;
    const active=old?.querySelector('select')?.selectedIndex;
    old?.remove();
    if(!columns.length)return;
    const block=document.createElement('div');block.className='aTable';
    const label=document.createElement('label');
    label.textContent=t('Chart a column','स्तम्भको चित्र');
    const select=document.createElement('select');
    select.add(new Option(t('Choose a measure','मापन छान्नुहोस्'),''));
    columns.forEach(({name},j)=>select.add(new Option(name,String(j+1))));
    label.append(select);block.append(label);
    scroll.before(block);
    select.onchange=()=>{
      block.querySelector('.aValues')?.remove();
      if(!select.value)return;
      const {i,values}=columns[+select.value-1];
      const max=Math.max(.00001,...values.map(Math.abs)),negative=values.some(v=>v<0);
      const chart=document.createElement('div');chart.className='aValues';block.append(chart);
      rows.forEach((row,j)=>{
        const v=values[j],bar=document.createElement('button');
        bar.innerHTML='<span></span><i><em></em></i><strong></strong>';
        bar.firstChild.textContent=row.cells[0].textContent;
        bar.lastChild.textContent=row.cells[i].textContent;
        const size=Math.abs(v)/max*(negative?50:100),fill=bar.querySelector('em');
        fill.style.width=size+'%';
        if(negative){fill.style.marginLeft=(v<0?50-size:50)+'%';if(v<0)fill.style.background='var(--orange)'}
        bar.onclick=()=>{
          for(const r of rows)r.classList.toggle('aRow',r===row);
          scroll.scrollTop=row.offsetTop-rows[0].offsetTop;
          row.scrollIntoView({block:'nearest'});
        };
        chart.append(bar);
      });
    };
    if(active>0&&active<=columns.length){select.selectedIndex=active;select.onchange()}
  }
  function enhance(nodes){
    const tables=new Set(),maps=new Set();
    for(const {target,addedNodes} of nodes){
      if(!target.isConnected)continue;
      if(target.matches('tbody'))tables.add(target.closest('table'));
      if(target.id==='faultMesh')maps.add(target);
      for(const el of addedNodes){
        if(el.nodeType!==1||!el.isConnected)continue;
        const find=q=>el.matches(q)?[el]:el.querySelectorAll(q);
        for(const v of find('table'))tables.add(v);
        for(const svg of find('#epicentres svg, #faultMesh'))maps.add(svg);
        for(const s of find('svg[data-rotation]')){
          const rows=JSON.parse(s.dataset.rotation);
          probe(s,rows.length,i=>{
            const [stamp,obs,base,plus]=rows[i];
            return (stamp>1000?stamp:t('Day ','दिन ')+stamp)+' · '+t('Recorded ','वास्तविक ')+obs+' · '+t('Base ','आधार ')+base.toFixed(3)+' · '+t('With rotation ','घूर्णनसहित ')+plus.toFixed(3);
          },12,328);
        }
      }
    }
    for(const m of maps)inspect(m);
    for(const table of tables)if(table)graph(table);
    for(const {removedNodes} of nodes)for(const el of removedNodes){
      if(el.nodeType!==1)continue;
      for(const c of el.querySelectorAll('.aMap canvas'))resize.unobserve(c);
    }
  }
  new MutationObserver(enhance).observe($('labWorkspace'),{childList:true,subtree:true});
  window.LabAtlas={start,compare,probe,map,credits};
})();
