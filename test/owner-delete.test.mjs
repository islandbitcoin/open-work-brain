import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import fs from 'node:fs'
import worker from '../src/worker.js'

function migrated(){const db=new DatabaseSync(':memory:');for(const f of fs.readdirSync(new URL('../migrations',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())db.exec(fs.readFileSync(new URL('../migrations/'+f,import.meta.url),'utf8'));return db}
function bind(db){return{async batch(q){db.exec('BEGIN');try{const out=[];for(const s of q)out.push(await (s.readOnly?s.all():s.run()));db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e}},prepare(sql){const stmt=db.prepare(sql);const b=(...vars)=>({bind:b,readOnly:/^\s*(WITH|SELECT)\b/i.test(sql),first:async k=>{const row=stmt.get(...vars);return k?(row?.[k]??null):row||null},all:async()=>({results:stmt.all(...vars)}),run:async()=>({meta:{changes:stmt.run(...vars.map(x=>x instanceof ArrayBuffer?new Uint8Array(x):x)).changes}})});return b()}}}

test('a requester can delete their own task; funds stay held and started work can finish',async()=>{
 const d=migrated(),origin='https://test.invalid',env={DB:bind(d)}
 const make=()=>{const id=randomUUID(),token=createHash('sha256').update(id).digest('hex')
  d.prepare('INSERT INTO workers(id,token_hash,created) VALUES(?,?,1)').run(id,createHash('sha256').update(token).digest('hex'));return {id,token}}
 const owner=make(),stranger=make(),workerA=make()
 d.exec("INSERT INTO wallet_keysets(id,unit,input_fee_ppk,keys,added) VALUES('fake-keys','sat',0,'{}',0)")
 const draft=()=>{const id=randomUUID();d.prepare("INSERT INTO market_tasks(id,owner,title,details,reward,created,request_key) VALUES(?,?,'Post','details',1,0,?)").run(id,owner.id,id);return id}
 const post=()=>{const id=draft()
  d.prepare("INSERT INTO market_deposits(task,amount,state,quote_enc,invoice,payment_hash,expiry,created) VALUES(?,1,'open','sealed',?,?,1,0)").run(id,id,id)
  d.prepare("UPDATE market_deposits SET state='minting',outputs_enc='test' WHERE task=?").run(id)
  d.prepare("INSERT INTO wallet_proofs(y,keyset,amount,enc,origin) VALUES(?,'fake-keys',1,'test',?)").run(randomUUID().replaceAll('-','').padEnd(66,'0'),'market:'+id)
  d.prepare("UPDATE market_deposits SET state='funded' WHERE task=?").run(id)
  return id}
 const request=(path,person,data,method)=>worker.fetch(new Request(origin+'/api/'+path,{method:method??(data===undefined?'GET':'POST'),headers:{origin,'x-ow-work-enabled':'yes','content-type':'application/json',...(person?{cookie:'ow_session='+person.token}:{})},body:data===undefined?undefined:JSON.stringify(data)}),env)
 const del=(person,task)=>request('market/'+task+'/delete',person,{})
 const board=()=>request('market',owner).then(r=>r.json())

 // Published task, already claimed by a worker
 const task=post()
 assert.equal((await request('market/'+task+'/claim',workerA,{})).status,200)
 assert.equal((await del(null,task)).status,404)
 assert.equal((await del(stranger,task)).status,404)
 assert.equal((await del(workerA,task)).status,404)
 assert.equal((await request('market/'+task+'/delete',owner,undefined,'GET')).status,405)
 assert.equal((await del(owner,randomUUID())).status,404)
 for(let i=0;i<2;i++)assert.deepEqual(await(await del(owner,task)).json(),{removed:true})
 assert.deepEqual({...d.prepare('SELECT admin,requester FROM market_removals WHERE task=?').get(task)},{admin:owner.id,requester:1})
 const after=await board()
 assert.ok(!after.tasks.some(t=>t.id===task))
 assert.equal(after.mine.find(t=>t.id===task).removed,true)
 assert.equal((await request('market/'+task+'/claim',stranger,{})).status,404)
 assert.equal(d.prepare('SELECT state FROM market_reward_holds WHERE task=?').get(task).state,'held')
 // The worker who claimed it can still finish and be paid
 const s=await(await request('market/'+task+'/submit',workerA,{text:'done'})).json()
 assert.equal((await request('market/'+task+'/review',owner,{submission:s.submission.id,decision:'accept'})).status,200)
 assert.equal(d.prepare('SELECT state FROM market_reward_holds WHERE task=?').get(task).state,'credited')

 // A completed task cannot be deleted
 const done=post()
 assert.equal((await request('market/'+done+'/claim',workerA,{})).status,200)
 const s2=await(await request('market/'+done+'/submit',workerA,{text:'done'})).json()
 assert.equal((await request('market/'+done+'/review',owner,{submission:s2.submission.id,decision:'accept'})).status,200)
 assert.equal((await del(owner,done)).status,409)

 // An unpaid draft disappears from the owner's posts and gets no new invoice
 const unpaid=draft()
 assert.ok((await board()).mine.some(t=>t.id===unpaid))
 assert.equal((await del(owner,unpaid)).status,200)
 assert.ok(!(await board()).mine.some(t=>t.id===unpaid))
 assert.equal((await request('market/'+unpaid+'/checkout',owner,{})).status,409)
})
