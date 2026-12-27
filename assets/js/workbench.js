/* Research workbench. Native fragment links keep previous bookmarks usable. */
(() => {
  'use strict';
  const get=id=>document.getElementById(id);
  const t=(en,ne)=>window.EQ.getLang()==='ne'?ne:en;
  let hasTrigger=false,hasTensor=false,hasRupture=false;
  const catalog=[
    ['explore','Explore in 2D','२डी नक्सा'],
    ['rankings','Model rankings','मोडेल वरीयता'],
    ['dynamic','Dynamic vs Omori','गतिशील र ओमोरी'],
    ['first-week','First seven days','पहिलो सात दिन'],
    ['triggering','Triggering models','उत्तेजन मोडेल'],
    ['tensor','3D stress tensors','३डी तनाव टेन्सर'],
    ['rupture','Coulomb study','कुलम्ब अध्ययन'],
    ['loading','Stress through time','समयअनुसार तनाव'],
    ['spatial','Epicentre accuracy','अधिकेन्द्रको शुद्धता'],
    ['compare','Nepal comparison','नेपाल तुलना'],
    ['replay','Weekly replay','साप्ताहिक परीक्षण'],
    ['transfer','Gorkha rupture','गोरखा भ्रंश'],
    ['rotation','Earth rotation','पृथ्वीको घूर्णन'],
    ['originalStudy','Counts & waves','सङ्ख्या र तरङ्ग']
  ];
  const current=()=>catalog.find(([id])=>id===location.hash.slice(1))?.[0]||'explore';
  function switchStudy(move=false){
    const key=current();
    get('lab').dataset.view=key;
    get('explore').hidden=key!=='explore';
    get('rankings').hidden=key!=='rankings';
    get('first-week').hidden=key!=='first-week';
    if(key==='first-week')window.FirstWeek.mount(get(key),t);
    get('dynamic').hidden=key!=='dynamic';
    if(['explore','rankings','dynamic'].includes(key))window.LabAtlas.start();
    get('studyWrap').hidden=key!=='originalStudy';
    get('triggering').hidden=key!=='triggering';
    if(key==='triggering'&&!hasTrigger){
      hasTrigger=true;
      window.TriggerLab.mount(get('triggering'),t);
    }
    get('tensor').hidden=key!=='tensor';
    if(key==='tensor'&&!hasTensor){
      hasTensor=true;
      window.TensorLab.mount(get('tensor'),t);
    }
    if(key==='rupture'&&!hasRupture){
      hasRupture=true;
      window.RuptureLab.mount(get('rupture'),t);
    }
    get('rupture').hidden=key!=='rupture';
    get('experiments').hidden=['explore','rankings','dynamic','first-week','originalStudy','rupture','tensor','triggering'].includes(key);
    for(const section of get('experiments').querySelectorAll(':scope > section'))section.hidden=section.id!==key;
    for(const a of get('labNav').querySelectorAll('a')){
      if(a.hash==='#'+key)a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
    get('labPick').value=key;
    if(key==='originalStudy')window.dispatchEvent(new Event('resize'));
    if(move){
      const panel=get(key)||get('experiments');
      panel.tabIndex=-1;
      panel.focus({preventScroll:true});
      get('labBody').scrollIntoView({block:'start'});
    }
  }
  function navigation(){
    const items=catalog.map(([key,en,ne],i)=>({key,label:t(en,ne),n:String(i+1).padStart(2,'0')}));
    get('labNav').innerHTML=items.map(({key,label,n},i)=>
      (i===2||i===9?'<b>'+[t('Location models','स्थान मोडेल'),t('Nepal archive','नेपाल अभिलेख')][(i-2)/7]+'</b>':'')+
      '<a href="#'+key+'"><small>'+n+'</small>'+label+'</a>').join('');
    get('labPick').innerHTML=items.map(({key,label,n})=>'<option value="'+key+'">'+n+' · '+label+'</option>').join('');
    get('labPick').onchange=e=>location.hash=e.target.value;
    switchStudy();
  }
  window.addEventListener('hashchange',()=>switchStudy(true));
  document.addEventListener('eq:langchange',navigation);
  document.addEventListener('lab:studies',()=>switchStudy());
  function start(){
    navigation();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);
  else start();
})();
