// Only the offline transcription job writes these objects. Never list keys or return raw JSON.
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
export const captionHeaders={'cache-control':'private, no-store','cross-origin-resource-policy':'same-origin','x-content-type-options':'nosniff','vary':'Cookie'}
const captionKey=id=>'testimonial-captions/v1/'+id+'.json'
export async function removeDeclinedCaptions(bucket,id){
 if(!uuid.test(id))return
 try{await bucket.delete(captionKey(id))}catch{console.warn('Declined testimonial caption cleanup deferred.')}
}
const json=(value,status=200)=>Response.json(value,{status,headers:captionHeaders})
const missing=()=>json({error:'Captions unavailable.'},404)
export function sameOriginCaptions(req){
 const site=req.headers.get('sec-fetch-site'),origin=req.headers.get('origin')
 return (!site||site==='same-origin'||site==='none')&&(!origin||origin===new URL(req.url).origin)
}
function timestamp(ms){
 const pad=n=>String(n).padStart(2,'0')
 return pad(Math.floor(ms/3600000))+':'+pad(Math.floor(ms/60000)%60)+':'+pad(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0')
}
function readCues(value,wantTrack){
 if(value?.version!==1||typeof value.language!=='string'||!/^[a-z]{2,3}$/.test(value.language)||
    !Array.isArray(value.cues)||value.cues.length>4096)throw Error()
 let previous=0
 const lines=wantTrack?['WEBVTT','']:null
 for(const cue of value.cues){
  if(!cue||!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.start<previous||cue.start<0||
     cue.end>86400||Math.round(cue.end*1000)<=Math.round(cue.start*1000)||
     typeof cue.text!=='string'||!cue.text.length||cue.text.length>2048)throw Error()
  // One plain-text line per cue. Newlines and markup in speech must never become VTT syntax.
  const text=cue.text.replace(/[\s\p{Cc}]+/gu,' ').trim()
  if(!text)throw Error()
  previous=cue.start
  if(lines)lines.push(timestamp(Math.round(cue.start*1000))+' --> '+timestamp(Math.round(cue.end*1000)),
   text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),'')
 }
 if(value.cues.length===0)return {state:'no-speech'}
 return {state:'ready',language:value.language,...(lines?{vtt:lines.join('\n')+'\n'}:{})}
}
async function readCaptions(bucket,id,wantTrack){
 if(!uuid.test(id))return {state:'unavailable'}
 if(!await bucket.head(id))return {state:'unavailable'}
 const obj=await bucket.get(captionKey(id))
 if(!obj)return {state:'pending'}
 if(!Number.isSafeInteger(obj.size)||obj.size<=0||obj.size>1048576){
  await obj.body?.cancel().catch(()=>{})
  return {state:'unavailable'}
 }
 return readCues(await obj.json(),wantTrack)
}
// Both list queries already restrict rows to reviewable video submissions. Storage failures
// on a single caption must never block other videos or change a review decision.
export async function addCaptionStates(rows,bucket){
 return Promise.all(rows.map(async row=>{
  let captions
  try{captions=await readCaptions(bucket,row.id,false)}catch{captions={state:'unavailable'}}
  return {...row,captions}
 }))
}
export async function reviewerCaptions(req,env,reviewer,wantTrack){
 if(!reviewer||!sameOriginCaptions(req))return missing()
 if(req.method!=='GET')return new Response(null,{status:405,headers:{...captionHeaders,allow:'GET'}})
 const id=new URL(req.url).searchParams.get('id')
 if(!id||!uuid.test(id))return missing()
 try{
  const eligible=await env.DB.prepare("SELECT 1 FROM impression_answers WHERE id=? AND answer='video:v1' AND state IN ('pending','accepted')").bind(id).first()
  if(!eligible)return missing()
  const result=await readCaptions(env.IMPRESSION_VIDEOS,id,wantTrack)
  if(result.state==='unavailable')return missing()
  if(!wantTrack)return json(result)
  if(result.state!=='ready')return missing()
  return new Response(result.vtt,{headers:{...captionHeaders,'content-type':'text/vtt; charset=utf-8','content-language':result.language}})
 }catch{return json({error:'Captions unavailable.'},503)}
}
