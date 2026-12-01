'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const reminder=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-profile-refresh-promo.xml'),'utf8');
const dismiss={x:40,y:1096,width:640,height:96};
// Anonymous People card, using the existing native parser rather than a mocked screen.
const node=(attrs='',children='')=>'<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[21,231][1059,2162]" '+attrs+'>'+children+'</node>';
const people='<hierarchy>'+node('resource-id="com.bumble.app:id/mainApp_root"',
 node('resource-id="com.bumble.app:id/encountersStackContainer"',node('drawing-order="2"',
  node('resource-id="com.bumble.app:id/profile_root_container"',node('resource-id="com.bumble.app:id/encountersGridProfile_list"',
   node('content-desc="Example’s main photo"')+node('text="Example, 28"')))))+
 node('selected="true"',node('content-desc="People"')))+'</hierarchy>';
const parse=xml=>readScreen(xml,{platform:'bumble',foreground:'com.bumble.app',photoIdentity:'0123456789abcdef'});

async function setup({freshXml,changeOwner,tapError,after=people,pending=false}={}){
 let current=reminder,reads=0;
 const inputs=[],observed=[],settings={sidebarConsentGiven:true,mobileConfig:{bumble:{scrollMin:0,scrollMax:0,autoOpeners:false,autoSend:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:100,scrollProfile:false}}}};
 const forbidden=async()=>assert.fail('Reminder dismissal cannot vote, message, launch or navigate');
 const android={serial:'fixture-phone',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'fixture-phone',avd:'fixture-avd'}),
  hierarchy:async()=>{
   if(++reads===2){if(freshXml)current=freshXml;if(changeOwner)changeOwner(android);}
   observed.push(current);return {xml:current,foreground:'com.bumble.app'};
  },
  tapControl:async(bounds,valid)=>{assert.equal(valid(),true);inputs.push({...bounds});if(tapError)throw tapError;current=after;},
  swipeProfile:forbidden,scrollProfile:forbidden,wheelBumbleProfile:forbidden,refreshFeed:forbidden,type:forbidden,key:forbidden,
 };
 const service={request:async action=>{assert.equal(action,'load','No settings, messages or action records may be written');return settings;}};
 const c=new Controller({platform:'bumble',service,android,wait:async()=>{},readEvidence:async s=>({hashes:s.photos.map(()=>'0123456789abcdef')})});
 await c.load();
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'fixture-original-run',count:513,endsAt:null,config:{...c.config.swipe}});
 c.binding={serial:android.serial,avd:'fixture-avd'};c.reservedCount=513;c.verificationProgress={runId:c.session.runId,count:pending?512:513};
 // Isolate dismissal from the separately guarded five-minute pending-feed refresh.
 c.nextFeedRefreshAt=Date.now()+300000;
 const original=parse(people);
 if(pending)c.lastAction={kind:'like',name:original.name,identity:original.identity,runId:c.session.runId,count:513,issued:true,createdAt:Date.now()};
 const invariant=()=>structuredClone({session:c.session.checkpoint(),config:c.config,binding:c.binding,pending:c.lastAction,
  reservedCount:c.reservedCount,progress:c.verificationProgress,nextFeedRefreshAt:c.nextFeedRefreshAt,settings});
 return {c,android,inputs,observed,original,invariant,before:invariant(),review:()=>c.request('review'),
  reconcile:()=>c.reconcilePending(original,c.token(),()=>true)};
}

test('native profile-refresh reminder is dismissed before People review without editing the run or profile',async()=>{
 const x=await setup();
 await x.review();
 assert.deepEqual(x.inputs,[dismiss]);
 assert.deepEqual(x.observed,[reminder,reminder,people],'Dismiss requires a fresh popup observation and an independent return-to-feed read');
 assert.equal(x.c.screen.kind,'profile');assert.equal(x.c.screen.name,'Example');
 assert.deepEqual(x.invariant(),x.before);
});

test('profile-refresh dismissal preserves an issued pending Like when the same card remains',async()=>{
 const x=await setup({pending:true});
 assert.equal(await x.reconcile(),false);
 assert.deepEqual(x.inputs,[dismiss]);assert.deepEqual(x.invariant(),x.before);
 assert.equal(x.c.screen.kind,'profile');
});

test('profile-refresh dismissal rejects a changed popup or device before any input',async()=>{
 for(const options of [
  {freshXml:people},
  {freshXml:reminder.replace('Give people more to connect with','Complete your profile to continue')},
  {freshXml:reminder.replaceAll('[40,1096][680,1192]','[40,1097][680,1193]')},
  {changeOwner:android=>{android.serial='another-phone'}},
  {changeOwner:android=>{android.inputEpoch++}},
 ]){
  const x=await setup(options);
  await assert.rejects(x.review(),/Screen changed|canceled/i);
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.invariant(),x.before);
 }
 const x=await setup({pending:true});
 x.android.deviceIdentity=async()=>({serial:'fixture-phone',avd:'another-avd'});
 await assert.rejects(x.reconcile(),{code:'MOBILE_DEVICE_CHANGED'});
 assert.deepEqual(x.inputs,[]);assert.deepEqual(x.observed,[]);assert.deepEqual(x.invariant(),x.before);
});

test('uncertain Dismiss or an uncleared reminder ends the operation without another input',async()=>{
 for(const options of [
  {tapError:Object.assign(Error('Uncertain Dismiss acknowledgement'),{code:'ANDROID_COMMAND_TIMEOUT'})},
  {tapError:Object.assign(Error('Uncertain Dismiss transport result'),{code:'ANDROID_COMMAND_FAILED'})},
  {after:reminder},
 ]){
  const x=await setup({...options,pending:true});
  await assert.rejects(x.reconcile(),/Uncertain Dismiss|popup did not close/);
  await x.c.drain();
  assert.deepEqual(x.inputs,[dismiss]);assert.deepEqual(x.invariant(),x.before);
  assert.equal(x.observed.length,options.tapError?2:3,'An uncertain tap is never followed by an automatic retry or verification read');
 }
});
