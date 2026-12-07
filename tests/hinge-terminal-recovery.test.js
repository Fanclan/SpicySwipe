'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const Config=require('../desktop/mobile-config.cjs');
const parse=require('../desktop/mobile-screen.cjs').readScreen;
const fixtures=name=>fs.readFileSync(path.join(__dirname,'fixtures/mobile',name),'utf8');
const loading=fixtures('hinge-loading-y2m-wrappers.xml'),retry=fixtures('hinge-retry-matches-badge.xml');
const phone={serial:'emulator-5554',avd:'SpicySwipe_Phone_API_36'},home='com.android.launcher3';
const next={platform:'hinge',kind:'profile',name:'Next',identity:'next-profile',screenKey:'next',photos:[],prompts:[],controls:{},composerText:''};
const unknown={...next,kind:'blocked',name:'',identity:null,screenKey:'unknown'};

// Only the transport/service boundaries are doubles. Requests, terminal timers,
// parser, ownership, navigation reservations and durable reconciliation are real.
async function fixture(t,kind,{saved:initial,limit=1000}={}){
 let saved=initial&&structuredClone(initial),clock=1000000,c,consent=true,managed=true;
 let raw=kind==='feedError'?retry:loading,foreground=kind==='home'?home:'co.hinge.app';
 const calls=[],writes=[],waits=[];
 const hooks={};
 const invariant=()=>{
  assert.equal(c.session.count,limit);assert.equal(c.reservedCount,limit);
  assert.equal(c.verificationProgress.count,limit-1);assert.equal(c.lastAction.issued,true);
  assert.deepEqual(saved.pendingAction,c.lastAction);assert.equal(saved.session.count,limit);
 };
 const android={serial:phone.serial,inputEpoch:0,cancelInput(){this.inputEpoch++},deviceIdentity:async()=>({...phone}),
  hierarchy:async()=>{await hooks.read?.();return {xml:raw,foreground}},
  refreshFeed:async(platform,valid,_wait,beforeStop)=>{
   assert.equal(platform,'hinge');assert.ok(valid());await hooks.lookup?.();await beforeStop();assert.ok(valid());
   invariant();assert.equal(saved.loadingFeedRelaunched,true);assert.ok(saved.nextFeedRefreshAt>clock);
   calls.push('refresh');await hooks.input?.('refresh');
  },
  tapControl:async(bounds,valid)=>{
   assert.ok(valid());assert.deepEqual(bounds,parse(retry,{foreground:'co.hinge.app'}).controls.retry.bounds);
   invariant();assert.ok(saved.nextFeedRetryAt>clock);calls.push('retry');await hooks.input?.('retry');
  },
  reopenFromHome:async(platform,{foreground:observed,valid,reserve})=>{
   assert.equal(platform,'hinge');assert.ok(valid());assert.equal(observed,home);
   reserve();assert.ok(valid());invariant();assert.ok(saved.nextHomeLaunchAt>clock);
   calls.push('home');await hooks.input?.('home');return true;
  },
  swipeProfile:async()=>assert.fail('No profile vote is allowed'),scrollProfile:async()=>assert.fail('No evidence scroll on these screens'),
  type:async()=>assert.fail('No message is allowed')};
 c=new Controller({android,platform:'hinge',readScreen:(xml,o)=>typeof xml==='string'?parse(xml,o):structuredClone(xml),
  isManagedPhone:binding=>managed&&binding?.serial===phone.serial&&binding?.avd===phone.avd,
  wait:async ms=>{waits.push(ms);clock+=ms;await hooks.wait?.(ms)},
  service:{request:async action=>{assert.equal(action,'load');return {sidebarConsentGiven:consent,mobileConfig:{}}}},
  checkpointStore:{read:()=>saved,write:value=>{hooks.write?.(value);saved=structuredClone(value);writes.push(saved)}}});
 t.after(()=>{c.shuttingDown=true;clearTimeout(c.verificationTimer)});
 await c.request('status');c.session.now=()=>clock;
 if(!initial){
  c.config=Config.normalize({mode:'like',autoOpeners:false,autoSend:false,swipe:{maxSwipes:limit,sessionMinutes:null,likeRatio:1,allowBackground:true}});
  Object.assign(c.session,{status:'complete',phase:'complete',completionReason:'limit',runId:'terminal-original-run',count:limit,
   endsAt:null,config:{...c.config.swipe},nextBreakAt:limit+25,breakUntil:null});
  c.binding={...phone};c.reservedCount=limit;c.verificationArmed=true;
  c.lastAction={kind:'like',identity:'previous-profile',name:'Previous',runId:c.session.runId,sessionEndsAt:null,count:limit,issued:true,createdAt:clock-60000};
  c.verificationProgress={runId:c.session.runId,count:limit-1};c.persist();
 }
 const receipt=()=>{const s=c.snapshot();return {expectedRunId:s.session.runId,expectedCount:s.session.count,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken}};
 return {c,android,calls,writes,waits,hooks,invariant,saved:()=>structuredClone(saved),set:(screen,fg='co.hinge.app')=>{raw=screen;foreground=fg},
  consent:value=>{consent=value},managed:value=>{managed=value},advance:ms=>{clock+=ms},check:()=>c.request('verifyPending',receipt())};
}
async function tick(t,f){t.mock.timers.tick(30000);await new Promise(r=>setImmediate(r));await f.c.drain()}

for(const kind of ['feedLoading','feedError','home'])test('terminal scheduler recovers '+kind+' at 1000/999 and later verifies without action 1001',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=await fixture(t,kind),before=f.saved();f.c.notify();
 await tick(t,f);assert.deepEqual(f.calls,[kind==='feedLoading'?'refresh':kind==='feedError'?'retry':'home']);
 f.invariant();assert.equal(f.c.session.status,'complete');assert.equal(f.c.snapshot().completionVerified,false);
 for(const key of ['pendingAction','verificationProgress','binding','config','session'])assert.deepEqual(f.saved()[key],before[key]);
 f.set(next);let reads=0;f.hooks.read=()=>reads++;
 await tick(t,f);assert.equal(reads,2);assert.equal(f.c.snapshot().completionVerified,true);
 assert.equal(f.saved().completionVerification.count,1000);assert.equal(f.saved().verificationProgress.count,1000);
 assert.equal(f.saved().pendingAction,null);assert.equal(f.calls.length,1);assert.equal(f.c.session.count,1000);
 const restored=await fixture(t,kind,{saved:f.saved()});assert.equal(restored.c.snapshot().completionVerified,true);
});

test('terminal navigation follows the configured positive cap rather than a hard-coded 1000',async t=>{
 const f=await fixture(t,'feedError',{limit:57});await f.check();assert.deepEqual(f.calls,['retry']);f.invariant();
 f.set(next);await f.check();assert.equal(f.saved().completionVerification.count,57);assert.equal(f.c.session.count,57);
});

for(const kind of ['feedLoading','feedError','home'])test(kind+' recovery requires the exact armed final Like and ordinary background configuration',async t=>{
 const variants={
  paused:c=>{c.session.status='paused'},disarmed:c=>{c.verificationArmed=false},
  unissued:c=>{c.lastAction.issued=false},confirmation:c=>{c.lastAction.confirmation={screenKey:'confirmation',issued:false}},
  actionRun:c=>{c.lastAction.runId='other-run'},actionCount:c=>{c.lastAction.count=999},actionKind:c=>{c.lastAction.kind='pass'},
  reserved:c=>{c.reservedCount=999},history:c=>{c.verificationProgress.count=998},historyRun:c=>{c.verificationProgress.runId='other-run'},
  budget:c=>{c.config.swipe.maxSwipes=999},background:c=>{c.config.swipe.allowBackground=false},
  sessionBackground:c=>{c.session.config.allowBackground=false},ratio:c=>{c.session.config.likeRatio=0},
  opener:c=>{c.openerArmed=true},autoSend:c=>{c.config.autoSend=true},autoOpeners:c=>{c.config.autoOpeners=true},
  timeOnly:c=>{c.session.completionReason='time'},draft:c=>{c.draft={text:'Unsent fixture'}}
 };
 for(const [name,mutate]of Object.entries(variants)){
  const f=await fixture(t,kind);mutate(f.c);const guard=structuredClone(f.c.lastAction);
  if(name==='draft')await assert.rejects(f.check(),/changed/);else await f.check();
  assert.deepEqual(f.calls,[],name);assert.deepEqual(f.c.lastAction,guard,name);assert.equal(f.c.session.count,1000,name);
 }
 const unmanaged=await fixture(t,kind);unmanaged.managed(false);await unmanaged.check();assert.deepEqual(unmanaged.calls,[]);
 const otherDevice=await fixture(t,kind);otherDevice.android.deviceIdentity=async()=>({...phone,avd:'Other'});
 await assert.rejects(otherDevice.check(),/device/i);assert.deepEqual(otherDevice.calls,[]);
});

test('unknown screens, account limits and required confirmations never borrow terminal recovery',async t=>{
 for(const card of [unknown,{...unknown,kind:'accountLimit',reason:'Your Turn Limits'},
  {...unknown,kind:'likeOffer',controls:{sendLike:{bounds:{x:1,y:2,width:3,height:4}}}}]){
  const f=await fixture(t,'feedLoading');f.set(card);await f.check();assert.deepEqual(f.calls,[]);f.invariant();
  assert.equal(f.c.snapshot().completionVerified,false);
 }
 const f=await fixture(t,'home');f.set(unknown,'unrecognized.launcher');await f.check();assert.deepEqual(f.calls,[]);
});

test('loading grace and final pre-stop read reject changed screens and revoked consent',async t=>{
 for(const moment of ['grace-screen','grace-consent','lookup-screen','lookup-consent','final-read-consent']){
  const f=await fixture(t,'feedLoading');
  f.hooks.wait=ms=>{if(ms===30000){if(moment==='grace-screen')f.set(unknown);if(moment==='grace-consent')f.consent(false)}};
  f.hooks.lookup=()=>{
   if(moment==='lookup-screen')f.set(unknown);
   if(moment==='lookup-consent')f.consent(false);
   if(moment==='final-read-consent')f.hooks.read=()=>f.consent(false);
  };
  if(moment.endsWith('consent'))await assert.rejects(f.check(),/consent/);else await f.check();
  assert.deepEqual(f.calls,[],moment);assert.equal(f.saved().loadingFeedRelaunched,false,moment);f.invariant();
 }
});

for(const kind of ['feedError','home'])test(kind+' rechecks consent after its fresh screen before dispatch',async t=>{
 const f=await fixture(t,kind);let reads=0;f.hooks.read=()=>{if(++reads===2)f.consent(false)};
 await assert.rejects(f.check(),/consent/);assert.deepEqual(f.calls,[]);f.invariant();
});

for(const kind of ['feedLoading','feedError','home'])test(kind+' recovery cancels on Pause, Stop or changed action authority during its reads',async t=>{
 for(const mutation of ['pause','stop','config','budget','pending','count','binding','ledger','disarm']){
  const f=await fixture(t,kind);let reads=0;
  f.hooks.read=async()=>{
   if(++reads!==2)return;
   if(mutation==='pause'||mutation==='stop')await f.c.request(mutation);
   if(mutation==='config')f.c.config.autoSend=true;
   if(mutation==='budget')f.c.session.config.maxSwipes=1001;
   if(mutation==='pending')f.c.lastAction={...f.c.lastAction,identity:'changed'};
   if(mutation==='count')f.c.session.count=1001;
   if(mutation==='binding')f.c.binding={...phone,avd:'changed'};
   if(mutation==='ledger')f.c.verificationProgress.count=998;
   if(mutation==='disarm')f.c.verificationArmed=false;
  };
  await assert.rejects(f.check(),/canceled|changed/,mutation);assert.deepEqual(f.calls,[],mutation);
  assert.ok(f.c.lastAction,mutation);assert.equal(f.c.snapshot().completionVerified,false,mutation);
 }
});

for(const kind of ['feedLoading','feedError','home'])test(kind+' reservation storage failure blocks native input and retains the pending Like',async t=>{
 const f=await fixture(t,kind),key=kind==='feedLoading'?'nextFeedRefreshAt':kind==='feedError'?'nextFeedRetryAt':'nextHomeLaunchAt';
 const before=f.saved();f.hooks.write=value=>{if(value[key]>0)throw Error('Fixture storage failure')};
 await assert.rejects(f.check(),/storage failure/);assert.deepEqual(f.calls,[]);assert.ok(f.c.storageError);
 assert.deepEqual(f.saved().pendingAction,before.pendingAction);assert.deepEqual(f.saved().verificationProgress,before.verificationProgress);
});

test('loading relaunch-marker storage failure blocks force-stop even after reserving the cooldown',async t=>{
 const f=await fixture(t,'feedLoading');f.hooks.write=value=>{if(value.loadingFeedRelaunched)throw Error('Marker storage failure')};
 await assert.rejects(f.check(),/storage failure/);assert.deepEqual(f.calls,[]);assert.equal(f.saved().loadingFeedRelaunched,false);
 assert.ok(f.saved().nextFeedRefreshAt>0);assert.ok(f.saved().pendingAction);assert.equal(f.saved().verificationProgress.count,999);
});

for(const kind of ['feedLoading','feedError','home'])test(kind+' uncertain acknowledgement retains its durable cooldown across restart without an immediate replay',async t=>{
 const f=await fixture(t,kind);f.hooks.input=()=>{throw Object.assign(Error('Fixture acknowledgement lost'),{code:'ANDROID_COMMAND_TIMEOUT'})};
 if(kind==='feedError')await assert.rejects(f.check(),/acknowledgement/);else await f.check();
 assert.equal(f.calls.length,1);f.invariant();await f.check();assert.equal(f.calls.length,1);
 const restored=await fixture(t,kind,{saved:f.saved()});await restored.check();assert.deepEqual(restored.calls,[]);restored.invariant();
 if(kind==='feedLoading'){
  restored.advance(600000);await restored.check();assert.deepEqual(restored.calls,[],'A spent loading episode stays spent after cooldown');
  restored.set(retry);await restored.check();assert.deepEqual(restored.calls,['retry']);
  restored.set(loading);restored.advance(600000);await restored.check();assert.deepEqual(restored.calls,['retry'],'Retry does not rearm loading');
 }
 restored.set(next);await restored.check();assert.equal(restored.c.snapshot().completionVerified,true);
 assert.equal(restored.saved().verificationProgress.count,1000);assert.equal(restored.c.session.count,1000);
});

test('loading launcher lookup failure spends only cooldown and permits one later guarded relaunch',async t=>{
 const f=await fixture(t,'feedLoading');f.hooks.lookup=()=>{throw Object.assign(Error('Lookup timeout'),{code:'ANDROID_COMMAND_TIMEOUT'})};
 await f.check();assert.deepEqual(f.calls,[]);assert.equal(f.saved().loadingFeedRelaunched,false);
 const restored=await fixture(t,'feedLoading',{saved:f.saved()});await restored.check();assert.deepEqual(restored.calls,[]);
 restored.advance(600000);await restored.check();assert.deepEqual(restored.calls,['refresh']);restored.invariant();
});

for(const kind of ['feedLoading','feedError','home'])test(kind+' revalidates action authority after the durable navigation reservation',async t=>{
 const f=await fixture(t,kind),key=kind==='feedLoading'?'nextFeedRefreshAt':kind==='feedError'?'nextFeedRetryAt':'nextHomeLaunchAt';
 f.hooks.write=value=>{if(value[key]>0)f.c.verificationArmed=false};
 await assert.rejects(f.check());assert.deepEqual(f.calls,[]);assert.ok(f.c.lastAction);assert.equal(f.c.session.count,1000);
 assert.equal(f.c.verificationProgress.count,999);
});

test('loading final launcher callback cannot dispatch after Pause or configuration changes',async t=>{
 for(const mutation of ['pause','config','marker']){
  const f=await fixture(t,'feedLoading');
  f.hooks.lookup=async()=>{
   if(mutation==='pause')await f.c.request('pause');
   if(mutation==='config')f.c.config.autoSend=true;
   if(mutation==='marker')f.hooks.write=value=>{if(value.loadingFeedRelaunched)f.c.config.autoSend=true};
  };
  await assert.rejects(f.check());assert.deepEqual(f.calls,[],mutation);assert.ok(f.c.lastAction);assert.equal(f.c.session.count,1000);
 }
});
