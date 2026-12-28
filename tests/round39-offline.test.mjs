import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const sw=readFileSync(new URL('../sw.js',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');

function setup(scope='https://test.invalid/game/') {
 const hooks={}, stores=new Map(), network=[], installed=[];
 let failure=false, skipped=0,claimed=0;
 const fetch=async req=>{network.push(req.url);throw new Error('offline')};
 const caches = {
  keys: async()=>[...stores.keys()],
  delete: async k=>stores.delete(k),
  async open(name){
   if(!stores.has(name))stores.set(name,new Map());
   const cache=stores.get(name);
   return {match:async key=>cache.get(typeof key==='string'?key:key.url),
    addAll:async requests=>{if(failure)throw new Error('HTTP 404');for(const req of requests){installed.push(req);cache.set(req.url,new Response(req.url));}}};
  }
 };
 runInNewContext(sw,{URL,Request,Response,caches,fetch,self:{registration:{scope},addEventListener:(name,fn)=>hooks[name]=fn,skipWaiting:()=>{skipped++},clients:{claim:()=>{claimed++}}}});
 const invoke=(name,p={})=>{let task;hooks[name]({...p,waitUntil:x=>task=x,respondWith:x=>task=x});return task;};
 const request=(path,mode='cors')=>invoke('fetch',{request:{url:new URL(path,scope).href,method:'GET',mode}});
 return {scope,stores,network,installed,invoke,request,counts:()=>({skipped,claimed}),fail:()=>{failure=true}};
}
test('precache matches all index asset revisions and forces fresh HTTP requests',async()=>{
 const f=setup();await f.invoke('install');
 const rows=new Map(f.installed.map(req=>[req.url,req.cache]));
 const assets=[...html.matchAll(/(?:src|href)="((?:js\/|css\/|manifest\.json)[^"]+)"/g)].map(m=>new URL(m[1].replaceAll('&amp;','&'),f.scope).href);
 assert.ok(assets.length>65);for(const url of assets)assert.equal(rows.get(url),'reload',url);
 assert.deepEqual(f.counts(),{skipped:1,claimed:0});
});
test('failed update does not activate or remove the previous release cache',async()=>{
 const f=setup();f.stores.set('shangan-pages-34',new Map());f.fail();
 await assert.rejects(f.invoke('install'),/404/);
 assert.deepEqual(f.counts(),{skipped:0,claimed:0});
 assert.ok(f.stores.has('shangan-pages-34'));
});
test('upgrade leaves unrelated caches intact and selects only same-release assets',async()=>{
 const f=setup(), script=html.match(/src="(js\/engine\/engine-core\.js\?[^"]+)"/)[1].replaceAll('&amp;', '&');
 f.stores.set('other-app',new Map([[new URL(script,f.scope).href,new Response('unrelated')]]));
 f.stores.set('shangan-pages-34',new Map());
 await f.invoke('install');await f.invoke('activate');
 assert.ok(f.stores.has('other-app'));assert.ok(!f.stores.has('shangan-pages-34'));
 assert.equal(await (await f.request(script)).text(),new URL(script,f.scope).href);
 assert.equal(await (await f.request('./?from=home','navigate')).text(),new URL('index.html',f.scope).href);
 assert.equal(f.request('js/engine/engine-core.js?v=2.1.113'),undefined); // superseded pre-save2 asset
 assert.equal(f.request('js/engine/engine-core.js?v=2.1.112'),undefined);
 assert.equal(f.request('../atlas/','navigate'),undefined);
 assert.deepEqual(f.network,[]);
});
