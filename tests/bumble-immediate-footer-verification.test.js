'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Controller=require('../desktop/mobile-controller.cjs');
const box={x:500,y:800,width:96,height:96};
const control=label=>({key:label,label,bounds:box});
// Synthetic parsed native cards isolate scheduler/accounting from existing XML
// grammar tests. Controller, Session, persistence and reconciliation are real.
const card=(key,extra={})=>({platform:'bumble',kind:'profile',actionStrategy:'footer',screenKey:key,
 name:'Example',identity:'example-original',profileDiscriminator:'original-static',photos:[],prompts:[],
 controls:{like:control('Main'),skip:null,profileLike:null,profilePass:null,composer:null,sendLike:null,sendMessage:null},
 composerText:'',context:{name:'Example',bio:'',history:[]},reason:'',
 bumbleWheelKey:'a'.repeat(64),bumbleWheelPoint:{x:360,y:652},...extra});
const main=card('main'),anonymous=card('anonymous',{name:'',identity:null,profileDiscriminator:null,controls:{}});
const footer=card('footer',{name:'',identity:null,profileDiscriminator:null,controls:{profileLike:control('Like'),profilePass:control('Pass')}});
const next=card('next',{name:'Next',identity:'next-profile',profileDiscriminator:'next-static'});
const turn=()=>new Promise(resolve=>setImmediate(resolve));

async function harness(t,{count=88,limit=1000,nextBreakAt=100,breakUntil=null,mode='success',mutate,mutateConsent,restore}={}){
 let now=100000,current=main,saved=restore&&structuredClone(restore),tapReads=0,returnWheels=0,records=0,successorReads=0;
 const events=[],holds=[],writes=[],phone={serial:'emulator-5556',avd:'fixture-bumble'};
 let settings={sidebarConsentGiven:true,mobileConfig:{bumble:{mode:'like',autoOpeners:false,autoSend:false,scrollMin:0,scrollMax:0,
  swipe:{maxSwipes:limit,sessionMinutes:null,delaySeconds:8,randomizeTiming:false,likeRatio:1,scrollProfile:true,browsePhotos:false,
   allowBackground:true,breaksEnabled:true,breakEvery:25,breakMinSeconds:60,breakMaxSeconds:60}}}};
 const log=(type,data={})=>events.push({type,at:now,...data});
 const forbidden=async()=>assert.fail('No message, swipe, refresh, key or other native authority');
 const android={serial:phone.serial,inputEpoch:0,cancelInput(){this.inputEpoch++},deviceIdentity:async()=>({...phone}),
  hierarchy:async()=>{
   if(c.lastAction){tapReads++;
    if(tapReads===3&&mutate)mutate(c);
    if(tapReads===4&&mode==='reminder')current={...anonymous,kind:'promoOffer',controls:{dismiss:control('Close')}};
    if(tapReads===4&&mode==='unknown')current={...anonymous,kind:'blocked'};
    if(tapReads===4&&mode==='original')current=main;
    if(returnWheels>=2&&++successorReads===2){
     if(mode==='changed-confirmation')current={...next,identity:'another-successor',screenKey:'another-successor'};
     if(mode==='late-reminder')current={...anonymous,kind:'promoOffer',controls:{dismiss:control('Close')}};
     if(mode==='late-original')current=main;
     if(mode==='late-unknown')current={...anonymous,kind:'blocked'};
    }
   }
   log('read',{screen:current.screenKey,count:c.session.count,pending:!!c.lastAction});return {xml:structuredClone(current),foreground:'com.bumble.app'};
  },
  tapControl:async(bounds,valid,onIssued)=>{
   assert.equal(valid(),true);assert.deepEqual(bounds,box);
   assert.ok(saved.pendingAction&&!saved.pendingAction.issued,'Reservation precedes the Like');
   log('like',{count:c.session.count,reserved:c.reservedCount});onIssued();current=anonymous;
   if(mode==='lost-like')throw Object.assign(Error('Lost Like acknowledgment'),{code:'ANDROID_COMMAND_TIMEOUT'});
  },
  wheelBumbleProfile:async(point,valid,direction,amount)=>{
   if(direction==='down'&&mode==='cancel-wheel')c.invalidate('Canceled before input');
   if(!valid())throw Error('Navigation ownership changed');
   assert.deepEqual(point,{x:360,y:652});assert.equal(amount,4);
   if(direction==='up'){log('descend');current=footer;return;}
   assert.equal(direction,'down');returnWheels++;
   assert.equal(saved.session.count,c.session.count);assert.equal(saved.pendingAction.count,c.session.count);
   assert.equal(saved.pendingAction.issued,true);assert.equal(saved.verificationProgress.count,c.session.count-1);
   log('return',{count:c.session.count,verified:c.verificationProgress.count});
   if(mode==='lost-wheel')throw Object.assign(Error('Lost wheel acknowledgment'),{code:'ANDROID_COMMAND_TIMEOUT'});
   current=mode==='unresolved'?anonymous:returnWheels>=2?next:anonymous;
  },
  swipeProfile:forbidden,scrollProfile:forbidden,refreshFeed:forbidden,type:forbidden,key:forbidden};
 const c=new Controller({platform:'bumble',android,readScreen:value=>structuredClone(value),isManagedPhone:b=>b?.avd===phone.avd,
  wait:async ms=>{log('controller-wait',{ms});now+=ms;},
  service:{request:async action=>{
   if(action==='load'){if(c.lastAction&&mutateConsent)mutateConsent(c,settings);return settings;}
   assert.equal(action,'record');records++;if(mode==='record-failure')throw Error('Record unavailable');return {};
  }},checkpointStore:{read:()=>saved,write:value=>{
   if(mode==='commit-storage'&&value.pendingAction?.issued&&c.session.count===count+1)throw Error('Disk failure');
   if(mode==='resolve-storage'&&!value.pendingAction&&value.verificationProgress?.count===count+1)throw Error('Disk failure at resolution');
   saved=structuredClone(value);writes.push(structuredClone(value));
  }}});
 c.session.now=()=>now;
 await c.load();
 if(!restore){
  Object.assign(c.session,{status:'paused',phase:'paused',runId:'original-run',count,endsAt:null,config:{...c.config.swipe},nextBreakAt,breakUntil});
  c.binding=phone;c.reservedCount=count;c.verificationProgress={runId:'original-run',count};c.persist();
 }else current=anonymous;
 c.verificationArmed=true;
 let initial=true;
 c.session.wait=(ms,signal)=>{
  log('session-wait',{ms,phase:c.session.phase,count:c.session.count,verified:c.verificationProgress?.count});
  if(initial){initial=false;now+=ms;return Promise.resolve();}
  return new Promise(resolve=>{const done=()=>{signal.removeEventListener('abort',done);resolve()};
   holds.push({ms,phase:c.session.phase,release:()=>{now+=ms;done()}});signal.addEventListener('abort',done,{once:true});});
 };
 t.after(async()=>{c.shuttingDown=true;clearTimeout(c.verificationTimer);c.session.pause();c.session.controller?.abort();await turn();});
 const settle=async()=>{await turn();await c.drain();await turn();};
 const start=async()=>{c.session.start(c.config.swipe);await settle();};
 const release=async()=>{assert.ok(holds.length);holds.shift().release();await settle();};
 return {c,start,release,settle,events,holds,writes,saved:()=>saved,records:()=>records,set:value=>{current=value},now:()=>now,
  setConsent:value=>{settings.sidebarConsentGiven=value}};
}
const of=(x,type)=>x.events.filter(e=>e.type===type);

test('real Session promptly verifies a committed footer Like and retains8s before the next Like without implicit counting',async t=>{
 const x=await harness(t);await x.start();
 assert.equal(of(x,'like').length,1);assert.equal(of(x,'return').length,2);
 assert.deepEqual(of(x,'session-wait').map(e=>e.ms),[8000,8000]);
 assert.equal(of(x,'return')[0].at-of(x,'like')[0].at,2100,'Only three700ms transition waits precede return navigation');
 const firstReturn=x.events.findIndex(e=>e.type==='return'),firstLike=x.events.findIndex(e=>e.type==='like');
 assert.equal(x.events.slice(firstLike+1,firstReturn).filter(e=>e.type==='read').length,6,'Transition, entry, reconciliation and independent freshness reads remain');
 assert.equal(of(x,'read').filter(e=>e.screen==='next').length,2,'Two independent successor observations confirm the Like');
 assert.equal(x.c.session.count,89);assert.equal(x.c.verificationProgress.count,89);assert.equal(x.c.lastAction,null);
 assert.equal(x.saved().session.limit,1000);assert.equal(x.saved().session.endsAt,null);assert.equal(x.records(),1);
 const confirmedAt=x.now();await x.release();
 assert.equal(of(x,'like').length,2);assert.equal(of(x,'like')[1].at-confirmedAt,8000);
 assert.equal(x.c.session.count,90,'The verified first action must not gain an implicit slot');
 assert.equal(x.records(),2);
});

test('a due25th-action break and final1000th action retain their existing scheduler paths',async t=>{
 const b=await harness(t,{count:24,nextBreakAt:25});await b.start();
 assert.equal(of(b,'return').length,0);assert.equal(b.c.session.count,25);assert.equal(b.c.verificationProgress.count,24);
 assert.equal(b.holds[0].ms,30000);await b.release();
 assert.equal(b.holds[0].phase,'break');assert.equal(b.holds[0].ms,60000);assert.equal(of(b,'return').length,0);
 await b.release();assert.equal(b.holds[0].ms,8000);assert.equal(of(b,'return').length,0);
 const cap=await harness(t,{count:999,nextBreakAt:1000});await cap.start();
 assert.equal(cap.c.session.status,'complete');assert.equal(cap.c.session.count,1000);
 assert.equal(cap.c.verificationProgress.count,999);assert.equal(of(cap,'like').length,1);assert.equal(of(cap,'return').length,0);
 assert.equal(cap.c.canVerifyAutomatically(),true);
 cap.set(next);const s=cap.c.snapshot();await cap.c.request('verifyPending',{expectedRunId:s.session.runId,expectedCount:1000,
  expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken});
 assert.equal(cap.c.snapshot().completionVerified,true);assert.equal(cap.saved().verificationProgress.count,1000);
 assert.equal(cap.c.session.count,1000);assert.equal(of(cap,'like').length,1);
});

test('unresolved immediate recovery is bounded and a restored pending action cannot gain another count',async t=>{
 const x=await harness(t,{mode:'unresolved'});await x.start();
 assert.equal(of(x,'return').length,24);assert.equal(of(x,'like').length,1);assert.equal(x.c.session.count,89);
 assert.equal(x.c.verificationProgress.count,88);assert.equal(x.holds[0].ms,30000);
 const restored=await harness(t,{restore:x.saved()});await restored.start();
 assert.equal(of(restored,'like').length,0);assert.equal(restored.c.session.count,89);
 assert.equal(restored.c.verificationProgress.count,89);assert.equal(restored.holds[0].ms,1000);
 assert.equal(restored.c.lastAction,null);
});

test('lost Like or record acknowledgment and commit storage failure cannot enter immediate navigation',async t=>{
 for(const mode of ['lost-like','record-failure','commit-storage']){
  const x=await harness(t,{mode});await x.start();
  assert.equal(of(x,'like').length,1,mode);assert.equal(of(x,'return').length,0,mode);
  assert.equal(x.c.session.count,89);assert.equal(x.c.verificationProgress.count,88);assert.ok(x.c.lastAction?.issued);
 }
});

test('new reminders, unknown screens and the identified original card cannot gain dismissal or refresh authority',async t=>{
 for(const mode of ['reminder','unknown','original']){
  const x=await harness(t,{mode});await x.start();assert.equal(of(x,'like').length,1);
  assert.equal(of(x,'return').length,0,mode);assert.equal(x.c.session.count,89);assert.equal(x.c.verificationProgress.count,88);
  assert.ok(x.c.lastAction);assert.equal(x.holds[0].ms,30000);
 }
});

test('scope, manual work, expiry and active breaks invalidate immediate recovery before native input',async t=>{
 for(const mutate of [c=>{c.config.swipe.maxSwipes=999},c=>{c.session.runId='changed'},c=>{c.binding.avd='other'},
  c=>{c.lastAction.identity='other'},c=>{c.reservedCount++},c=>{c.resumeRevision++},
  c=>{c.draft={text:'Example draft'}},c=>{c.selectedPhoto={key:'manual'}},
  c=>{c.lastAction.confirmation={issued:false}},c=>{c.session.endsAt=c.session.now()},c=>{c.session.breakUntil=c.session.now()+10000},
  c=>{c.invalidate('Canceled')}]){
  const x=await harness(t,{mutate});await x.start();assert.equal(of(x,'like').length,1);assert.equal(of(x,'return').length,0,String(mutate));
  assert.equal(x.c.verificationProgress.count,88);assert.ok(x.c.lastAction);
 }
});

test('consent revocation and new manual work at the continuation boundary stop before navigation',async t=>{
 for(const mutateConsent of [(c,s)=>{s.sidebarConsentGiven=false},c=>{c.skipOffer={token:'manual'}},
  c=>{c.reviewContext={identity:'manual'}},c=>{c.selectedPrompt={key:'manual'}},c=>{c.openerArmed=true},
  c=>{c.verificationArmed=false},c=>{c.session.config.maxSwipes=999},c=>{c.verificationProgress.count--}]){
  const x=await harness(t,{mutateConsent});await x.start();
  assert.equal(of(x,'like').length,1);assert.equal(of(x,'return').length,0,String(mutateConsent));assert.ok(x.c.lastAction);
 }
});

test('a changed second observation cannot verify, dismiss, refresh or issue another Like',async t=>{
 for(const mode of ['changed-confirmation','late-reminder','late-original','late-unknown']){
  const x=await harness(t,{mode});await x.start();
  assert.equal(of(x,'return').length,2,mode);assert.equal(of(x,'like').length,1);
  assert.equal(x.c.session.count,89);assert.equal(x.c.verificationProgress.count,88);assert.ok(x.c.lastAction?.issued);
  assert.equal(x.holds[0].ms,30000);
 }
});

test('failed durable resolution restores the pending guard and cannot claim a verified action',async t=>{
 const x=await harness(t,{mode:'resolve-storage'});await x.start();
 assert.equal(of(x,'return').length,2);assert.equal(of(x,'like').length,1);
 assert.equal(x.c.session.count,89);assert.equal(x.c.verificationProgress.count,88);assert.ok(x.c.lastAction?.issued);
 assert.ok(x.c.storageError);assert.equal(x.saved().verificationProgress.count,88);assert.ok(x.saved().pendingAction?.issued);
});

test('cancellation and a lost wheel acknowledgment stop immediate recovery with its one pending Like intact',async t=>{
 for(const mode of ['cancel-wheel','lost-wheel']){
  const x=await harness(t,{mode});await x.start();assert.equal(of(x,'like').length,1);
  assert.equal(of(x,'return').length,mode==='lost-wheel'?1:0);assert.equal(x.c.session.count,89);
  assert.equal(x.c.verificationProgress.count,88);assert.ok(x.c.lastAction?.issued);
 }
});
