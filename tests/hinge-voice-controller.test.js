const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const fixture=name=>fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-poll-voice-'+name+'.xml'),'utf8');
const beforeXml=fixture('before'),afterXml=fixture('after');

async function setup(mode='valid'){
 let current=beforeXml,saved,settings={sidebarConsentGiven:true,mobileConfig:{}};
 const points=[],endpoint=Error('Synthetic endpoint reached after verified motion');
 const android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),
  deviceIdentity:async()=>({serial:'emulator-5554',avd:'Example_Hinge'}),
  tapControl:async()=>assert.fail('No Play, Like, or Skip input'),
  type:async()=>assert.fail('No message'),scrollProfile:async()=>assert.fail('No fallback drag'),
  wheelDiscover:async(point,valid)=>{
   assert.equal(valid(),true);points.push({...point});
   // A second call proves the real controller accepted the first transition.
   // Stop at this fixture boundary instead of inventing another viewport/input.
   if(points.length===2)throw endpoint;
   current=mode==='stationary'?beforeXml:afterXml;
  }};
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save'){settings={...settings,...data};return settings;}
  assert.fail('No generation, record, or voting request');
 }};
 const parse=(xml,options)=>{
  const s=readScreen(xml,options);
  if(xml===afterXml){
   if(mode==='missing')s.reviewScrollFrame=null;
   if(mode==='one')s.reviewScrollFrame.landmarks=s.reviewScrollFrame.landmarks.slice(0,1);
   if(mode==='owner')s.reviewScrollFrame.ownerKey='different-owner';
   if(mode==='uneven')s.reviewScrollFrame.landmarks[0].y-=10;
  }
  return s;
 };
 const c=new Controller({android,service,platform:'hinge',readScreen:parse,readEvidence:async()=>({hashes:[]}),wait:async()=>{},
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',swipe:{maxSwipes:1000,sessionMinutes:null,scrollProfile:true,allowBackground:true}});
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'original-voice-run',count:743,endsAt:null,config:{...c.config.swipe}});
 c.reservedCount=743;c.verificationProgress={runId:c.session.runId,count:742};
 c.binding=await android.deviceIdentity();
 const guard=c.lastAction={kind:'like',identity:'previous-static-profile',name:'Previous',issued:true,
  runId:c.session.runId,sessionEndsAt:null,count:743,createdAt:1000};
 c.persist();const original=structuredClone(saved),token=c.token(),screen=await c.read(token);
 return {c,guard,original,points,endpoint,saved:()=>saved,run:()=>c.identifyProfile(screen,token,()=>true,true)};
}

test('real Hinge identity review accepts the paired poll-to-voice motion without altering its pending Like',async()=>{
 const x=await setup();await assert.rejects(x.run(),error=>error===x.endpoint);
 assert.deepEqual(x.points,[{x:64,y:322},{x:227,y:709}]);
 assert.equal(x.c.lastAction,x.guard);assert.deepEqual(x.saved(),x.original);
 assert.equal(x.c.session.count,743);assert.equal(x.c.verificationProgress.count,742);
 assert.equal(x.c.session.status,'paused');assert.equal(x.c.session.config.maxSwipes,1000);assert.equal(x.c.session.endsAt,null);
});

test('real Hinge identity review stops after lost, stationary, or inconsistent voice motion evidence',async()=>{
 for(const mode of ['missing','one','owner','stationary','uneven']){
  const x=await setup(mode);
  await assert.rejects(x.run(),/movement was not confirmed/,mode);
  assert.deepEqual(x.points,[{x:64,y:322}],mode);
  assert.equal(x.c.lastAction,x.guard);assert.deepEqual(x.saved(),x.original);
  assert.equal(x.c.session.count,743);assert.equal(x.c.verificationProgress.count,742);
 }
});
