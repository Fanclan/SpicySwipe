'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const match=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-match-layout.xml'),'utf8');
const close={x:0,y:48,width:112,height:112};
// Synthetic People cards still pass through the real native parser and photo evidence path.
const node=(attrs='',children='')=>'<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[21,231][1059,2162]" '+attrs+'>'+children+'</node>';
const people=name=>'<hierarchy>'+node('resource-id="com.bumble.app:id/mainApp_root"',
 node('resource-id="com.bumble.app:id/encountersStackContainer"',node('drawing-order="2"',
  node('resource-id="com.bumble.app:id/profile_root_container"',node('resource-id="com.bumble.app:id/encountersGridProfile_list"',
   node('content-desc="'+name+'’s main photo"')+node('text="'+name+', 28"')))))+
 node('selected="true"',node('content-desc="People"')))+'</hierarchy>';
const parse=xml=>readScreen(xml,{platform:'bumble',foreground:'com.bumble.app',photoIdentity:'0123456789abcdef'});
const field=(xml,id,change)=>xml.replace(/<node\b[^>]*>/g,tag=>tag.includes('resource-id="com.bumble.app:id/'+id+'"')?change(tag):tag);

async function setup({initial=match,fresh=initial,after=people('Following'),second=after,changeOwner,tapError}={}){
 let saved,reads=0;const inputs=[],observed=[],proofBeforeRead=[],waits=[];
 const settings={sidebarConsentGiven:true,mobileConfig:{bumble:{autoOpeners:false,autoSend:false,mode:'like',
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true}}}};
 const forbidden=async()=>assert.fail('Pending match recovery cannot vote, message, launch or navigate');
 const android={serial:'fixture-phone',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'fixture-phone',avd:'fixture-avd'}),
  hierarchy:async()=>{
   reads++;if(reads===2&&changeOwner)changeOwner(android);
   proofBeforeRead.push(structuredClone(saved));
   const xml=reads===1?initial:reads===2?fresh:reads===3?after:second;
   observed.push(xml);return {xml,foreground:'com.bumble.app'};
  },
  tapControl:async(bounds,valid)=>{assert.equal(valid(),true);assert.deepEqual(bounds,close);inputs.push({...bounds});if(tapError)throw tapError;},
  swipeProfile:forbidden,scrollProfile:forbidden,wheelBumbleProfile:forbidden,refreshFeed:forbidden,type:forbidden,key:forbidden,
 };
 const service={request:async action=>{assert.equal(action,'load','No message, settings or action record may be written');return settings;}};
 const c=new Controller({platform:'bumble',service,android,wait:async ms=>waits.push(ms),
  checkpointStore:{read:()=>saved,write:cp=>{saved=structuredClone(cp)}},
  readEvidence:async s=>({hashes:s.photos.map(()=>'0123456789abcdef')})});
 await c.load();
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'fixture-original-run',count:527,endsAt:null,config:{...c.config.swipe}});
 c.binding={serial:android.serial,avd:'fixture-avd'};c.reservedCount=527;
 c.verificationProgress={runId:c.session.runId,count:526};c.nextFeedRefreshAt=Date.now()+300000;
 const original=parse(people('Previous'));
 c.lastAction={kind:'like',name:original.name,identity:original.identity,runId:c.session.runId,count:527,issued:true,sessionEndsAt:null,createdAt:Date.now()};
 c.persist();const before=structuredClone(saved),settingsBefore=structuredClone(settings),snapshot=c.snapshot();
 const request={expectedRunId:snapshot.session.runId,expectedCount:527,expectedResumeEpoch:snapshot.resumeEpoch,pendingActionToken:snapshot.pendingActionToken};
 return {c,android,inputs,observed,proofBeforeRead,waits,before,settings,settingsBefore,saved:()=>saved,run:()=>c.request('verifyPending',request)};
}

test('native match Close verifies the original pending Like only after two independent next-card reads',async()=>{
 const x=await setup(),result=await x.run();
 assert.deepEqual(x.inputs,[close]);assert.deepEqual(x.observed,[match,match,people('Following'),people('Following')]);
 assert.deepEqual(x.waits,[700,1000]);
 assert.equal(x.proofBeforeRead.length,4);
 for(const cp of x.proofBeforeRead){assert.deepEqual(cp.pendingAction,x.before.pendingAction);assert.equal(cp.verificationProgress.count,526);}
 assert.equal(result.hasPendingAction,false);assert.equal(result.verifiedCount,527);assert.equal(result.session.count,527);
 const expected=structuredClone(x.before);expected.pendingAction=null;expected.verificationProgress.count=527;
 assert.deepEqual(x.saved(),expected);assert.deepEqual(x.settings,x.settingsBefore);
});

test('closing a native match cannot verify an unchanged card or disagreeing transition observations',async()=>{
 for(const options of [{after:people('Previous')},{second:people('Other')}]){
  const x=await setup(options),result=await x.run();
  assert.deepEqual(x.inputs,[close]);assert.equal(result.hasPendingAction,true);assert.equal(result.verifiedCount,526);
  assert.deepEqual(x.saved(),x.before);assert.deepEqual(x.settings,x.settingsBefore);
 }
});

test('changed, nonempty or obstructed match screens fail closed before Close',async()=>{
 const bad=[
  field(match,'composerMini_text',tag=>tag.replace('text="Send a message..."','text="Example unsent draft"')),
  field(match,'composerMini_text',tag=>tag.replace('focused="false"','focused="true"')),
  field(match,'composerMini_icon',tag=>tag.replace('enabled="false"','enabled="true"')),
  match.replaceAll('[0,48][112,160]','[0,49][112,161]'),
  match.replace('</hierarchy>','<node package="android" class="android.view.View" clickable="true" bounds="[0,48][112,160]"/></hierarchy>'),
 ];
 for(const fresh of bad){
  assert.notEqual(fresh,match);const x=await setup({fresh});
  await assert.rejects(x.run(),{code:'MOBILE_SCREEN_CHANGED'});
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.saved(),x.before);
 }
 for(const initial of bad.filter(xml=>!xml.includes('[0,49][112,161]'))){
  const x=await setup({initial}),result=await x.run();
  assert.equal(result.hasPendingAction,true);assert.equal(result.verifiedCount,526);
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.saved(),x.before);
 }
});

test('device cancellation and uncertain Close never trigger another action or clear the Like guard',async()=>{
 for(const changeOwner of [android=>{android.serial='another-phone'},android=>{android.inputEpoch++}]){
  const x=await setup({changeOwner});await assert.rejects(x.run(),/canceled/i);
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.saved(),x.before);
 }
 const other=await setup();other.android.deviceIdentity=async()=>({serial:'fixture-phone',avd:'another-avd'});
 await assert.rejects(other.run(),{code:'MOBILE_DEVICE_CHANGED'});assert.deepEqual(other.observed,[]);assert.deepEqual(other.inputs,[]);assert.deepEqual(other.saved(),other.before);
 for(const options of [
  {tapError:Object.assign(Error('Uncertain Close acknowledgement'),{code:'ANDROID_COMMAND_TIMEOUT'})},
  {tapError:Object.assign(Error('Uncertain Close result'),{code:'ANDROID_COMMAND_FAILED'})},
  {after:match},
 ]){
  const x=await setup(options);await assert.rejects(x.run(),/Uncertain Close|popup did not close/);await x.c.drain();
  assert.deepEqual(x.inputs,[close]);assert.equal(x.observed.length,options.tapError?2:3);assert.deepEqual(x.saved(),x.before);
 }
});
