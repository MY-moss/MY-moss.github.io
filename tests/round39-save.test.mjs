import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {resolve} from 'node:path';

const root=resolve(import.meta.dirname,'..');
const scripts=[...readFileSync(resolve(root,'index.html'),'utf8').matchAll(/<script defer src="([^"]+)/g)]
  .map(x=>x[1].split('?')[0])
  .filter(f=>f.startsWith('js/data/')||f==='js/data.js'||f.startsWith('js/engine/')||f==='js/engine.js');

function setup({age=40,rank=5,yearsWorked=14}={}){
  const db=new Map();
  const ctx={console,Math,Date,Array,Map,Set,Object,String,Number,JSON,Uint8Array,Int32Array,
    localStorage:{getItem:k=>db.get(k)??null,setItem:(k,v)=>db.set(k,String(v)),removeItem:k=>db.delete(k)},
    location:{origin:'http://localhost'},btoa:s=>Buffer.from(s,'binary').toString('base64'),
    atob:s=>Buffer.from(s,'base64').toString('binary'),escape,unescape,encodeURIComponent,decodeURIComponent};
  for(const file of scripts)runInNewContext(readFileSync(resolve(root,file),'utf8'),ctx,{filename:file});
  runInNewContext('globalThis.E=GameEngine;globalThis.D=GameData',ctx);
  const e=new ctx.E(),p=e.getPlayer();
  p.name='命运与流程审计';
  p.age=age;p.yearsWorked=yearsWorked;
  p.unit=ctx.D.units.find(u=>u.level==='市级');p.unitLevel=2;
  p.isEmployed=true;p.leadershipRank=rank;p.reputation=50;p.peopleReputation=50;
  // Milestones are independently tested; exclude them here to isolate due-year story ordering.
  p.seenEvents=['e087','e088','e089','e090','e091','e092'];
  e.initFinance();e.setPhase('career');e.rand=()=>0;e.randf=()=>0.999;
  return{e,p,d:ctx.D,db};
}
function open(e){const ev=e.getPolicyProjectDecisionEvent();assert.ok(ev);e.state.currentEvent=ev;return ev;}
function next(e,p){p.age++;p.yearsWorked++;e.resetActionPoints();}
const pack=state=>Buffer.from(JSON.stringify({v:2,state}),'utf8').toString('base64');

test('import rebuilds a pending policy choice from the incoming save, not the open game',()=>{
 const src=setup(),dst=setup();
 src.e.getHidden().workAbility=60;src.e.getHidden().mentalPressure=56;
 assert.ok(src.e.startPolicyProject('digital_governance'));
 const ev=open(src.e);const idx=ev.choices.findIndex(c=>c.policyPause);
 assert.ok(idx>=0);src.e.setPhase('event');
 assert.ok(dst.e.importSave(pack(src.e.state),1).ok);
 assert.deepEqual(JSON.parse(JSON.stringify(dst.e.state.currentEvent.choices)),JSON.parse(JSON.stringify(ev.choices)));
 assert.equal(dst.e.isChoiceEnabled(dst.e.state.currentEvent.choices[idx]),true);
 assert.equal(dst.e.handleEventChoice(idx),true);
 assert.equal(dst.e.state.policyProject.pauses,1);
 assert.equal(dst.e.state.policyProject.budget,13);
});

test('orphaned project decision does not trap a restored career',()=>{
 const {e,db}=setup();
 assert.ok(e.startPolicyProject('digital_governance'));open(e);
 e.setPhase('event');
 const old=JSON.parse(JSON.stringify(e.state));
 old.policyProject.id='removed-project';
 db.set(e.getSaveKey(1),JSON.stringify(old));
 assert.ok(e.loadState(1));
 assert.equal(e.state.currentEvent,null);
 assert.equal(e.getPhase(),'career');
 assert.equal(e.state.policyProject,null);
});

test('opening an unreadable slot does not change the active save destination',()=>{
 const {e,db}=setup();
 e.currentSaveSlot=1;
 db.set(e.getSaveKey(2),'{broken');
 assert.equal(e.loadState(2),false);
 assert.equal(e.currentSaveSlot,1);
 assert.ok(e.saveState());
 assert.equal(db.get(e.getSaveKey(2)),'{broken');
});

test('empty and damaged slots are distinct; probing or rejecting a slot preserves its contents',()=>{
 const {e,db}=setup(), key=e.getSaveKey(2), time=e.getSaveTimeKey(2), original=e.getState();
 e.currentSaveSlot=1;
 assert.equal(e.getSaveInfo(2),null);
 for(const raw of ['', '{broken', 'null', '{"player":[]}', '{"player":17}']){
   db.set(key,raw);db.set(time,'1234');
   assert.equal(e.getSaveInfo(2).unreadable,true);
   assert.equal(e.loadState(2),false);
   assert.equal(e.currentSaveSlot,1);assert.strictEqual(e.getState(),original);
   assert.equal(db.get(key),raw);assert.equal(db.get(time),'1234');
 }
});

test('successful restore after a failed load selects the intended save destination',()=>{
 const {e,p,db}=setup();
 p.name='第一个档案';assert.ok(e.saveState(0));
 p.name='第二个档案';assert.ok(e.saveState(1));
 const first=db.get(e.getSaveKey(0));
 assert.equal(e.loadState(2),false);
 assert.equal(e.loadState(1),true);assert.equal(e.getPlayer().name,'第二个档案');
 e.getPlayer().name='继续第二个';assert.ok(e.saveState());
 assert.equal(JSON.parse(db.get(e.getSaveKey(1))).player.name,'继续第二个');
 assert.equal(db.get(e.getSaveKey(0)),first);assert.equal(db.has(e.getSaveKey(2)),false);
});
