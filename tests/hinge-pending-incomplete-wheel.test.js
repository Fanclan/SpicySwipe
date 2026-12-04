const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const fixture=name=>fs.readFileSync(path.join(__dirname,'fixtures/mobile',name),'utf8');
const stalled=fixture('hinge-video-incomplete-wheel.xml'),identified=fixture('hinge-profile.xml');

async function setup({endpoint=stalled,result=identified,modify,loseAck=false}={}){
 let current=endpoint,saved,now=100000,settings={sidebarConsentGiven:true,mobileConfig:{}},refreshes=0,confirmedReads=0;
 const android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'emulator-5554',avd:'Example_Hinge'}),
  hierarchy:async()=>{
   if(refreshes){confirmedReads++;assert.ok(saved.pendingAction);assert.equal(saved.verificationProgress.count,413);}
   return {xml:typeof current==='function'?current(confirmedReads):current,foreground:'co.hinge.app'};
  },
  wheelDiscover:async()=>assert.fail('A point without motion landmarks cannot authorize a wheel input'),
  scrollProfile:async()=>assert.fail('No safe touch route exists'),
  tapControl:async()=>assert.fail('No Like, Skip, Unmute, or banner input'),type:async()=>assert.fail('No message'),
  refreshFeed:async(platform,valid,_wait,beforeStop)=>{
   assert.equal(platform,'hinge');assert.equal(valid(),true);assert.equal(c.session.status,'paused');
   assert.deepEqual(saved.pendingAction,initial.pendingAction);assert.equal(saved.session.count,414);
   assert.equal(saved.nextFeedRefreshAt,now+300000);
   await beforeStop();assert.equal(valid(),true);refreshes++;current=result;
   if(loseAck)throw Object.assign(Error('Refresh acknowledgement lost'),{code:'ANDROID_COMMAND_TIMEOUT'});
  }};
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save'){settings={...settings,...data};return settings;}
  assert.fail('No generation or voting request');
 }};
 const c=new Controller({android,service,platform:'hinge',readScreen:(xml,options)=>{
  const s=readScreen(xml,options);if(xml===endpoint&&modify)modify(s);return s;
 },readEvidence:async()=>({hashes:[]}),wait:async()=>{},isManagedPhone:b=>b.avd==='Example_Hinge',
 checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:true,allowBackground:true}});
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'incomplete-wheel-run',count:414,endsAt:null,config:{...c.config.swipe}});
 c.session.now=()=>now;c.reservedCount=414;c.verificationProgress={runId:c.session.runId,count:413};
 c.binding=await android.deviceIdentity();
 const guard=c.lastAction={kind:'like',identity:'previous-static-identity',name:'Previous',issued:true,
  runId:c.session.runId,sessionEndsAt:null,count:414,createdAt:1000};
 c.persist();const initial=structuredClone(saved);
 const run=()=>{const s=c.snapshot();return c.request('verifyPending',{
  expectedRunId:s.session.runId,expectedCount:s.session.count,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken});};
 return {c,android,guard,initial,run,saved:()=>saved,refreshes:()=>refreshes,reads:()=>confirmedReads,
  advance:ms=>{now+=ms},set:value=>{current=value}};
}

test('an incomplete Hinge wheel point allows a native refresh and still needs two identified transition reads',async()=>{
 const screen=readScreen(stalled,{foreground:'co.hinge.app'});
 assert.equal(screen.kind,'profile');assert.equal(screen.identity,null);
 assert.deepEqual(screen.photos,[]);assert.deepEqual(screen.prompts,[]);
 assert.ok(Object.values(screen.controls).every(value=>value===null));
 assert.deepEqual(screen.reviewWheelPoint,{x:244,y:189});assert.equal(screen.reviewScrollFrame,null);
 assert.equal(screen.reviewScrollSurface,null);assert.equal(screen.recoveryDrag,undefined);
 assert.match(screen.recoveryChromeKey,/^[a-f0-9]{64}$/);
 const x=await setup(),result=await x.run();
 assert.equal(x.refreshes(),1);assert.equal(x.reads(),2);assert.equal(result.hasPendingAction,false);
 assert.equal(result.verifiedCount,414);assert.equal(result.session.count,414);assert.equal(result.session.limit,1000);
 assert.equal(result.session.runId,'incomplete-wheel-run');assert.equal(result.session.endsAt,null);assert.equal(result.session.status,'paused');
 assert.equal(x.saved().pendingAction,null);assert.equal(x.saved().verificationProgress.count,414);
});

test('incomplete wheel refresh retains the pending Like without two stable different-name identities',async()=>{
 for(const mode of ['unidentified','same-name','unstable']){
  const result=mode==='unidentified'?stalled:mode==='same-name'?identified.replaceAll('Sample','Previous'):
   read=>read%2?identified:identified.replace('Hiking &amp; coffee.','Cycling &amp; coffee.');
  const x=await setup({result}),receipt=await x.run();
  assert.equal(x.refreshes(),1,mode);assert.equal(receipt.hasPendingAction,true,mode);
  assert.equal(x.c.lastAction,x.guard,mode);assert.deepEqual(x.saved().pendingAction,x.initial.pendingAction,mode);
  assert.equal(receipt.session.count,414,mode);assert.equal(receipt.verifiedCount,413,mode);
 }
});

test('incomplete wheel refresh saves its cooldown before a lost acknowledgement and preserves the reserved slot',async()=>{
 const x=await setup({loseAck:true});
 await assert.rejects(x.run(),/acknowledgement lost/);assert.equal(x.refreshes(),1);
 assert.deepEqual(x.saved().pendingAction,x.initial.pendingAction);assert.equal(x.saved().nextFeedRefreshAt,400000);
 x.set(stalled);await x.run();assert.equal(x.refreshes(),1);assert.equal(x.saved().session.count,414);
 assert.equal(x.saved().verificationProgress.count,413);assert.equal(x.c.lastAction,x.guard);
});

test('a complete or malformed wheel route cannot be relabeled as a missing-frame endpoint',async()=>{
 const complete={ownerKey:'owner',chromeKey:'chrome',landmarks:[
  {key:'a',x:30,y:200,width:200,height:40},{key:'b',x:30,y:300,width:200,height:40}]};
 for(const mode of ['complete','missing-frame','malformed-frame','fractional-point','missing-coordinate','negative-point','edge-point','oversized-point']){
  const x=await setup({modify:s=>{
   if(mode==='complete')s.reviewScrollFrame=complete;
   if(mode==='missing-frame')delete s.reviewScrollFrame;
   if(mode==='malformed-frame')s.reviewScrollFrame={};
   if(mode==='fractional-point')s.reviewWheelPoint.x=.5;
   if(mode==='missing-coordinate')delete s.reviewWheelPoint.y;
   if(mode==='negative-point')s.reviewWheelPoint.x=-1;
   if(mode==='edge-point')s.reviewWheelPoint={x:1,y:2};
   if(mode==='oversized-point')s.reviewWheelPoint.y=16361;
  }});
  x.c.config.swipe.scrollProfile=false;x.c.persist();
  await x.run();assert.equal(x.refreshes(),0,mode);assert.equal(x.c.lastAction,x.guard,mode);
  assert.deepEqual(x.saved().pendingAction,x.initial.pendingAction,mode);assert.equal(x.saved().verificationProgress.count,413,mode);
 }
});

test('incomplete wheel refresh rechecks its endpoint and owner immediately before native stop',async()=>{
 for(const mode of ['route','name','foreground','binding','run','guard']){
  let changed=false;
  const x=await setup({modify:s=>{
   if(changed&&mode==='route')s.reviewScrollFrame={ownerKey:'owner',chromeKey:'chrome',landmarks:[
    {key:'a',x:30,y:200,width:200,height:40},{key:'b',x:30,y:300,width:200,height:40}]};
  }}),refresh=x.android.refreshFeed;
  x.android.refreshFeed=async(...args)=>{
   changed=true;
   if(mode==='name')x.set(stalled.replace('Skip Example','Skip Another'));
   if(mode==='foreground')x.android.hierarchy=async()=>({xml:stalled,foreground:'other.app'});
   if(mode==='binding')x.android.deviceIdentity=async()=>({serial:x.android.serial,avd:'Another_Hinge'});
   if(mode==='run')x.c.session.runId='replacement-run';
   if(mode==='guard')x.c.lastAction={...x.guard,name:'Replacement'};
   await refresh(...args);
  };
  await assert.rejects(x.run(),undefined,mode);assert.equal(changed,true,mode);assert.equal(x.refreshes(),0,mode);
  assert.equal(x.saved().session.count,414,mode);assert.equal(x.saved().verificationProgress.count,413,mode);
  assert.deepEqual(x.saved().pendingAction,mode==='guard'?{...x.initial.pendingAction,name:'Replacement'}:x.initial.pendingAction,mode);
 }
});
