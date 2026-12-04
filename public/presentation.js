import {locationHint} from './location.js'
import {locate,placementCamera} from './poster-ui.js'
import {renderQR} from './market-qr.js'
const el=(tag,txt='')=>Object.assign(document.createElement(tag),{textContent:txt})
const a=(txt,href)=>Object.assign(el('a',txt),{href,className:'action secondary'})
function button(txt,fn,quiet=''){const b=Object.assign(el('button',txt),{type:'button',className:'action'});if(quiet==='private')b.dataset.venuePrivate='';b.onclick=async()=>{if(b.disabled)return;b.disabled=true;if(quiet)b.dataset.venueBusy='';try{await fn()}finally{b.disabled=false;delete b.dataset.venueBusy}};return b}
export async function presentation(root,route,{api,session,active,onLeave,key}){
 const mapOnly=route==='poster-map'
 const h=el('h1',mapOnly?'Completed poster map':route==='venue-test'?'Private venue tests':route==='room'?'Photograph a room poster':'Poster campaign dashboard')
 const msg=el('p'),body=el('section');msg.setAttribute('role','status');body.className='card stack';root.replaceChildren(h,msg,body)
 let dispose=()=>{},busy=false,view='inbox',filter='inbox',page=1
 if(route==='poster-dashboard'||mapOnly){
  root.classList.add('campaign-review-page')
  msg.classList.add('cr-message');msg.classList.add('inline-status')
  h.classList.add('cr-title');body.className='cr-gate';body.append(el('p',mapOnly?'Loading map…':'Loading dashboard…'))
  document.title=h.textContent+' · OpenWork'
 }
 if(route!=='room'&&route!=='venue-test')document.body.classList.add('presenting')
 onLeave(()=>{dispose();document.body.classList.remove('presenting');root.classList.remove('campaign-review-page')})
 const safe=fn=>async()=>{if(!active()||busy)return;busy=true;msg.textContent='';try{await fn()}catch(e){if(active())msg.textContent=e.message}finally{busy=false}}
 const refresh=()=>button('Refresh',safe(load))
 const posterUrl=new URL('/#caracas-posters',location.origin).href
 const earnings=()=>a('Open Earnings to withdraw','/league#earnings')
 function camera(){body.replaceChildren(el('p','Choose any one of the three posters. Include its message and the wall.'));dispose();dispose=placementCamera(body,{task:{poster:{count:1}},work:{},api:route==='venue-test'?((path,data)=>api(path==='caracas/room-photo'?'private-venue/photo':path,data)):api,session,alive:active,endpoint:'caracas/room-photo',ai:true,reload:async r=>{if(!active())return;if(r.credited){dispose();body.replaceChildren(el('h2','US$1 credited'),el('p',r.earnedSats+' sats are available in Earnings.'),earnings(),...(route==='venue-test'?[refresh()]:[]))}else{camera();msg.textContent=r.reason||'The poster could not be verified. Try a clearer photo.'}}});return body.querySelector('.poster-camera button')}
 async function load(){
  if(route==='venue-test'){
   if(key){body.replaceChildren(button('Use this phone for the ten tests',safe(async()=>{await session();await api('private-venue/bind',{key});key=null;location.hash='caracas-posters'}),'private'));return}
   const s=await api('private-venue/status');if(!active())return;body.replaceChildren();msg.textContent=s.funded?s.remaining+' of 10 test rewards remaining.':'Waiting for your US$10 payment.'
   if(s.funded&&s.remaining)body.append(el('p','Take a fresh photo of a poster on the wall. Tap Allow when your phone asks for location.'),button('Start next photo',async()=>camera()?.click()))
   body.append(refresh(),earnings());return
  }
  if(mapOnly){await completedMap();return}
  if(route==='poster-dashboard'){await dashboard();return}
  const s=await api('caracas/room');if(!active())return
  body.replaceChildren()
  if(s.mine){body.append(el('h2','You’ve earned your room reward'),earnings());return}
  if(s.holdUntil){camera();return}
  if(!s.funded||!s.remaining){if(s.venueRewardsAvailable>0){body.append(a('Open the room job',posterUrl));return}body.append(el('p',s.funded?'All room rewards are reserved or claimed.':'Room rewards open after the organizer prepays.'),refresh());return}
  body.append(el('p','Take your own photo of any one of the three posters on the wall. One verified photo earns US$1 ('+s.unitSats+' sats).'),
   el('p',locationHint),button('Open camera',safe(async()=>{msg.textContent='Checking your location…';const p=await locate();if(!active())return;await session();if(!active())return;const r=await api('caracas/room-claim',{...p,takenAt:Date.now()});if(!active())return;msg.textContent='';if(r.credited){await load();return}camera()?.click()}),'busy'))
 }
 const sats=amount=>amount.toLocaleString('en-US')+' sats'
 const tile=(tag,cls,txt='')=>Object.assign(el(tag,txt),{className:cls})
 function metric(label,value,detail){
  const card=tile('div','campaign-metric cr-metric')
  card.append(el('span',label),el('strong',value))
  if(detail)card.append(el('small',detail))
  return card
 }
 function section(title,cls=''){
  const out=tile('section','cr-section '+cls)
  out.append(el('h2',title));return out
 }
 function statusNames(summary){
  return {all:'All submissions',checking:'Checking photo',review:'Needs review',pass:summary.autoApprove?'Waiting for credit':'Ready for approval',approved:'Approved',rejected:'Rejected'}
 }
 function goToActivity(){
  const node=body.querySelector('.cr-ledger h2')
  if(node){node.tabIndex=-1;node.focus();node.scrollIntoView({block:'start'})}
 }
 function showActivity(host,activity,summary,posters){
  const tools=tile('div','campaign-tools cr-filter')
  const label=el('label','Filter submissions')
  const select=el('select');select.id='campaign-filter';label.htmlFor=select.id
  const statuses=statusNames(summary)
  for(const [state,name] of Object.entries(statuses)){
   const option=el('option',name);option.value=state;select.append(option)
  }
  select.value=activity.filter
  select.onchange=safe(async()=>{filter=select.value;page=1;await dashboard();body.querySelector('#campaign-filter')?.focus()})
  tools.append(label,select,el('span','Caracas time'));host.append(tools)
  const payments=new Map(posters.map(p=>[p.id,p]))
  const list=tile('ul','campaign-activity cr-feed')
  for(const row of activity.rows){
   const item=el('li'),line=tile('div','campaign-entry cr-entry')
   const date=new Date(row.uploaded),time=el('time',date.toLocaleString('en-CA',{
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'America/Caracas'
   }))
   time.dateTime=date.toISOString()
   const approvals={automatic:'Approved by AI',reviewer:'Approved by reviewer'}
   const status=tile('strong','cr-badge',approvals[row.approvalSource]||statuses[row.status]);status.dataset.state=row.status
   line.append(status,time);item.append(line)
   const reward=payments.get(row.id)
   if(reward){
    const rewardLine=tile('p','cr-amount')
    rewardLine.append(el('span',reward.status==='paid'?'Paid by Lightning':reward.status==='partial'?'Partially withdrawn':'Credited to Earnings'),
     el('strong',reward.status==='partial'?sats(reward.withdrawnSats)+' / '+sats(reward.sats):sats(reward.sats)))
    item.append(rewardLine)
   }
   if(row.reason&&row.status!=='approved')item.append(tile('p','cr-reason',row.reason))
   if(row.hasPhoto){
    const proof=tile('details','cr-proof');proof.append(el('summary','View proof photo'))
    proof.ontoggle=()=>{
     if(!proof.open||proof.querySelector('img'))return
     const photo=el('img');photo.alt='Placement photo';photo.src='/api/caracas/proof/'+encodeURIComponent(row.id);proof.append(photo)
    }
    item.append(proof)
   }
   list.append(item)
  }
  if(!activity.rows.length)host.append(tile('p','cr-empty','No submissions in this view.'))
  else host.append(list)
  paginate(host,activity)
 }
 function paginate(host,activity){
  const lastPage=Math.ceil(activity.total/activity.pageSize)
  if(lastPage>1){
   const pagination=tile('div','campaign-pagination cr-pagination')
   const prev=button('Previous',safe(async()=>{page--;await dashboard();goToActivity()})),next=button('Next',safe(async()=>{page++;await dashboard();goToActivity()}))
   prev.disabled=activity.page<=1;next.disabled=activity.page>=lastPage
   pagination.append(prev,el('span',activity.page+' of '+lastPage),next);host.append(pagination)
  }
 }
 // Campaign photos read like a feed: one big, full-resolution photo after another, and the next page loads as the
 // reviewer scrolls. Tapping a photo opens it full screen (viewPhotos). Only reviewers reach this page, and these are
 // the private proof photos they review anyway.
 function photoView(host,activity,summary){
  const pending=activity.filter==='pending',counts=summary.counts
  const nav=tile('div','cr-photo-tabs');nav.setAttribute('role','group');nav.setAttribute('aria-label','Campaign photos')
  for(const [tab,label,n] of [['pending','Pending review',counts.review+counts.pass+counts.checking],['approved','Completed photos',counts.approved]]){
   const b=button('',safe(async()=>{filter=tab;view='inbox';page=1;await dashboard();body.querySelector('.cr-photo-tabs [aria-pressed=true]')?.focus()}))
   b.setAttribute('aria-pressed',String(activity.filter===tab));b.dataset.filter=tab
   b.append(el('span',label),el('strong',n));nav.append(b)
  }
  host.append(nav)
  if(!activity.rows.length){
   host.append(tile('p','cr-empty',pending?'No photos are waiting for review.':'No posters have been approved yet.'));return
  }
  const list=tile('ul','cr-photo-list');list.dataset.filter=activity.filter
  const shown=[],seen=new Set(),links=new Map(),statuses=statusNames(summary);let total=activity.total
  const label=row=>row.approvalSource==='automatic'?'Approved by AI':row.approvalSource==='reviewer'?'Approved by reviewer':statuses[row.status]
  function photoItem(row){
   const item=el('li'),src='/api/caracas/proof/'+encodeURIComponent(row.id)
   const manual=pending&&row.status==='review'&&row.hasPhoto&&row.canApprove===true
   let photoReady=false,approveButton
   const unavailable=()=>tile('p','cr-photo-missing','Photo is no longer available.')
   const caption=tile('div','cr-photo-caption')
   const state=tile('strong','cr-badge',label(row));state.dataset.state=row.status
   const date=new Date(row.uploaded),time=el('time',date.toISOString().slice(0,10));time.dateTime=date.toISOString();time.dataset.localMinute=''
   caption.append(state,time);item.append(caption)
   if(row.hasPhoto){
    const image=el('img'),open=el('a');let reloads=0;open.href=src;open.target='_blank';open.rel='noopener noreferrer';open.className='cr-photo-link'
    open.setAttribute('aria-label','Open full-size poster photo');links.set(row.id,open)
    // A plain tap opens the photo full screen here. A modified click still opens it in a new tab.
    open.onclick=e=>{if(e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();viewPhotos(shown.filter(r=>r.hasPhoto),row,label,()=>total,r=>links.get(r.id))}
    image.alt='Placement photo';image.loading='lazy';image.decoding='async'
    image.onload=()=>{photoReady=true;if(approveButton)approveButton.disabled=false}
    image.onerror=()=>{
     photoReady=false;if(approveButton)approveButton.disabled=true
     if(manual){
      const retry=button('Reload photo',async()=>{retry.replaceWith(open);image.src=src+'?reload='+(++reloads)});retry.classList.add('secondary');open.replaceWith(retry)
     }else{const link=a('Open full-size poster photo',src);link.target='_blank';link.rel='noopener noreferrer';open.replaceWith(link)}
    }
    image.src=src
    open.append(image);item.append(open)
   }else item.append(unavailable())
   if(pending){
    if(manual)item.append(el('p','GPS verified. The AI could not verify the photo.'))
    if(row.reason)item.append(tile('p','cr-reason',row.reason))
    const actions=tile('div','cr-photo-actions')
    function act(label,op,decision){
     const run=safe(async()=>{
      if(manual&&decision==='accept'&&!photoReady)return
      if(decision==='accept')msg.textContent='Crediting the worker…'
      await api('caracas/'+op,{id:row.id,...(decision?{decision}:{})})
      if(!active())return
      await dashboard()
      if(active()){goToActivity();msg.textContent=decision==='accept'?'Poster approved. The reward is in the worker’s Earnings.':decision==='reject'?'Placement rejected.':'Verification updated.'}
     })
     if(manual&&decision==='accept'){
      approveButton=button(label,run);approveButton.disabled=!photoReady;actions.append(approveButton);return
     }
     if(!decision){actions.append(button(label,run));return}
     const confirm=tile('details','cr-confirm'),title=el('summary',label)
     const cancel=button('Cancel',async()=>{confirm.open=false;title.focus()});cancel.classList.add('secondary')
     confirm.append(title,el('p',decision==='accept'?'Approve this poster and credit its reward?':'Reject this placement and remove its proof photo?'),button('Confirm',run),cancel);actions.append(confirm)
    }
    if(row.canApprove===true&&row.hasPhoto&&(row.status==='pass'||manual))act('Approve and credit','review','accept')
    if(row.retryState==='ready')act('Retry verification','retry')
    if(row.retryState==='wait'&&!manual)actions.append(el('small','Verification in progress. Refresh shortly.'))
    if(!manual&&row.retryState==='exhausted')actions.append(el('small','No verification attempts remain. You can request a new photo by rejecting this placement.'))
    act('Reject placement','review','reject');item.append(actions)
   }
   return item
  }
  // A photo can move to a later page while the reviewer scrolls; show it once.
  const add=rows=>{for(const row of rows)if(!seen.has(row.id)){seen.add(row.id);shown.push(row);list.append(photoItem(row))}}
  add(activity.rows);host.append(list)
  // The next page loads before the reviewer reaches the end. The button stays for keyboards, and if loading fails.
  let next=activity.page+1
  if(next<=Math.ceil(total/activity.pageSize)){
   const more=button('Show more photos',safe(async()=>{
    const {activity:got}=await api('caracas/dashboard?'+new URLSearchParams({filter:activity.filter,page:next}))
    if(!active()||!list.isConnected)return
    add(got.rows);next=got.page+1;total=got.total
    if(!got.rows.length||next>Math.ceil(got.total/got.pageSize)){watch.disconnect();more.remove();return}
    // Observe again, so a page too short to fill the screen still leads to the next one.
    watch.unobserve(more);queueMicrotask(()=>watch.observe(more))
   }))
   more.classList.add('secondary','cr-more')
   const watch=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)&&!more.disabled)more.click()},{rootMargin:'0px 0px 1200px'})
   host.append(more);watch.observe(more)
  }
 }
 // One photo, full screen. Tapping it enlarges it around that spot; drag to look around. ← and → move through the
 // photos loaded so far. ‹ Back, the phone's Back button and Esc return to the feed, at the photo last shown.
 function viewPhotos(rows,row,label,total,linkFor){
  if(document.querySelector('dialog.cr-viewer'))return
  const dialog=tile('dialog','cr-viewer'),bar=tile('div','cr-viewer-bar'),back=tile('button','cr-viewer-back'),arrow=tile('span','cr-viewer-arrow','‹')
  const heading=tile('div','cr-viewer-title'),state=el('strong'),count=el('span'),stage=tile('div','cr-viewer-stage'),toggle=tile('button','cr-viewer-toggle'),image=el('img'),hint=tile('p','cr-viewer-hint')
  arrow.setAttribute('aria-hidden','true');back.type=toggle.type='button';back.append(arrow,el('span','Back'));back.onclick=()=>history.back()
  dialog.setAttribute('aria-label','Placement photo');image.alt='Placement photo';toggle.append(image);stage.append(toggle)
  heading.append(state,count);bar.append(back,heading);dialog.append(bar,stage,hint);document.body.append(dialog)
  let at=Math.max(0,rows.indexOf(row)),popped=false
  const enlarge=(on,x=.5,y=.5)=>{
   stage.classList.toggle('zoomed',on);toggle.setAttribute('aria-label',on?'Zoom out':'Zoom in');toggle.setAttribute('aria-pressed',String(on))
   hint.textContent=on?'Tap the photo to zoom out.':'Tap the photo to zoom in.'
   if(on){stage.scrollLeft=x*toggle.offsetWidth-stage.clientWidth/2;stage.scrollTop=y*toggle.offsetHeight-stage.clientHeight/2}
  }
  const show=i=>{at=Math.min(Math.max(0,i),rows.length-1);const r=rows[at];enlarge(false);image.src='/api/caracas/proof/'+encodeURIComponent(r.id);state.textContent=label(r);count.textContent=(at+1)+' of '+Math.max(total(),rows.length)}
  toggle.onclick=e=>{const r=toggle.getBoundingClientRect(),keys=!e.detail;enlarge(!stage.classList.contains('zoomed'),keys?.5:(e.clientX-r.left)/r.width,keys?.5:(e.clientY-r.top)/r.height)}
  const onPop=()=>{popped=true;if(dialog.open)dialog.close()}
  const page=document.documentElement,overflow=page.style.overflow
  dialog.addEventListener('cancel',e=>{e.preventDefault();history.back()})
  dialog.addEventListener('keydown',e=>{const step={ArrowRight:1,ArrowLeft:-1}[e.key];if(step){e.preventDefault();show(at+step)}})
  dialog.addEventListener('close',()=>{
   removeEventListener('popstate',onPop);page.style.overflow=overflow;dialog.remove()
   // Closed some other way: drop the viewer's history entry too.
   if(!popped&&history.state?.crViewer)history.back()
   const link=linkFor(rows[at]);if(link?.isConnected){if(rows[at]!==row)link.scrollIntoView({block:'center'});link.focus({preventScroll:true})}
  })
  // Back closes the viewer instead of leaving the dashboard.
  history.pushState({...(history.state||{}),crViewer:true},'');addEventListener('popstate',onPop)
  page.style.overflow='hidden';dialog.showModal();show(at);back.focus({preventScroll:true})
 }
 async function showMap(host,posters){
  const {mountPosterAtlas}=await import('./task-map.js')
  if(!active()||!host.isConnected)return
  const atlas=tile('section','campaign-atlas');atlas.setAttribute('aria-label','Completed poster map');host.append(atlas)
  dispose=mountPosterAtlas(atlas,posters)
  const note=el('p','Green glow shows a settled Lightning payment. Gray shows a credit awaiting full withdrawal. Poster locations are approximate.');note.className='map-caption'
  const credits=el('p');credits.className='map-caption'
  const osm=el('a','© OpenStreetMap contributors');osm.href='https://www.openstreetmap.org/copyright';osm.rel='noreferrer';osm.target='_blank';osm.translate=false
  const sources=el('a','Map data');sources.href='/poster-map-sources.txt';credits.append(osm,' · ',el('span','States and highways: Natural Earth'),' · ',sources)
  atlas.append(note,credits)
  if(!posters.some(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)))atlas.append(tile('p','cr-empty','No approved posters with a map location yet.'))
 }
 async function completedMap(){
  const profile=()=>a('Back to profile','/league#you')
  try{
   const {posters}=await api('caracas/completed-map')
   if(!active())return
   dispose();dispose=()=>{}
   body.className='campaign-admin cr-board'
   body.replaceChildren(el('h2','Venezuela'))
   await showMap(body,posters)
   if(!active())return
   const actions=tile('div','cr-links');actions.append(profile(),a('Campaign reviewer dashboard','#poster-dashboard'),refresh());body.append(actions)
  }catch(e){
   if(!active())return
   dispose();dispose=()=>{}
   body.className='cr-gate'
   const guest=e.status===401,denied=e.status===403
   body.replaceChildren(el('p',guest?'Sign in to see your campaign map.':denied?'This map is private to the Venezuela poster campaign.':'Could not load the map. Try again.'))
   const actions=tile('div','cr-gate-actions')
   if(guest)actions.append(a('Sign in with Nostr','/league?from=poster-map#signin'))
   else actions.append(profile())
   if(!guest&&!denied)actions.append(refresh())
   body.append(actions)
  }
 }
 async function dashboard(){
  const path='caracas/dashboard?'+new URLSearchParams({filter,page})
  let data
  try{data=await api(path)}catch(e){
   if(active()){
    dispose();dispose=()=>{}
    body.className='cr-gate'
    body.replaceChildren(el('h2',e.status===403||e.status===401?'Reviewer access':'Dashboard unavailable'),
     el('p',e.status===403||e.status===401?'Use the Nostr account assigned to this campaign.':'Try refreshing the dashboard.'))
    const actions=tile('div','cr-gate-actions')
    if(e.status===401||e.status===403)actions.append(a(e.status===401?'Sign in with Nostr':'Sign in with another account','/league?from=poster-dashboard#signin'))
    if(e.status===403)actions.append(a('Back to profile','/league#you'))
    if(e.status!==401&&e.status!==403)actions.append(refresh())
    body.append(actions)
   }
   return
  }
  if(!active())return
  dispose();dispose=()=>{}
  const {activity,summary,posters}=data,counts=summary.counts;page=activity.page;if(view==='inbox')filter=activity.filter
  body.className='campaign-admin cr-board'
  body.replaceChildren()
  const hero=tile('section','cr-hero')
  const mast=tile('div','cr-mast'),region=tile('span','cr-place','Venezuela'),mode=tile('span','cr-mode',summary.autoApprove?'AI auto-approval on':'Reviewer approval')
  mast.append(region,mode)
  const progressLabel=tile('h2','cr-caption','Approved posters')
  const tally=tile('p','cr-tally');tally.append(el('strong',counts.approved),el('span','/ '+summary.goal))
  const progress=el('progress');progress.max=Math.max(1,summary.goal);progress.value=Math.min(progress.max,counts.approved);progress.setAttribute('aria-label','Approved posters')
  const heroSummary=tile('div','cr-summary')
  heroSummary.append(metric('Funded placements',summary.funded),metric('Available placements',summary.placementsRemaining),
   metric('Participants',summary.participantCount),metric('Photos submitted',summary.submitted))
  hero.append(mast,progressLabel,tally,progress,heroSummary);body.append(hero)
  const queue=section('Review queue','cr-queue')
  const stages=tile('div','cr-stages'),statuses=statusNames(summary)
  for(const key of ['review','pass','checking','rejected']){
   const b=button('',safe(async()=>{filter=key;page=1;view='activity';await dashboard();goToActivity()}))
   b.className='cr-stage';b.dataset.state=key;b.dataset.nonzero=String(counts[key]>0)
   b.append(el('span',statuses[key]),el('strong',counts[key]));stages.append(b)
  }
  const actions=tile('div','cr-queue-actions')
  actions.append(refresh())
  queue.append(stages,actions);body.append(queue)
  const rewards=section('Reward payments','cr-rewards')
  const wallet=tile('div','cr-wallet')
  wallet.append(metric('Credited to Earnings',sats(summary.creditedSats),summary.unitSats?sats(summary.unitSats)+' per approved poster':'Awaiting funding'),
   metric('Withdrawn over Lightning',sats(summary.withdrawnSats),summary.fullyWithdrawn+' fully withdrawn'))
  rewards.append(wallet,tile('p','cr-footnote',summary.partlyWithdrawn+' partially withdrawn'));body.append(rewards)
  const ledger=section(view==='inbox'?'Campaign photos':'Submission activity','cr-ledger')
  const nav=tile('div','campaign-tabs cr-tabs cr-other-views')
  nav.setAttribute('role','group');nav.setAttribute('aria-label','Submission activity')
  for(const [v,name] of [['inbox','Photos'],['activity','Submissions'],['map','Map']]){
   const b=button(name,safe(async()=>{view=v;filter=v==='inbox'?'inbox':'all';page=1;await dashboard();body.querySelector('.campaign-tabs [aria-pressed=true]')?.focus()}))
   b.setAttribute('aria-pressed',String(view===v));nav.append(b)
  }
  ledger.append(nav);if(summary.canReviewTestimonials)ledger.append(a('Review testimonials','#testimonial-reviews'))
  if(view==='inbox')photoView(ledger,activity,summary)
  else if(view==='activity')showActivity(ledger,activity,summary,posters)
  // The review inbox is the first section a reviewer reaches on a phone.
  body.prepend(ledger)
  if(view==='map'){await showMap(ledger,posters);if(!active())return}
  const links=tile('div','cr-links')
  links.append(a('Manage shared photos','#leo-caracas/manage'),a('View job','#caracas-posters'),a('Back to profile','/league#you'))
  if(summary.canFundRoom)links.append(a('Open the job board','/'))
  body.append(links)
  if(summary.canFundRoom)roomFundingControls()
 }
 function roomFundingControls(){
  const funding=el('details');funding.append(el('summary','Fund room rewards'),el('p','One separate invoice covers 25 US$1 rewards plus a 1,600-sat routing fee reserve. No automatic refill.'));body.append(funding);
  async function checkout(create){const r=await api('caracas/'+(create?'room-checkout':'room-sync'),{});if(!active()||!funding.isConnected)return;funding.querySelector('.bill')?.remove();const out=el('div');out.className='bill';funding.append(out);if(r.status==='funded'){out.textContent='Funded. Do not pay again.';return}if(r.status==='expired'){out.textContent='Invoice expired. Do not pay.';return}if(!r.invoice||r.status!=='unpaid'){out.textContent=r.status==='unfunded'?'No invoice yet.':'Awaiting funding confirmation.';return}const qr=el('canvas');qr.className='room-qr';out.append(el('p',r.unitSats+' sats × 25 + '+r.feeReserve+' sats for fees = '+r.total+' sats.'),qr,a('Pay in wallet','lightning:'+r.invoice));await renderQR(qr,r.invoice)}
  funding.append(button('Prepare one invoice',safe(()=>checkout(true))),button('Check payment',safe(()=>checkout(false))))
 }
 await safe(load)()
}
