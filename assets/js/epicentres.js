/* Shared 2D view of archive location estimates. */
(()=>{
  'use strict';
  const {cells}=window.GorkhaTrials;
  const $=id=>document.getElementById(id);
  // Stable colour identity across sequences. Letters refer to locations in one replay.
  const catalog={
    omori:['#35dbe3','Past clusters','अघिका समूह'],
    etas:['#fd77ba','Recent & large quakes','हालका ठूला भूकम्प'],
    strain:['#b5a4ff','Tectonic strain','विवर्तनिक विकृति'],
    geometry:['#7ce09a','Fault geometry','भ्रंशको बनावट'],
    joint:['#fb815f','Strain + geometry','विकृति र बनावट'],
    gps:['#679afa','Daily GPS','दैनिक GPS'],
    locking:['#e091ff','Slip deficit','स्लिप घाटा'],
    depth:['#dbdf66','Fault depth','भ्रंश गहिराइ'],
    coulomb:['#ff737e','Coulomb transfer','कुलम्ब तनाव'],
    water:['#94d3ff','Water load','पानीको भार'],
    combined:['#0cd6a4','Combined loading','संयुक्त भार'],
    velocity_scenario:['#efab71','Combined · GPS proxy','संयुक्त · GPS अनुमान'],
    point:['#cb91ba','Point source','बिन्दु स्रोत'],
    uniform:['#ff8d38','Uniform slip','समान चिप्लाइ'],
    finite_center:['#57b9a8','Finite rupture · 10 km','भ्रंश सतह · १० किमि'],
    finite:['#f4aabd','Finite rupture · 5 km','भ्रंश सतह · ५ किमि'],
    fixed10:['#9fbc74','Fixed fault · 10 km','स्थिर भ्रंश · १० किमि'],
    variable10:['#9b87ff','Variable fault · 10 km','परिवर्तनशील भ्रंश · १० किमि'],
    fixed3d:['#49baff','Fixed 3D stress','स्थिर ३डी तनाव'],
    variable3d:['#d5eaff','Variable 3D stress','परिवर्तनशील ३डी तनाव'],
    rate:['#cfef76','Rate and state','दर र अवस्था'],
    dynamic:['#f269f0','Dynamic stress','गतिशील तनाव'],
    diffusion:['#969cf5','Pore diffusion','तरल प्रसार']
  };
  const valid=(studies,peaks)=>studies.every(({seq,runs})=>runs.every((r,j)=>{
    const w=peaks?.[seq[0].id]?.[j];
    return w?.cut===r.cut&&w.hit===(r.targets[0].hit?.id??null)&&w.points?.omori!=null&&
      Object.entries(w.points).every(([k,i])=>Object.hasOwn(catalog,k)&&Number.isInteger(i)&&!!cells[i]);
  }));
  const colour=k=>catalog[k][0];
  function locations(points,hit){
    const byCell=new Map();
    for(const [key,i] of Object.entries(points)){
      const pos=cells[i],error=hit?Math.hypot(pos[0]-hit.pos[0],pos[1]-hit.pos[1]):null;
      if(!byCell.has(i))byCell.set(i,{pos,error,keys:[]});
      byCell.get(i).keys.push(key);
    }
    const groups=[...byCell.values()].sort((a,b)=>a.error-b.error);
    return groups.map((g,i)=>({...g,letter:String.fromCharCode(65+i),
      best:!!hit&&Math.abs(g.error-groups[0].error)<1e-7,
      ring:g.keys.length===1?colour(g.keys[0]):'conic-gradient('+g.keys.map((k,j)=>`${colour(k)} ${100*j/g.keys.length}% ${100*(j+1)/g.keys.length}%`).join(',')+')'}));
  }
  let cleanup;
  function close(){cleanup?.();cleanup=null}
  let tileMode=false,roads=true;
  function show(root,api){
    const {studies,peaks,index,week,t,km,date,label,credits,pick}=api;
    const {seq,runs}=studies[index],main=seq[0],hit=runs[week].targets[0].hit;
    const row=peaks[main.id][week],groups=locations(row.points,hit);
    const winners=groups.filter(g=>g.best).flatMap(g=>g.keys);
    const name=k=>t(catalog[k][1],catalog[k][2]);
    const title=keys=>keys.length===1?name(keys[0]):keys.length+t(' models tied',' मोडेल बराबर');
    const none=t('No recorded M4.5+ event','४.५ वा माथिको घटना छैन');
    const short=g=>g.keys.length===1?name(g.keys[0]):g.keys.length+t(' models',' मोडेल');
    const actual=hit?t('Recorded','वास्तविक')+' M'+hit.m.toFixed(1):none;
    const total=Object.keys(row.points).length;
    const colorName=k=>`<span class="mcName"><i style="background:${colour(k)}"></i>${name(k)}</span>`;
    const badge=g=>`<span class="mcBadge" style="--ring:${g.ring}"><span>${g.letter}</span></span>`;
    const east=111.2*Math.cos(main.lat*Math.PI/180);
    const ll=([x,y])=>[main.lat+y/111.2,main.lon+x/east];
    const coords=pos=>ll(pos).map((v,i)=>v.toFixed(3)+(i?'° E':'° N')).join(' · ');
    const actualLink=hit?`<a href="https://earthquake.usgs.gov/earthquakes/eventpage/${hit.id}" target="_blank" rel="noopener">★ ${actual} · ${date(hit.date,true)} ↗</a>`:none;
    const compare=hit?t('Closest to the epicentre','अधिकेन्द्रको सबैभन्दा नजिक'):t('Locations only','स्थानहरू मात्र');
    const count=total+t(' models',' मोडेल')+' · '+groups.length+t(' locations',' स्थान');
    const street=window.L&&window.EQ_BASEMAP?.()&&
      !!new URL(window.EQ_BASEMAP(),location.href).searchParams.get('key');
    root.innerHTML=`<div class="mcShell">
      <div class="mcMain">
        <div class="mcHead"><span>${actualLink}</span><span>${count}</span></div>
        <div id="mcScene">
          <div id="mcBase" aria-label="${t('Interactive epicentre map','अधिकेन्द्रको नक्सा')}"></div>
          <canvas id="mcSurface" aria-hidden="true"></canvas>
          <div id="mcPins">${groups.map(g=>`<button aria-label="${g.letter} · ${short(g)}${hit?' · '+km(g.error):''}" title="${g.keys.map(name).join(', ')}">${badge(g)}</button>`).join('')}
          ${hit?`<button class="mcStar" aria-label="${actual}" title="${coords(hit.pos)}">★</button><span id="mcActual">${actual}</span>`:''}</div>
          <div class="mcActions"><button id="mcFit">${t('Fit all','सबै हेर्नुहोस्')}</button>
          <button id="mcRoads" aria-pressed="${roads}">${t('Roads','सडक')}</button>
          ${street?`<button id="mcTiles">${t('Streets','सडक')}</button>`:''}</div>
          <div class="mcZoom"><button aria-label="${t('Zoom in','ठूलो बनाउनुहोस्')}">+</button><button aria-label="${t('Zoom out','सानो बनाउनुहोस्')}">−</button><button aria-label="${t('Expand map','नक्सा फैलाउनुहोस्')}">⛶</button></div>
          <span id="mcScale"></span>
          <div id="mcPanel"><b>${actualLink}</b><div id="mcFocus"></div></div>
        </div>
        <div class="mcRead" id="mcRead" aria-live="polite"></div>
      </div>
      <section class="mcSide">
        <div class="mcWinner" aria-live="polite">
          <span>${compare}</span>
          <h2>${hit&&winners.length===2?winners.map(name).join(' + '):hit?title(winners):t('No distance to rank','तुलना गर्ने दूरी छैन')}</h2>
          ${hit?`<strong>${km(groups[0].error)}</strong> <small>${t('away','टाढा')}</small>`:''}
        </div>
        <a class="rkLink" href="#rankings">${t('Compare across all events','सबै घटनामा तुलना गर्नुहोस्')} →</a>
        <div class="mcOrder">${hit?t('Nearest first','नजिकदेखि टाढा'):t('Model locations','मोडेलका स्थान')}<span>${t('Select a row','पङ्क्ति छान्नुहोस्')}</span></div>
        <div id="mcList">${groups.map(g=>`<button aria-pressed="false">${badge(g)}<span>${short(g)}</span><b>${hit?km(g.error):'—'}</b></button>`).join('')}</div>
      </section>
    </div>
    <div class="mcFoot"><span>${t('Each letter is one location. A multicolour ring means models agree. Tap it to see their names.','हरेक अक्षर एउटा स्थान हो। धेरै रङ भएको घेरामा धेरै मोडेलको स्थान एउटै छ। नाम हेर्न छुनुहोस्।')}</span>${credits().replace('</details>','<p>'+t('Pale lines show simplified regional roads from Natural Earth. These lines are for orientation only.','हल्का रेखा न्याचुरल अर्थका सरलीकृत सडक हुन्। यी स्थान चिन्न मात्र हुन्।')+'</p></details>')}</div>
    <section class="mcKeys"><div class="mcTitle"><h2>${t('Which models landed together?','कुन मोडेल एउटै स्थानमा परे?')}</h2><span>${t('Pick a group to highlight it on the map.','नक्सामा हेर्न समूह छान्नुहोस्।')}</span></div>
      <div id="mcGroups">${groups.map(g=>`<button>${badge(g)}<span>${g.keys.map(colorName).join('')}</span><b>${hit?km(g.error):'—'}</b></button>`).join('')}</div>
    </section>
    <section class="mcHistory"><div class="mcTitle"><h2>${t('Closest models by recorded earthquake','रेकर्ड भएका भूकम्पअनुसार नजिकका मोडेल')}</h2>
    <select id="mcFilter" aria-label="${t('Filter results','नतिजा छान्नुहोस्')}"><option>${t('All sequences','सबै शृङ्खला')}</option><option>${label(studies[index])}</option></select></div>
    <p>${t('Select a row to replay the first M4.5+ earthquake recorded in that test week. Weeks without one have no distance score.','परीक्षण साताको पहिलो ४.५ वा ठूलो भूकम्प हेर्न पङ्क्ति छान्नुहोस्। घटना नभएको साताको दूरी गणना हुँदैन।')}</p>
    <div id="mcArchive"></div></section>
    <details class="aGuide"><summary>${t('How to read these results','नतिजा कसरी पढ्ने')}</summary>
    <p>${t('We replay 11 weeks starting seven days after each main earthquake, using a 250 km study radius. The gold star is the recorded epicentre of the first qualifying event in that week. The main earthquake gives the sequence its name.','मुख्य भूकम्पको सात दिनपछि २५० किमि क्षेत्रभित्रका ११ साताको परीक्षण हुन्छ। सुनौलो ताराले त्यस साताको पहिलो योग्य भूकम्पको अधिकेन्द्र देखाउँछ। शृङ्खलाको नाम मुख्य भूकम्पबाट लिइएको हो।')}</p>
    <p>${t('Letters point to the highest-weight cell of each model on the Lab’s 10 km grid. A thin line connects a displaced label to its exact dot. We rank straight-line distances on that grid before rounding. Ties share first place. Select an individual model above to explore the original shading and earlier earthquakes where available.','अक्षरले १० किमि ग्रिडमा मोडेलको सबैभन्दा बढी भार भएको बिन्दु जनाउँछ। सरेको अक्षर र बिन्दु मसिनो रेखाले जोडिन्छ। दूरीको क्रम पूरा मानबाट लिन्छौँ। बराबर दूरी भए दुवै पहिलो हुन्छन्। अलग मोडेल छानेर थप तह हेर्नुहोस्।')}</p>
    <p>${t('We use the default study settings and keep only models with a location for the same event and time window. GPS and water-only models require data. Combined loading uses available inputs. GPS proxy and Chamoli rupture geometry are scenarios. Controls, repeated baselines and models of counts alone are excluded. The Dingri replay excludes one event inside Nepal.','हामी उही समय र घटनाका लागि स्थान दिने मूल मोडेल तुलना गर्छौँ। GPS र पानीका लागि तथ्याङ्क चाहिन्छ। संयुक्त भारमा उपलब्ध तथ्याङ्क प्रयोग हुन्छ। GPS अनुमान र चमोलीको आकार परिकल्पना हुन्। नियन्त्रण, दोहोरिएका र सङ्ख्या मात्र दिने मोडेल हटाइएका छन्। दिङ्ग्रीमा नेपालभित्रको एउटा घटना हटाइएको छ।')}</p>
    <p>${t('This is a historical comparison using revised records. A close match in one week does not establish forecasting skill.','यो संशोधित अभिलेखको ऐतिहासिक तुलना हो। एक साताको नतिजाले भविष्यवाणी गर्ने क्षमता प्रमाणित गर्दैन।')}</p></details>`;
    const pins=[...$('mcPins').querySelectorAll('button')],rows=[...$('mcList').children],keys=[...$('mcGroups').children];
    const selected=groups.findIndex(g=>g.keys.includes(api.rankedModel));
    let active=selected>=0?selected:hit?0:-1;
    function select(i,from){
      active=i;
      for(const [j,g] of groups.entries()){
        for(const el of [rows[j],keys[j],pins[j]])el.setAttribute('aria-pressed',String(i===j));
      }
      const g=groups[i];
      $('mcRead').innerHTML=g?`<b>${g.letter} · ${short(g)} ${hit?' · '+km(g.error):''}</b> <span>${coords(g.pos)}</span>`:
        hit?`<b>★ ${actual} · ${km(hit.z)} ${t('deep','गहिरो')}</b> <span>${coords(hit.pos)}</span>`:none;
      if(g?.keys.length>1)$('mcRead').innerHTML+=`<div>${g.keys.map(colorName).join('')}</div>`;
      $('mcFocus').innerHTML=$('mcRead').innerHTML;
      if(from==='group'||(from==='list'&&innerWidth<=850))$('mcScene').scrollIntoView({block:'center'});
      if(from&&g)viewport.reveal(g.pos);
      if(from)viewport.draw();
    }
    groups.forEach((g,i)=>{
      pins[i].onclick=()=>select(i,'pin');
      rows[i].onclick=()=>select(i,'list');
      keys[i].onclick=()=>select(i,'group');
    });
    if(hit)pins.at(-1).onclick=()=>select(-1,'star');
    select(active);
    const viewport=mapView({groups,hit,active:()=>active,pins,ll,street,...api});
    const archive=$('mcArchive');
    function list(){
      archive.replaceChildren();
      studies.forEach((s,i)=>{
        if($('mcFilter').selectedIndex&&i!==index)return;
        const windows=peaks[s.seq[0].id];
        const h=document.createElement('h3');
        h.textContent=label(s);archive.append(h);
        if(!windows.some(w=>w.hit))h.append(' · '+none);
        windows.forEach(({points},j)=>{
          const e=s.runs[j].targets[0].hit;
          if(!e)return;
          const a=locations(points,e),best=a.filter(g=>g.best).flatMap(g=>g.keys);
          const b=document.createElement('button');
          b.setAttribute('aria-pressed',String(i===index&&j===week));
          b.innerHTML=`<span>${date(e.date,true)} · M${e.m}</span><span>${best.map(colorName).join('')}</span><b>${km(a[0].error)} ↗</b>`;
          b.onclick=()=>pick(i,j);archive.append(b);
        });
      });
    }
    $('mcFilter').onchange=list;list();
    cleanup=viewport.close;
  }
  function mapView({groups,hit,active,pins,ll,street,terrain,t}){
    const base=$('mcBase'),box=$('mcScene'),canvas=$('mcSurface'),ctx=canvas.getContext('2d');
    const coords=groups.map(g=>ll(g.pos));
    if(hit)coords.push(ll(hit.pos));
    const L=window.L;
    const map=L&&L.map(base,{zoomControl:false,attributionControl:false,zoomSnap:.1,scrollWheelZoom:false,
      minZoom:5,maxZoom:12,zoomAnimation:false,fadeAnimation:false,keyboard:true,maxBounds:[[21,67],[41,95]]});
    let layer,frame,center=[0,0],unit=1,w=0,h=0;
    const bounds=L&&L.latLngBounds(coords);
    const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
    const project=([lat,lon])=>{
      if(map){const p=map.latLngToContainerPoint([lat,lon]);return [p.x,p.y]}
      return [w/2+(lon-center[1])*unit*.88,h/2-(lat-center[0])*unit];
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;draw()})};
    if(map)map.on('move zoom',schedule);
    function fit(){
      if(!box.clientWidth)return;
      w=box.clientWidth;h=box.clientHeight;
      if(map){
        map.invalidateSize({pan:false});
        map.fitBounds(bounds,{paddingTopLeft:[44,86],paddingBottomRight:[67,box.classList.contains('mcWide')?155:65],maxZoom:9.1,animate:false});
      }else{
        const spans=[0,1].map(i=>[Math.min(...coords.map(p=>p[i])),Math.max(...coords.map(p=>p[i]))]);
        center=spans.map(([a,b])=>(a+b)/2);
        unit=Math.min((w-128)/(.88*Math.max(.6,spans[1][1]-spans[1][0])),(h-155)/Math.max(.6,spans[0][1]-spans[0][0]));
      }
      schedule();
    }
    const line=(a,b,color,width=1.5,dash=[])=>{
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.setLineDash(dash);
      ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([]);
    };
    function circle([x,y],r,color){
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    }
    function background(){
      const {relief,places}=terrain();
      ctx.fillStyle='#162b37';ctx.fillRect(0,0,w,h);
      if(relief){
        // Reproject latitude strips from the bundled elevation raster into map pixels.
        const {west,north,east,south,img}=relief;
        const x=project([north,west])[0],width=project([north,east])[0]-x;
        for(let i=0;i<128;i++){
          const top=project([north+(south-north)*i/128,west])[1];
          const bottom=project([north+(south-north)*(i+1)/128,west])[1];
          if(bottom<0||top>h||bottom<=top)continue;
          ctx.drawImage(img,0,i*img.height/128,img.width,img.height/128,x,top,width,bottom-top+.5);
        }
      }
      for(const key of roads?['roads','rivers','borders']:['rivers','borders']){
        ctx.beginPath();
        for(const points of places?.[key]||[]){
          const p=points.map(([lon,lat])=>project([lat,lon]));
          if(p.every(v=>v[0]<0)||p.every(v=>v[0]>w)||p.every(v=>v[1]<0)||p.every(v=>v[1]>h))continue;
          p.forEach((v,i)=>{if(i)ctx.lineTo(...v);else ctx.moveTo(...v)});
        }
        ctx.setLineDash(key==='borders'?[6,5]:[]);ctx.strokeStyle=key==='roads'?'#d7e2e97a':key==='rivers'?'#70c7f7cd':'#ffedba99';
        ctx.lineWidth=key==='roads'?1:1.4;ctx.stroke();ctx.setLineDash([]);
      }
    }
    function draw(){
      if(!box.clientWidth||!w)return;
      const d=Math.min(2,devicePixelRatio||1);
      if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){
        canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
      }
      ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
      if(!layer)background();
      const pts=coords.map(project),star=hit&&pts.at(-1);
      const boxes=[[0,0,street?225:153,57],[w-60,0,w,150],[0,h-40,w,h]];
      const free=(x,y,r,s)=>x>4&&y>4&&r<w-4&&s<h-4&&!boxes.some(([a,b,c,d])=>x<c&&r>a&&y<d&&s>b);
      const place=(el,x,y)=>{el.style.transform=`translate(${x}px,${y}px) translate(-50%,-50%)`};
      const near=(x,y,r)=>[x-r,y-r,x+r,y+r];
      if(star){
        for(const i of [...groups.keys()].reverse()){
          const color=colour(groups[i].keys[0]),on=active()===i;
          line(pts[i],star,'#08131fa8',on?5:2.8);
          line(pts[i],star,on?color:'#eef6ffc9',on?3:1.4,on?[]:[4,4]);
        }
        place(pins.at(-1),...star);boxes.push(near(...star,21));
      }
      const onScreen=([x,y])=>x>=0&&x<=w&&y>=0&&y<=h;
      if(star){
        const tag=$('mcActual'),[x,y]=star,a=tag.offsetWidth/2;
        tag.style.visibility='hidden';
        if(onScreen(star))for(const [u,v] of [[x,y-39],[x,y+39],[x-a-25,y],[x+a+25,y],[clamp(x,a+9,w-a-9),y-54],[clamp(x,a+9,w-a-9),y+54],[clamp(x,a+9,w-a-9),y-74],[clamp(x,a+9,w-a-9),y+74]]){
          const rect=[u-a-3,v-14,u+a+3,v+14];
          if(free(...rect)&&!pts.some(([m,n])=>Math.abs(m-u)<a+8&&Math.abs(n-v)<21)){place(tag,u,v);tag.style.visibility='visible';boxes.push(rect);break}
        }
      }
      const occupied=pts.slice(0,groups.length).map(p=>near(...p,5));
      const spots=groups.map((g,i)=>{
        const [x,y]=pts[i];
        if(!onScreen(pts[i]))return pts[i];
        for(const r of [0,36,49,62,78,97,122,148,180]){
          for(let j=0;j<(r?24:1);j++){
            const angle=(j%2?-1:1)*Math.ceil(j/2)*Math.PI/12+(star?Math.atan2(y-star[1],x-star[0]):-Math.PI/2);
            const u=Math.round(x+r*Math.cos(angle)),v=Math.round(y+r*Math.sin(angle));
            if(!free(...near(u,v,22)))continue;
            if(occupied.some(([a,b,c,d],k)=>k!==i&&u+19>a&&u-19<c&&v+19>b&&v-19<d))continue;
            boxes.push(near(u,v,22));return [u,v];
          }
        }
        return [x,y];
      });
      groups.forEach((g,i)=>{
        const p=pts[i],at=spots[i],color=colour(g.keys[0]);
        place(pins[i],...at);
        if(Math.hypot(p[0]-at[0],p[1]-at[1])>2){
          line(p,at,'#091929',4);line(p,at,color,1.8);
        }
      });
      groups.forEach((g,i)=>{
        circle(pts[i],5,'#061625');circle(pts[i],3.5,colour(g.keys[0]));
      });
      if(!layer){
        ctx.font='600 12px system-ui';ctx.lineJoin='round';ctx.textBaseline='middle';
        for(const [lon,lat,name] of terrain().places?.towns||[]){
          const [x,y]=project([lat,lon]);if(!onScreen([x,y]))continue;
          const len=ctx.measureText(name).width;
          if(!free(...near(x,y,4)))continue;
          for(const u of [x+7,x-7-len]){
            if(!free(u-4,y-11,u+len+4,y+11))continue;
            boxes.push([u-9,y-16,u+len+10,y+16]);
            circle([x,y],3,'#081825');circle([x,y],2,'white');
            ctx.strokeStyle='#061829';ctx.lineWidth=3;ctx.strokeText(name,u,y);
            ctx.fillStyle='#f4faff';ctx.fillText(name,u,y);break;
          }
        }
      }
      const per=map?map.distance(map.containerPointToLatLng([0,h/2]),map.containerPointToLatLng([100,h/2]))/100000:111.2/unit;
      const km=[.1,.2,.5,1,2,5,10,20,50,100,200,500].filter(v=>v<per*85).pop()||.1;
      $('mcScale').textContent=km+t(' km',' किमि');$('mcScale').style.width=km/per+'px';
    }
    function tiles(){
      if(!street)return;
      if(layer){layer.remove();layer=null}
      if(tileMode){
        layer=L.tileLayer(window.EQ_BASEMAP(),{maxZoom:14}).addTo(map);
        layer.once('tileerror',()=>{tileMode=false;tiles()});
      }
      $('mcTiles').setAttribute('aria-pressed',String(!!layer));$('mcRoads').hidden=!!layer;
      schedule();
    }
    if(street){
      $('mcTiles').onclick=()=>{tileMode=!tileMode;tiles()};
      document.addEventListener('eq:themechange',tiles);
      box.insertAdjacentHTML('beforeend','<span class="mcSource">© <a href="https://www.openstreetmap.org/copyright">OSM</a> · <a href="https://carto.com/">CARTO</a></span>');
    }
    $('mcRoads').onclick=()=>{roads=!roads;$('mcRoads').setAttribute('aria-pressed',roads);schedule()};
    const observer=new ResizeObserver(fit);
    fit();observer.observe(box);tiles();
    canvas.redraw=schedule;
    const zoom=dir=>{if(map)map.setZoom(map.getZoom()+dir);else unit=clamp(unit*2**dir,20,2200);schedule()};
    const [plus,minus,expand]=box.querySelectorAll('.mcZoom button');
    plus.onclick=()=>zoom(1);minus.onclick=()=>zoom(-1);
    $('mcFit').onclick=fit;
    const escape=e=>{if(e.key==='Escape'&&box.classList.contains('mcWide'))expand.click()};
    expand.onclick=()=>{
      const on=box.classList.toggle('mcWide');expand.setAttribute('aria-pressed',on);
      expand.textContent=on?'×':'⛶';expand.setAttribute('aria-label',on?t('Close expanded map','नक्सा खुम्च्याउनुहोस्'):t('Expand map','नक्सा फैलाउनुहोस्'));
      requestAnimationFrame(fit);
    };
    document.addEventListener('keydown',escape);
    if(!map){
      let drag;
      base.tabIndex=0;
      base.onpointerdown=e=>{drag=[e.clientX,e.clientY,...center];base.setPointerCapture(e.pointerId)};
      base.onpointermove=e=>{if(drag){center=[drag[2]+(e.clientY-drag[1])/unit,drag[3]-(e.clientX-drag[0])/(unit*.88)];schedule()}};
      base.onpointercancel=base.onpointerup=()=>drag=null;
    }
    return {draw:schedule,reveal(pos){
      const p=ll(pos),[x,y]=project(p);
      if(x<30||x>w-35||y<30||y>h-30)fit();
    },close(){
      document.removeEventListener('keydown',escape);document.removeEventListener('eq:themechange',tiles);
      observer.disconnect();map?.remove();cancelAnimationFrame(frame);
    }};
  }
  window.Epicentres={show,close,valid,catalog};
})();
