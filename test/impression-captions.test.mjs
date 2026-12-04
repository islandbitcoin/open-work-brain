import test from 'node:test'
import assert from 'node:assert/strict'
import {impressions} from '../src/impressions.js'
import {reviewerKey} from '../src/reviewer.js'
import {Fake} from './helpers/cashu.mjs'
import {dbFixture,exchange} from './helpers/campaign-ledger.mjs'
import {lockedDeposit} from '../src/market-pay.js'
import {activateWalletLimit} from '../src/campaign-pay.js'

test('testimonial captions are private, bounded, tied to a reviewable original, and read-only',async t=>{
 const mint=new Fake(),{db,d}=await dbFixture(mint);t.after(()=>d.close())
 const npub='npub1yxd53jkacz02yxfskkcmuwpscnfgzxx4mfpem6fs96a0jze8dfasgx3ylt'
 const objects=new Map(),calls=[]
 const bucket={
  head:async id=>{calls.push(['head',id]);return objects.has(id)?{size:objects.get(id).length}:null},
  get:async key=>{calls.push(['get',key]);return objects.has(key)?{size:Buffer.byteLength(objects.get(key)),json:async()=>JSON.parse(objects.get(key))}:null},
  delete:async key=>{calls.push(['delete',key]);objects.delete(key)}
 }
 const env={DB:db,CAMPAIGN_ENABLED:'1',CARACAS_REVIEWER_NPUB:npub,IMPRESSION_VIDEOS:bucket,WALLET_KEY:'f3'.repeat(32)}
 const opts={create:true,unitSats:1925,now:()=>mint.now,walletFactory:()=>mint,fetcher:exchange(mint.now)}
 await activateWalletLimit(env,opts);d.exec('INSERT INTO impression_price VALUES(1,1925,1)')
 await lockedDeposit(env,'leo-impressions-v1',9625,opts);mint.quotes.get('q1').state='PAID';await lockedDeposit(env,'leo-impressions-v1',9625,opts)
 const login=(key,until)=>d.prepare('INSERT OR REPLACE INTO nostr_login(worker,pubkey,until_ms,deadline) VALUES(?,?,?,0)').run('b',key,until)
 login(reviewerKey(npub),Date.now()+120000)
 const add=(worker,answer,state)=>{
  const id=crypto.randomUUID()
  d.prepare('INSERT INTO workers(id,token_hash,created) VALUES(?,?,1)').run(worker,worker)
  d.prepare('INSERT INTO impression_answers(id,worker,answer,at) VALUES(?,?,?,1)').run(id,worker,answer)
  if(state!=='pending')d.prepare('UPDATE impression_answers SET state=? WHERE id=?').run(state,id)
  objects.set(id,'small synthetic video')
  return id
 }
 const waiting=add('writer1','video:v1','pending'),accepted=add('writer2','video:v1','accepted'),declined=add('writer3','video:v1','declined'),text=add('writer4','legacy written feedback','pending')
 const key=id=>'testimonial-captions/v1/'+id+'.json'
 const line='Synthetic <b>hello</b> & company\r\n\n00:00:01.000 --> 00:00:02.000'
 const value={version:1,language:'es',cues:[{start:0.1237,end:1.8763,text:line},{start:3661.001,end:3662.001,text:'Gracias.'}]}
 for(const id of [waiting,accepted,declined,text])objects.set(key(id),JSON.stringify(value))
 const call=(path,{id='b',method='GET',headers={},body}={})=>impressions(new Request('https://test/api/impressions/'+path,{method,headers,body}),env,
  {id,json:(value,status,headers)=>Response.json(value,{status,headers}),fail:(status,message)=>{throw Object.assign(Error(message),{status})},body:r=>r.json()})
 const info=(id,o)=>call('captions?id='+encodeURIComponent(id),o),track=(id,o)=>call('captions.vtt?id='+encodeURIComponent(id),o)
 const safeHeaders=r=>{assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('cross-origin-resource-policy'),'same-origin');assert.equal(r.headers.get('x-content-type-options'),'nosniff')}
 d.exec('PRAGMA query_only=ON')
 for(const id of [waiting,accepted]){
  const m=await info(id),v=await track(id);safeHeaders(m);safeHeaders(v)
  assert.deepEqual(await m.json(),{state:'ready',language:'es'})
  assert.equal(v.headers.get('content-language'),'es');assert.match(v.headers.get('content-type'),/^text\/vtt/)
  assert.equal(await v.text(),'WEBVTT\n\n00:00:00.124 --> 00:00:01.876\nSynthetic &lt;b&gt;hello&lt;/b&gt; &amp; company 00:00:01.000 --&gt; 00:00:02.000\n\n01:01:01.001 --> 01:01:02.001\nGracias.\n\n')
 }
 for(const [op,prop] of [['review','queue'],['approved','approved']]){
  const r=await call(op+'?captions=1');safeHeaders(r)
  assert.deepEqual((await r.json())[prop][0].captions,{state:'ready',language:'es'})
  assert.equal((await (await call(op)).json())[prop][0].captions,undefined)
 }
 assert(!JSON.stringify(await (await call('?captions=1')).json()).includes('captions'))
 assert(!JSON.stringify(await (await call('?captions=1',{id:'writer1'})).json()).includes('captions'))
 calls.length=0
 for(const fn of [info,track]){
  for(const bad of [declined,text,crypto.randomUUID(),'../'+key(waiting)]){const r=await fn(bad);assert.equal(r.status,404);safeHeaders(r)}
  for(const guest of [null,'writer1'])assert.equal((await fn(waiting,{id:guest})).status,404)
  for(const headers of [{'sec-fetch-site':'cross-site'},{'sec-fetch-site':'same-site'},{origin:'https://other'}])assert.equal((await fn(waiting,{headers})).status,404)
  assert.equal((await fn(waiting,{method:'POST'})).status,405)
 }
 assert.deepEqual(calls,[])
 d.exec('PRAGMA query_only=OFF')
 for(const [k,time] of [[reviewerKey(npub),1],['1'.repeat(64),Date.now()+120000]]){
  login(k,time);assert.equal((await track(waiting)).status,404);assert.deepEqual(calls,[])
 }
 login(reviewerKey(npub),Date.now()+120000);d.exec('PRAGMA query_only=ON')
 objects.delete(key(waiting))
 assert.deepEqual(await (await info(waiting)).json(),{state:'pending'});assert.equal((await track(waiting)).status,404)
 objects.set(key(waiting),JSON.stringify({version:1,language:'und',cues:[]}))
 assert.deepEqual(await (await info(waiting)).json(),{state:'no-speech'});assert.equal((await track(waiting)).status,404)
 for(const bad of [null,{...value,version:2},{...value,language:'x\ncaption'},'malformed literal','x'.repeat(1048577),
  {...value,cues:Array(4097).fill(value.cues[0])},...[{start:-1},{start:2},{start:NaN},{end:86401},{text:'  \n'},{text:'x'.repeat(2049)}].map(edit=>({...value,cues:[{...value.cues[0],...edit}]})),{...value,cues:[value.cues[1],value.cues[0]]}]){
  objects.set(key(waiting),typeof bad==='string'?bad:JSON.stringify(bad))
  assert.notEqual((await track(waiting)).status,200)
  assert.deepEqual((await (await call('review?captions=1')).json()).queue[0].captions,{state:'unavailable'})
 }
 objects.set(key(waiting),JSON.stringify(value));objects.delete(waiting);calls.length=0
 for(const fn of [info,track])assert.equal((await fn(waiting)).status,404)
 assert.deepEqual(calls,[['head',waiting],['head',waiting]])
 assert.deepEqual((await (await call('review?captions=1')).json()).queue[0].captions,{state:'unavailable'})
 d.exec('PRAGMA query_only=OFF');objects.set(waiting,'small synthetic video')
 const decision=()=>call('review?captions=1',{method:'POST',body:JSON.stringify({state:'declined',id:waiting})})
 for(let i=0;i<2;i++){
  objects.set(key(waiting),JSON.stringify(value));assert.equal((await decision()).status,200)
  assert(!objects.has(key(waiting)));assert(objects.has(waiting));assert.equal((await track(waiting)).status,404)
 }
 assert.equal(d.prepare("SELECT count(*) n FROM submissions WHERE id=?").get('impression:'+waiting).n,0)
})
