// Regenerate the compact location index with node scripts/atlas-peaks.mjs.
// The deployment build regenerates it in dist and checks every scored point.
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import '../assets/js/experiments.js';
import '../assets/js/spatial.js';
import '../assets/js/loading.js';
import '../assets/js/rupture.js';
import '../assets/js/tensor.js';
import '../assets/js/triggering.js';

function generate(){
  const data=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url)));
  const {GorkhaTrials:T,SpatialLab,LoadLab,RuptureLab,TensorLab,TriggerLab}=globalThis;
  const sets=data('ruptures'),nepal=data('nepal-replays').sequences;
  const spatial=data('spatial'),loading=data('loading'),history=data('receivers'),shakes=data('triggering');
  const archive={};
  for(const item of [...sets,...nepal]){
    const id=item.rows[0][0],isNepal=!item.id||id==='us20002926';
    const seq=T.catalogue(item.rows.filter(r=>id!=='us6000pi9w'||r[0]!=='us6000pvwf'),id);
    if(id==='us20002926')assert.deepEqual(seq,T.catalogue(data('gorkha').events));
    const runs=T.weeks(seq);
    const geo=isNepal&&SpatialLab.evaluate(T.cells,{seq,runs},spatial).windows;
    const load=isNepal&&LoadLab.evaluate(T.cells,{seq,runs},spatial,loading).windows;
    const rupture=item.id&&RuptureLab.evaluate(item,10,true).weeks;
    const tensor=item.id&&TensorLab.simulate(item,history,sets);
    const shake=shakes.find(s=>s.id===id);
    const trigger=tensor&&TriggerLab.evaluate(tensor,shake).weeks;
    archive[id]=runs.map(({cut,targets,models},j)=>{
      const hit=targets[0].hit;
      const points={};
      function add(key,grid,expected){
        assert.equal(grid.length,T.cells.length);
        const max=Math.max(...grid),i=grid.indexOf(max);
        assert.ok(Number.isFinite(max)&&max>Math.min(...grid));
        const [x,y]=T.cells[i];
        if(hit)assert.ok(Math.abs(Math.hypot(x-hit.pos[0],y-hit.pos[1])-expected)<1e-7,key);
        else assert.equal(expected??null,null);
        assert.equal(points[key],undefined);
        points[key]=i;
      }
      for(const [i,name] of [[1,'omori'],[2,'etas']])add(name,models[i].grid,T.offset(runs[j],i,0));
      if(isNepal){
        for(const [w,keys] of [[geo[j],SpatialLab.labels],[load[j],LoadLab.names]]){
          assert.equal(w.cut,cut);assert.equal(w.targets[0].hit?.id,hit?.id);
          w.results.forEach(({grid,scores},i)=>{
            if(i<2)return;
            // Without observations, the GPS / water-only grids just repeat Omori.
            if(keys[i]==='gps'&&!w.supported)return;
            if(keys[i]==='water'&&!w.water.length)return;
            add(keys[i],grid,scores[0]?.km);
          });
        }
      }
      if(item.id){
        // Compare default location models. Omit sign reversals, rotations,
        // parameter sweeps and repeated baseline grids.
        for(const [w,keys] of [[rupture[j],RuptureLab.names.slice(0,5)],[tensor.weeks[j],TensorLab.names],[trigger[j],[null,null,'rate','dynamic','diffusion']]]){
          assert.equal(w.cut,cut);assert.equal(w.hit?.id,hit?.id);
          keys.forEach((key,i)=>{if(i&&key)add(key,w.scores[i].grid,w.scores[i].miss)});
        }
        assert.equal(trigger[j].scores[1].peak,points.variable3d);
      }
      const dynamics=TriggerLab.dynamic(seq[0],runs[j],shake);
      if(trigger)assert.deepEqual(dynamics.grid,trigger[j].scores[3].grid);
      else add('dynamic',dynamics.grid,dynamics.miss);
      return {cut,hit:hit?.id??null,points};
    });
  }
  assert.equal(Object.keys(archive).length,10);
  return archive;
}
writeFileSync(process.argv[2]||'data/atlas-peaks.json',JSON.stringify(generate())+'\n');
