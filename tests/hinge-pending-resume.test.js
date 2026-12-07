'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const Config=require('../desktop/mobile-config.cjs');
const parse=require('../desktop/mobile-screen.cjs').readScreen;
const video=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-tall-video-clock.xml'),'utf8');
const phone={serial:'emulator-5554',avd:'SpicySwipe_Phone_API_36'};
const next={platform:'hinge',kind:'profile',name:'Next',identity:'next-evidence',screenKey:'next',photos:[],prompts:[],controls:{},composerText:''};

async function fixture(t,{saved:initial}={}){
 let saved=initial&&structuredClone(initial),clock=1000000,raw=video,foreground='co.hinge.app',consent=true,managed=true;
 const inputs=[],records=[],reads=[],waits=[],hooks={};let c;
 const forbidden=operation=>async()=>{inputs.push(operation);throw Error('Resume must not navigate or vote');};
 const android={serial:phone.serial,inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>{await hooks.binding?.();return {...phone}},
  hierarchy:async()=>{await hooks.read?.();reads.push(true);return {xml:raw,foreground}},
  scrollProfile:forbidden('scroll'),wheelDiscover:forbidden('wheel'),tapControl:forbidden('tap'),
  swipeProfile:forbidden('swipe'),refreshFeed:forbidden('refresh'),type:forbidden('type')};
 c=new Controller({android,platform:'hinge',readScreen:(xml,o)=>typeof xml==='string'?parse(xml,o):structuredClone(xml),
  isManagedPhone:binding=>managed&&binding?.serial===phone.serial&&binding?.avd===phone.avd,
  wait:async ms=>{clock+=ms},
  service:{request:async(action,data)=>{
   if(action==='load'){await hooks.load?.();return {sidebarConsentGiven:consent,mobileConfig:{}};}
   assert.equal(action,'record');records.push(data);await hooks.record?.();
  }},checkpointStore:{read:()=>saved,write:value=>{hooks.write?.(value);saved=structuredClone(value)}}});
 t.after(()=>{c.shuttingDown=true;clearTimeout(c.verificationTimer);c.session.controller?.abort();c.session.epoch++;c.session.status='paused'});
 await c.request('status');c.session.now=()=>clock;
 c.session.wait=(ms,signal)=>new Promise(resolve=>{const entry={ms,release:resolve};waits.push(entry);signal.addEventListener('abort',resolve,{once:true})});
 if(!initial){
  c.config=Config.normalize({mode:'like',autoOpeners:false,autoSend:false,swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true,breaksEnabled:false}});
  Object.assign(c.session,{status:'paused',phase:'paused',runId:'pending-original-run',count:106,endsAt:null,
   config:{...c.config.swipe},nextBreakAt:125,breakUntil:null});
  c.binding={...phone};c.reservedCount=106;c.verificationArmed=false;
  c.lastAction={kind:'like',identity:'previous-evidence',name:'Previous',runId:c.session.runId,sessionEndsAt:null,count:106,issued:true,createdAt:clock-60000};
  c.verificationProgress={runId:c.session.runId,count:105};c.persist();
 }
 const guard=()=>({resumeRunId:c.session.runId,expectedResumeEpoch:c.resumeRevision});
 return {c,android,inputs,records,reads,waits,hooks,guard,resume:data=>c.request('start',data||guard()),saved:()=>structuredClone(saved),
  set:(screen,fg='co.hinge.app')=>{raw=screen;foreground=fg},consent:value=>{consent=value},managed:value=>{managed=value}};
}
function retained(before,after){
 for(const key of ['pendingAction','verificationProgress','completionVerification','binding','config','nextFeedRefreshAt','nextFeedRetryAt','nextHomeLaunchAt','loadingFeedRelaunched'])assert.deepEqual(after[key],before[key],key);
 for(const key of ['runId','count','limit','endsAt','config','nextBreakAt','breakUntil'])assert.deepEqual(after.session[key],before.session[key],key);
}
async function workerTurn(f){f.waits.shift().release();await new Promise(resolve=>setImmediate(resolve));await f.c.drain()}

test('guarded Hinge Resume defers captured unidentified video to the same worker without any navigation',async t=>{
 const card=parse(video,{foreground:'co.hinge.app'});assert.equal(card.kind,'profile');assert.equal(card.identity,null);
 assert.match(card.recoveryChromeKey,/^[a-f0-9]{64}$/);assert.equal(card.reviewScrollSurface,null);assert.equal(card.reviewWheelPoint,null);
 const f=await fixture(t),before=f.saved();
 f.c.identifyProfile=async()=>assert.fail('Resume cannot perform identity navigation');
 const result=await f.resume();assert.equal(result.session.status,'running');assert.equal(result.session.count,106);
 assert.equal(result.verifiedCount,105);assert.equal(result.hasPendingAction,true);retained(before,f.saved());
 assert.deepEqual(f.inputs,[]);assert.equal(f.reads.length,1);assert.equal(f.records.length,1);assert.equal(f.waits.length,1);
 assert.equal(f.saved().verificationArmed,true);
});

test('real resumed scheduler retains its pending budget until two verified observations after guarded recovery',async t=>{
 const f=await fixture(t),before=f.saved();let identified=0;
 f.android.refreshFeed=async(platform,valid,_wait,beforeStop)=>{
  assert.equal(platform,'hinge');assert.ok(valid());assert.ok(f.saved().nextFeedRefreshAt>f.c.session.now());
  assert.deepEqual(f.saved().pendingAction,before.pendingAction);await beforeStop();assert.ok(valid());
  f.inputs.push('refresh');f.set(next);
 };
 f.hooks.read=()=>{if(f.inputs.length){identified++;assert.deepEqual(f.c.lastAction,before.pendingAction)}};
 await f.resume();assert.deepEqual(f.inputs,[]);
 await workerTurn(f);
 assert.deepEqual(f.inputs,['refresh']);assert.equal(identified,2);assert.equal(f.c.lastAction,null);
 assert.equal(f.c.session.count,106);assert.equal(f.c.reservedCount,106);assert.equal(f.c.verificationProgress.count,106);
 assert.equal(f.c.session.runId,before.session.runId);assert.equal(f.c.session.config.maxSwipes,1000);assert.equal(f.c.session.endsAt,null);
 assert.equal(f.waits.length,1);assert.equal(f.waits[0].ms,1000);
});

test('pending Resume preserves saved cooldown through real controller restoration and does not refresh early',async t=>{
 const original=await fixture(t);original.c.nextFeedRefreshAt=original.c.session.now()+300000;original.c.persist();
 const f=await fixture(t,{saved:original.saved()}),before=f.saved();await f.resume();retained(before,f.saved());
 await workerTurn(f);assert.deepEqual(f.inputs,[]);retained(before,f.saved());
 assert.equal(f.c.session.phase,'verifying previous action');assert.equal(f.c.session.status,'running');
});

test('guarded pending Resume permits a safe unidentified route but still leaves all movement to its worker',async t=>{
 const f=await fixture(t),card=parse(video,{foreground:'co.hinge.app'});
 card.reviewScrollSurface={x:40,y:137,width:640,height:400};f.set(card);
 await f.resume();assert.equal(f.c.session.status,'running');assert.deepEqual(f.inputs,[]);
});

test('issued pending Resume excludes malformed or changed authority without navigation',async t=>{
 const variants={
  unissued:c=>{c.lastAction.issued=false},confirmation:c=>{c.lastAction.confirmation={screenKey:'offer',issued:false}},
  kind:c=>{c.lastAction.kind='pass'},run:c=>{c.lastAction.runId='other'},count:c=>{c.lastAction.count=105},
  deadline:c=>{c.lastAction.sessionEndsAt=123},reserved:c=>{c.reservedCount=105},history:c=>{c.verificationProgress.count=104},
  historyRun:c=>{c.verificationProgress.runId='other'},budget:c=>{c.config.swipe.maxSwipes=2000},
  ratio:c=>{c.config.swipe.likeRatio=.5},sessionRatio:c=>{c.session.config.likeRatio=.5},mode:c=>{c.config.mode='comment'},
  autoSend:c=>{c.config.autoSend=true},autoOpeners:c=>{c.config.autoOpeners=true},opener:c=>{c.openerArmed=true},
  draft:c=>{c.draft={text:'unsent'}},photo:c=>{c.selectedPhoto={key:'selected'}},prompt:c=>{c.selectedPrompt={key:'selected'}},
  review:c=>{c.reviewContext={identity:'manual'}},storage:c=>{c.storageError='failed'},noStore:c=>{c.checkpointStore=null},
  noIdentity:c=>{c.lastAction.identity=''},background:c=>{c.visible=false;c.config.swipe.allowBackground=false},
  sessionBackground:c=>{c.session.config.allowBackground=false},missingName:c=>{c.lastAction.name=''}
 };
 for(const [name,mutate]of Object.entries(variants)){
  const f=await fixture(t);mutate(f.c);const pending=structuredClone(f.c.lastAction);
  await assert.rejects(f.resume(),undefined,name);assert.equal(f.c.session.status,'paused',name);
  assert.deepEqual(f.inputs,[],name);assert.deepEqual(f.c.lastAction,pending,name);assert.equal(f.records.length,0,name);
 }
 const f=await fixture(t);f.managed(false);await assert.rejects(f.resume());assert.deepEqual(f.inputs,[]);
});

test('pending Resume rejects foreign screens, account restrictions, editors and unowned profile chrome',async t=>{
 for(const mode of ['foreign','account','login','noChrome','composer','send','typed','photo','prompt','malformedWheel']){
  const f=await fixture(t),card=parse(video,{foreground:'co.hinge.app'});let fg='co.hinge.app';
  if(mode==='foreign'){card.kind='blocked';fg='other.app'}
  if(mode==='account'){card.kind='accountLimit';card.reason='Your Turn Limits'}
  if(mode==='login')card.kind='blocked';if(mode==='noChrome')delete card.recoveryChromeKey;
  if(mode==='composer')card.controls.composer={key:'editor'};if(mode==='send')card.controls.sendLike={key:'send'};
  if(mode==='typed')card.composerText='unsent';
  if(mode==='photo')card.photos=[{key:'actionable',like:{key:'like'}}];if(mode==='prompt')card.prompts=[{text:'unidentified'}];
  if(mode==='malformedWheel')card.reviewWheelPoint={x:1,y:2};
  f.set(card,fg);await assert.rejects(f.resume(),undefined,mode);assert.equal(f.c.session.status,'paused',mode);
  assert.deepEqual(f.inputs,[],mode);assert.equal(f.records.length,0,mode);
 }
});

test('late Resume ownership changes abort before navigation or session start',async t=>{
 for(const sameName of [false,true])for(const mode of ['pause','stop','epoch','count','guard','config','binding','input']){
  const f=await fixture(t),data=f.guard();let once=true;
  if(sameName){
   const card=parse(video,{foreground:'co.hinge.app'}),surface={x:40,y:137,width:640,height:400};
   Object.assign(card,{name:f.c.lastAction.name,scrollSurface:surface,reviewScrollSurface:surface});f.set(card);
  }
  f.hooks.read=async()=>{if(!once)return;once=false;
   if(mode==='pause'||mode==='stop')await f.c.request(mode);
   if(mode==='epoch')f.c.resumeRevision++;if(mode==='count')f.c.session.count++;
   if(mode==='guard')f.c.lastAction={...f.c.lastAction,identity:'different'};
   if(mode==='config')f.c.config.scrollMax++;if(mode==='binding')f.c.binding={...phone,avd:'changed'};
   if(mode==='input')f.android.cancelInput();
  };
  await assert.rejects(f.resume(data),undefined,mode);assert.notEqual(f.c.session.status,'running',mode);assert.deepEqual(f.inputs,[],mode);assert.equal(f.records.length,0,mode);
 }
});

test('lost Resume acknowledgement and duplicate guarded Start never dispatch a second start or action',async t=>{
 for(const lost of [false,true]){
  const f=await fixture(t),data=f.guard(),before=f.saved();
  if(lost)f.hooks.record=()=>{throw Error('lost acknowledgement')};
  if(lost)await assert.rejects(f.resume(data),/lost acknowledgement/);else await f.resume(data);
  assert.equal(f.c.session.status,'running');const reads=f.reads.length;
  await f.resume(data);assert.equal(f.reads.length,reads);assert.equal(f.records.length,1);
  assert.deepEqual(f.inputs,[]);retained(before,f.saved());assert.equal(f.waits.length,1);
 }
});

test('wrong resume observation, consent and expired profile budget cannot use pending deferral',async t=>{
 for(const mode of ['run','epoch','consent','cap','deadline']){
  const f=await fixture(t),data=f.guard();
  if(mode==='run')data.resumeRunId='other';if(mode==='epoch')data.expectedResumeEpoch++;
  if(mode==='consent')f.consent(false);if(mode==='cap')f.c.session.config.maxSwipes=106;
  if(mode==='deadline')f.c.session.endsAt=f.c.session.now()-1;
  await assert.rejects(f.resume(data),undefined,mode);assert.notEqual(f.c.session.status,'running',mode);
  assert.deepEqual(f.inputs,[],mode);assert.equal(f.records.length,0,mode);
 }
});

test('an already-issued confirmation and an optional existing deadline retain the same Resume budget',async t=>{
 const f=await fixture(t);
 f.c.config.swipe.sessionMinutes=f.c.session.config.sessionMinutes=30;
 f.c.session.endsAt=f.c.session.now()+600000;f.c.lastAction.sessionEndsAt=f.c.session.endsAt;
 f.c.lastAction.confirmation={screenKey:'already-confirmed',issued:true};f.c.persist();const before=f.saved();
 await f.resume();retained(before,f.saved());assert.deepEqual(f.inputs,[]);assert.equal(f.c.session.status,'running');
});

test('ordinary and fresh Start still require their normal identity preparation',async t=>{
 for(const mode of ['ordinary','fresh']){
  const f=await fixture(t);let preparations=0;
  f.c.identifyProfile=async()=>{preparations++;throw Error('ordinary identity preparation')};
  let data={};
  if(mode==='fresh'){
   f.c.session.status=f.c.session.phase='idle';f.c.session.runId=null;f.c.session.count=f.c.reservedCount=0;
   f.c.lastAction=null;f.c.verificationProgress=null;
   data={freshRunGuard:{expectedStatus:'idle',expectedRunId:null,expectedCount:0,expectedResumeEpoch:f.c.resumeRevision}};
  }
  await assert.rejects(f.c.request('start',data),/ordinary identity preparation/);assert.equal(preparations,1);
  assert.deepEqual(f.inputs,[]);assert.equal(f.records.length,0);assert.notEqual(f.c.session.status,'running');
 }
});

test('same-name guarded Resume retains ordinary safe identity review and its pending Like',async t=>{
 const f=await fixture(t),before=f.saved(),card=parse(video,{foreground:'co.hinge.app'});
 const surface={x:40,y:137,width:640,height:400};
 Object.assign(card,{name:f.c.lastAction.name,scrollSurface:surface,reviewScrollSurface:surface});f.set(card);
 f.android.scrollProfile=async(options,valid)=>{
  assert.ok(valid());assert.deepEqual(options.surface,surface);f.inputs.push('scroll');
  f.set({...next,name:card.name,identity:'same-name-static-evidence'});
 };
 await f.resume();assert.equal(f.c.session.status,'running');assert.deepEqual(f.inputs,['scroll']);
 retained(before,f.saved());assert.equal(f.c.lastAction.name,card.name);assert.equal(f.c.verificationProgress.count,105);
 assert.equal(f.records.length,1);assert.equal(f.reads.length,3);
});

test('failed Resume persistence cannot start worker recovery or spend another profile',async t=>{
 const f=await fixture(t),before=f.saved();
 f.hooks.write=value=>{if(value.session.status==='running')throw Error('checkpoint unavailable')};
 await assert.rejects(f.resume(),/checkpoint unavailable/);
 assert.equal(f.c.session.status,'error');assert.equal(f.c.session.count,106);assert.equal(f.c.reservedCount,106);
 assert.deepEqual(f.c.lastAction,before.pendingAction);assert.deepEqual(f.c.verificationProgress,before.verificationProgress);
 assert.deepEqual(f.inputs,[]);assert.equal(f.records.length,0);assert.equal(f.waits.length,1);
 await workerTurn(f);assert.deepEqual(f.inputs,[]);assert.equal(f.c.session.count,106);
});
