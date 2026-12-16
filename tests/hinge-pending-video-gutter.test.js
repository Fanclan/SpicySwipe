'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-pending-video-gutter.xml'),'utf8');
const actualAfter=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-pending-video-gutter-after.xml'),'utf8');
const actualClipped=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-pending-video-gutter-clipped.xml'),'utf8');
const mutedBanner=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-video-muted-banner.xml'),'utf8');
const identified=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-profile.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const tick=(value,n)=>value.replace(/Elapsed time: \d+ seconds?/g,'Elapsed time: '+n+' seconds');
const mutate=(source,index,attrs)=>{
 let seen=0;return source.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  for(const [key,value]of Object.entries(attrs)){
   const pattern=new RegExp(' '+key+'="[^"]*"');
   tag=pattern.test(tag)?tag.replace(pattern,' '+key+'="'+value+'"'):tag.replace(/(\/?>)$/,' '+key+'="'+value+'"$1');
  }
  return tag;
 });
};
// Synthetic motion within the same clipped native structure. It is a controller
// contract fixture, not an observation of the phone after a wheel command.
function moveLower(distance){
 let seen=0;return xml.replace(/<node\b[^>]*>/g,tag=>{
  const i=seen++;if(i<33||i>48)return tag;
  return tag.replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/,(_all,x,y,right,bottom)=>
   `bounds="[${x},${Number(y)-distance}][${right},${[37,38,39].includes(i)?Math.min(1280,Number(y)-distance+1137):Number(bottom)===1112?bottom:Number(bottom)-distance}]"`);
 });
}
const afterXml=moveLower(16);
// Synthetic continuation of the measured native role relationships. The promo
// keeps its existing reported sizes here; no later phone frame is claimed.
function moveClipped(distance){
 let seen=0;return actualClipped.replace(/<node\b[^>]*>/g,tag=>{
  const i=seen++,removeTop=220-distance<=89;
  if(i<22||i>43)return tag;
  if(i===29&&removeTop)return '';
  if(removeTop&&[30,31].includes(i))tag=tag.replace(/drawing-order="\d+"/,`drawing-order="${i===30?1:2}"`);
  return tag.replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/,(_all,x,y,right,bottom)=>
   `bounds="[${x},${i<=28||i===29?y:Number(y)-distance}][${right},${Number(bottom)-distance}]"`);
 });
}
const passive=s=>{
 assert.equal(s.kind,'profile');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.equal(s.reviewScrollSurface,null);assert.equal(s.reviewWheelPoint,null);assert.equal(s.reviewScrollFrame,null);
};

test('the pending video anchor tolerates trailing name whitespace without authorizing any action',()=>{
 const spaced=xml.replace('Sample&apos;s video','Sample &apos;s video'),s=read(spaced);
 assert.notEqual(spaced,xml);passive(s);
 assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624});
 assert.ok(!read(spaced.replace('Sample &apos;s video','Other &apos;s video')).pendingVideoWheel);
});

test('the captured 59px endpoint exposes only a pending-only gutter route with two independent full-bounds landmarks',()=>{
 const s=read(xml);passive(s);
 assert.deepEqual(s.pendingVideoWheel.point,{x:24,y:624});
 assert.equal(s.pendingVideoWheel.frame.chromeKey,s.recoveryChromeKey);
 assert.deepEqual(s.pendingVideoWheel.frame.landmarks.map(({key,...bounds})=>bounds),[
  {x:40,y:236,width:640,height:240},{x:585,y:268,width:63,height:48},
 ]);
 assert.equal(new Set(s.pendingVideoWheel.frame.landmarks.map(m=>m.key)).size,2);
 const after=read(afterXml);passive(after);
 for(const mark of s.pendingVideoWheel.frame.landmarks){
  const moved=after.pendingVideoWheel.frame.landmarks.find(m=>m.key===mark.key);
  assert.deepEqual({...moved,y:mark.y},mark);assert.equal(mark.y-moved.y,16);
 }
});

test('only the proved lower video clock is normalized while meaningful geometry stays fresh-sensitive',async()=>{
 let current=xml;
 const c=new Controller({platform:'hinge',service:{},android:{serial:'fixture',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('No vote'),
  wheelDiscover:async()=>assert.fail('A freshness read must not navigate')}});
 const t=c.token(),before=await c.read(t);
 for(const seconds of [0,1,9,59,120]){current=tick(xml,seconds);assert.deepEqual(await c.fresh(before,t),before);}
 current=mutate(tick(xml,9),43,{bounds:'[586,268][649,316]'});
 await assert.rejects(c.fresh(before,t),{code:'MOBILE_SCREEN_CHANGED'});
});

test('the actual 88-to-80-node wheel pair retains two independently translated reported rectangles after the upper video disappears',()=>{
 const before=read(xml),after=read(actualAfter);passive(before);passive(after);
 assert.deepEqual(after.pendingVideoWheel.point,{x:24,y:624});
 assert.equal(before.pendingVideoWheel.frame.ownerKey,after.pendingVideoWheel.frame.ownerKey);
 assert.equal(before.pendingVideoWheel.frame.chromeKey,after.pendingVideoWheel.frame.chromeKey);
 for(const mark of before.pendingVideoWheel.frame.landmarks){
  const moved=after.pendingVideoWheel.frame.landmarks.find(n=>n.key===mark.key);assert.ok(moved);
  assert.deepEqual([moved.x,moved.width,moved.height],[mark.x,mark.width,mark.height]);assert.equal(mark.y-moved.y,128);
 }
 // This is the reported full native rectangle, partly hidden by the viewport.
 // It is measurement-only; no rectangle is reconstructed from clipped pixels.
 assert.ok(after.pendingVideoWheel.frame.landmarks.some(n=>n.x===40&&n.y===108&&n.width===640&&n.height===240));
 assert.ok(after.pendingVideoWheel.frame.landmarks.some(n=>n.x===585&&n.y===140&&n.width===63&&n.height===48));
 for(const seconds of [0,1,9,59])assert.deepEqual(read(tick(actualAfter,seconds)),after);
});

async function setup(mode='valid',beforeInput,initial=xml){
 let current=mode==='actual2'?actualAfter:mode==='dual'?moveClipped(128):mode==='handoff'?moveClipped(512):initial,
  saved,settings={sidebarConsentGiven:true,mobileConfig:{}},reads=0;
 const points=[],endpoint=Error('Synthetic endpoint reached after independently verified motion');
 const android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'emulator-5554',avd:'Example_Hinge'}),
  hierarchy:async()=>{reads++;return {xml:current,foreground:'co.hinge.app'}},
  scrollProfile:async()=>assert.fail('No touch path through clickable video'),
  tapControl:async()=>assert.fail('No Like, Skip, or video control'),type:async()=>assert.fail('No message'),
  refreshFeed:async()=>assert.fail('A proved gutter must not restart the app'),
  wheelDiscover:async(point,valid)=>{
   if(beforeInput)beforeInput(c);
   if(!valid())throw Error('Ownership changed before native input');
   assert.deepEqual(saved.pendingAction,original.pendingAction);assert.equal(saved.session.count,324);
   assert.equal(saved.verificationProgress.count,323);assert.equal(saved.nextFeedRefreshAt,c.session.now()+300000);
   points.push({...point});if(points.length===2&&!['budget','identified','lost'].includes(mode))throw endpoint;
   current=mode==='stationary'?xml:mode==='budget'?moveLower(points.length*4):mode==='identified'?identified:mode==='actual'?actualAfter:mode==='actual2'?actualClipped:mode==='handoff'?moveClipped(640):afterXml;
   if(mode==='lost')throw Object.assign(Error('Wheel acknowledgment lost'),{code:'ANDROID_COMMAND_TIMEOUT'});
  }};
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save'){settings={...settings,...data};return settings;}
  assert.fail('No generation, record or voting request');
 }};
 const parse=(value,options)=>{
  const s=readScreen(value,options);
  if(value===afterXml&&s.pendingVideoWheel){
   if(mode==='missing')delete s.pendingVideoWheel;
   if(mode==='owner')s.pendingVideoWheel.frame.ownerKey='a'.repeat(64);
   if(mode==='reflow')s.pendingVideoWheel.frame.landmarks[0].y-=10;
  }
  return s;
 };
 const c=new Controller({android,service,platform:'hinge',readScreen:parse,wait:async()=>{},
  isManagedPhone:b=>b.avd==='Example_Hinge',checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',autoOpeners:false,autoSend:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:true,allowBackground:true}});
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'original-video-run',count:324,endsAt:null,config:{...c.config.swipe}});
 c.session.now=()=>100000;c.reservedCount=324;c.verificationProgress={runId:c.session.runId,count:323};
 c.binding=await android.deviceIdentity();
 const guard=c.lastAction={kind:'like',identity:'previous-static-profile',name:'Previous',issued:true,
  runId:c.session.runId,sessionEndsAt:null,count:324,createdAt:1};
 c.persist();const original=structuredClone(saved);
 const run=()=>{const s=c.snapshot();return c.request('verifyPending',{
  expectedRunId:s.session.runId,expectedCount:s.session.count,expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken});};
 return {c,guard,original,points,endpoint,run,saved:()=>saved,reads:()=>reads};
}

test('pending verification reserves its durable cooldown before gutter motion and keeps the issued Like after supported movement',async()=>{
 const x=await setup();await assert.rejects(x.run(),error=>error===x.endpoint);
 assert.deepEqual(x.points,[{x:24,y:624},{x:24,y:624}]);
 assert.equal(x.c.lastAction,x.guard);assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);
 assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
 assert.equal(x.saved().session.limit,1000);assert.equal(x.saved().session.endsAt,null);
});

test('the real pending controller continues across the actual observed 128px wheel transition without replaying the Like',async()=>{
 const x=await setup('actual');await assert.rejects(x.run(),error=>error===x.endpoint);
 assert.deepEqual(x.points,[{x:24,y:624},{x:24,y:624}]);assert.equal(x.c.lastAction,x.guard);
 assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);assert.equal(x.saved().session.count,324);
 assert.equal(x.saved().verificationProgress.count,323);assert.equal(x.saved().nextFeedRefreshAt,400000);
});

test('the actual second wheel loses its clock but retains two independently moved full footer measurements',async()=>{
 const before=read(actualAfter),after=read(actualClipped);
 assert.equal(after.identity,null);assert.deepEqual(after.photos,[]);assert.deepEqual(after.prompts,[]);
 assert.ok(Object.values(after.controls).every(value=>value===null));
 assert.equal(after.reviewScrollSurface,null);assert.equal(after.reviewScrollFrame,null);
 assert.deepEqual(after.pendingVideoWheel.point,{x:24,y:624});
 assert.equal(before.pendingVideoWheel.frame.ownerKey,after.pendingVideoWheel.frame.ownerKey);
 const marks=after.pendingVideoWheel.frame.landmarks;
 assert.deepEqual(marks.map(({key,...b})=>b),[{x:40,y:700,width:640,height:240},{x:40,y:804,width:640,height:136}]);
 for(const moved of marks){
  const start=before.pendingVideoWheel.frame.landmarks.find(n=>n.key===moved.key);assert.ok(start);
  assert.deepEqual([start.x,start.width,start.height],[moved.x,moved.width,moved.height]);assert.equal(start.y-moved.y,128);
 }
 const x=await setup('actual2');await assert.rejects(x.run(),error=>error===x.endpoint);
 assert.equal(x.points.length,2);assert.equal(x.c.lastAction,x.guard);
 assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
});

test('the no-clock native panel rejects changed clipping, paint, footer and control ownership',()=>{
 const variants=[mutate(actualClipped,22,{bounds:'[40,90][680,940]'}),mutate(actualClipped,25,{bounds:'[40,138][680,940]'}),
  mutate(actualClipped,26,{bounds:'[40,1][680,1029]'}),mutate(actualClipped,29,{bounds:'[40,89][680,219]'}),
  mutate(actualClipped,30,{bounds:'[40,701][680,940]'}),mutate(actualClipped,31,{bounds:'[40,805][680,940]'}),
  mutate(actualClipped,31,{'drawing-order':'4'}),mutate(actualClipped,35,{'content-desc':'Send a Rose'}),
  mutate(actualClipped,24,{clickable:'false'})];
 for(const candidate of variants){assert.notEqual(candidate,actualClipped);assert.equal(read(candidate).pendingVideoWheel,undefined);}
});

test('synthetic clipping retains only full observed footer roles through the bounded range',()=>{
 let previous=read(actualClipped);
 for(const distance of [128,256,384,512]){
  const next=read(moveClipped(distance));assert.ok(next.pendingVideoWheel,'distance '+distance);
  assert.equal(next.identity,null);assert.ok(Object.values(next.controls).every(value=>value===null));
  for(const moved of next.pendingVideoWheel.frame.landmarks){
   const start=previous.pendingVideoWheel.frame.landmarks.find(n=>n.key===moved.key);
   assert.ok(start);assert.equal(start.y-moved.y,128);
   assert.deepEqual([start.x,start.width,start.height],[moved.x,moved.width,moved.height]);
  }
  previous=next;
 }
 const clipped=read(moveClipped(640));assert.equal(clipped.pendingVideoWheel,undefined);
 assert.ok(clipped.reviewWheelPoint);assert.ok(clipped.reviewScrollFrame);
});

test('an adequate ordinary wheel route keeps precedence when synthetic video and promo proofs coexist',async()=>{
 const screen=read(moveClipped(128));assert.ok(screen.pendingVideoWheel);assert.ok(screen.reviewScrollFrame);
 const x=await setup('dual');await assert.rejects(x.run());
 assert.deepEqual(x.points,[screen.reviewWheelPoint]);assert.notDeepEqual(screen.reviewWheelPoint,screen.pendingVideoWheel.point);
 assert.equal(x.c.lastAction,x.guard);assert.equal(x.saved().verificationProgress.count,323);
});

test('a synthetic handoff without shared pending landmarks keeps the guard and uses the ordinary route only on the next permitted pass',async()=>{
 const x=await setup('handoff');
 // Force the initial pending route to model a lower card that has not yet
 // exposed its two ordinary text landmarks. The post-state uses the parser.
 const originalRead=x.c.readScreen;
 x.c.readScreen=(value,options)=>{const s=originalRead(value,options);if(value===moveClipped(512))s.reviewScrollFrame=null;return s;};
 await assert.rejects(x.run(),/movement was not confirmed/);assert.deepEqual(x.points,[{x:24,y:624}]);
 assert.equal(x.c.lastAction,x.guard);assert.equal(x.saved().verificationProgress.count,323);
 await x.run();assert.equal(x.points.length,1);
 x.c.session.now=()=>400001;
 await assert.rejects(x.run(),error=>error===x.endpoint);
 assert.deepEqual(x.points[1],read(moveClipped(640)).reviewWheelPoint);
 assert.equal(x.saved().nextFeedRefreshAt,700001);assert.equal(x.saved().session.count,324);
 assert.equal(x.c.lastAction,x.guard);assert.equal(x.saved().verificationProgress.count,323);
});

test('a running issued Like may retain its automatic selection while paused manual selections stay blocked',async()=>{
 for(const selection of ['selectedPhoto','selectedPrompt']){
  const x=await setup('actual');x.c[selection]={key:'previous-automatic-selection'};
  const screen=await x.c.read(x.c.token());
  assert.equal(x.c.pendingVideoWheelRoute(screen),false,'Paused selections are manual work');
  x.c.session.status='running';
  await assert.rejects(x.c.reconcilePending(x.guard,x.c.token(),()=>x.c.session.status==='running'),error=>error===x.endpoint);
  assert.deepEqual(x.points,[{x:24,y:624},{x:24,y:624}]);assert.equal(x.c.lastAction,x.guard);
  assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
  assert.deepEqual(x.c[selection],{key:'previous-automatic-selection'});
 }
});

test('a running retained automatic selection cannot be replaced while its pending gutter pass is dispatched',async()=>{
 for(const selection of ['selectedPhoto','selectedPrompt']){
  const x=await setup('actual',c=>{c[selection]={key:'changed-selection'}});
  x.c[selection]={key:'previous-automatic-selection'};x.c.session.status='running';
  await assert.rejects(x.c.reconcilePending(x.guard,x.c.token(),()=>x.c.session.status==='running'));
  assert.deepEqual(x.points,[]);assert.equal(x.c.lastAction,x.guard);
 }
});

test('the full native panel rejects clamped shade geometry, portrait-paint drift and an unexplained upper card',()=>{
 const extra='<node class="android.view.View" package="co.hinge.app" text="" content-desc="Unknown upper content" clickable="false" enabled="true" bounds="[40,138][680,170]"/>';
 let index=0;const above=actualAfter.replace(/<node\b[^>]*>/g,tag=>index++===21?tag+extra:tag);
 const variants=[mutate(actualAfter,29,{bounds:'[40,137][680,348]'}),
  mutate(actualAfter,29,{bounds:'[40,108][680,347]'}),mutate(actualAfter,32,{bounds:'[585,141][648,189]'}),
  mutate(actualAfter,26,{bounds:'[40,20][680,1158]'}),mutate(actualAfter,25,{bounds:'[40,108][680,1068]'}),
  mutate(actualAfter,33,{bounds:'[40,933][680,1068]'}),mutate(actualAfter,37,{bounds:'[564,952][660,1068]'}),above];
 for(const value of variants){assert.notEqual(value,actualAfter);assert.equal(read(value).pendingVideoWheel,undefined);}
});

test('pending gutter motion stops after stationary, missing, reflowed or differently owned landmarks',async()=>{
 for(const mode of ['stationary','missing','reflow','owner']){
  const x=await setup(mode);await assert.rejects(x.run(),undefined,mode);
  assert.deepEqual(x.points,[{x:24,y:624}],mode);assert.equal(x.c.lastAction,x.guard);
  assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);
  assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
 }
});

test('ordinary identity review cannot consume pending-only gutter metadata',async()=>{
 const x=await setup();x.c.lastAction=null;
 const token=x.c.token(),s=await x.c.read(token);
 await assert.rejects(x.c.identifyProfile(s,token,()=>true,false));assert.deepEqual(x.points,[]);
 assert.equal(x.c.identityWheelRoute(s),false);
});

test('a pending gutter pass cannot exceed eight movements or replenish its durable cooldown',async()=>{
 const x=await setup('budget'),result=await x.run();
 assert.equal(x.points.length,8);assert.equal(result.hasPendingAction,true);
 assert.equal(x.saved().nextFeedRefreshAt,400000);assert.equal(result.session.count,324);assert.equal(result.verifiedCount,323);
 await x.run();assert.equal(x.points.length,8);assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);
});

test('an uncertain gutter acknowledgement retains the original pending action and prevents immediate replay',async()=>{
 const x=await setup('lost');await assert.rejects(x.run(),{code:'ANDROID_COMMAND_TIMEOUT'});
 assert.equal(x.points.length,1);assert.equal(x.saved().nextFeedRefreshAt,400000);
 await x.run();assert.equal(x.points.length,1);assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);
 assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
});

test('a synthetic identified successor after gutter navigation still needs two independent confirmation reads',async()=>{
 const x=await setup('identified');await assert.rejects(x.run(),/movement was not confirmed/);
 assert.equal(x.points.length,1);assert.equal(x.c.lastAction,x.guard);assert.equal(x.saved().verificationProgress.count,323);
 const before=x.reads(),result=await x.run();
 assert.equal(x.reads()-before,2);assert.equal(result.hasPendingAction,false);assert.equal(result.verifiedCount,324);
 assert.equal(result.session.count,324);assert.equal(result.session.runId,x.original.session.runId);assert.equal(result.session.limit,1000);
 assert.equal(x.points.length,1);
});

test('a muted video below the date banner permits observation only and needs two later identified reads',async()=>{
 const screen=read(mutedBanner);passive(screen);
 assert.deepEqual(screen.pendingVideoWheel?.point,{x:24,y:624});
 const x=await setup('identified',undefined,mutedBanner);
 assert.equal(x.c.identityWheelRoute(screen),false);
 const android=x.c.android,readHierarchy=android.hierarchy,device=android.deviceIdentity;
 const events=[];
 android.deviceIdentity=async()=>{events.push('binding');return device();};
 android.hierarchy=async()=>{
  const result=await readHierarchy();
  if(result.xml===mutedBanner){events.push('video');result.xml=tick(mutedBanner,x.reads()+1);}
  else {events.push('profile');assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);}
  return result;
 };
 // The new profile has no shared video landmarks. Its first appearance cannot verify motion or release the Like.
 await assert.rejects(x.run(),/movement was not confirmed/);
 assert.deepEqual(events.slice(-3),['binding','video','profile']);
 assert.deepEqual(x.points,[{x:24,y:624}]);assert.equal(x.c.lastAction,x.guard);
 assert.equal(x.saved().verificationProgress.count,323);assert.equal(x.saved().session.count,324);
 const before=x.reads(),result=await x.run();
 assert.equal(x.reads()-before,2);assert.deepEqual(events.slice(-2),['profile','profile']);
 assert.equal(result.hasPendingAction,false);assert.equal(result.verifiedCount,324);
 assert.equal(result.session.count,324);assert.equal(result.session.runId,x.original.session.runId);
 assert.equal(x.points.length,1);
});

test('a changed phone or Unmute control after reservation prevents muted video navigation',async()=>{
 for(const change of ['binding','button']){
  const x=await setup('identified',undefined,mutedBanner),android=x.c.android;
  const device=android.deviceIdentity,readHierarchy=android.hierarchy;
  const reserved=()=>x.saved().nextFeedRefreshAt===400000;
  android.deviceIdentity=async()=>change==='binding'&&reserved()?{serial:android.serial,avd:'Different'}:device();
  android.hierarchy=async()=>{
   const result=await readHierarchy();
   if(change==='button'&&reserved())result.xml=mutate(tick(mutedBanner,9),39,{bounds:'[49,255][145,351]'});
   return result;
  };
  await assert.rejects(x.run());
  assert.ok(reserved());assert.deepEqual(x.points,[]);assert.equal(x.c.lastAction,x.guard);
  assert.deepEqual(x.saved().pendingAction,x.original.pendingAction);
  assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
 }
});

test('pending gutter input rechecks the original run, guard, binding, settings and manual work at dispatch',async()=>{
 for(const mutateOwner of [c=>{c.session.runId='different'},c=>{c.lastAction={...c.lastAction,count:325}},
  c=>{c.binding={...c.binding,avd:'Different'}},c=>{c.config.autoSend=true},c=>{c.draft={text:'private draft'}},
  c=>{c.selectedPhoto={key:'manual'}},c=>{c.selectedPrompt={key:'manual'}},
  c=>{c.reviewContext={identity:'manual'}},c=>{c.skipOffer={token:'manual'}}]){
  const x=await setup('valid',mutateOwner);await assert.rejects(x.run());assert.deepEqual(x.points,[]);
  assert.equal(x.saved().session.count,324);assert.equal(x.saved().verificationProgress.count,323);
 }
});

test('overlays, altered native roles and unsupported geometry never expose a pending gutter',()=>{
 const overlay='<node package="co.hinge.app" class="android.view.View" clickable="false" enabled="true" bounds="[10,610][38,638]"/>';
 const variants=[xml.replace('</hierarchy>',overlay+'</hierarchy>'),
  mutate(xml,37,{class:'UnknownPlayer'}),mutate(xml,38,{class:'android.view.View'}),
  mutate(xml,35,{clickable:'false'}),mutate(xml,36,{'content-desc':'Unfamiliar content'}),
  mutate(xml,40,{bounds:'[40,236][680,475]'}),mutate(xml,41,{'drawing-order':'1'}),
  mutate(xml,43,{focusable:'true'}),mutate(xml,44,{hint:'Editor'}),
  mutate(xml,26,{'content-desc':"Other&apos;s video"}),mutate(xml,32,{'content-desc':'Unfamiliar control'}),
  mutate(xml,48,{'content-desc':'Send a Rose'}),mutate(xml,37,{bounds:'[40,149][680,1280]'}),
  mutate(xml,21,{scrollable:'false'}),mutate(xml,66,{selected:'false'}),
 ];
 for(const candidate of variants){assert.notEqual(candidate,xml);assert.equal(read(candidate).pendingVideoWheel,undefined);}
});
