'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const Controller=require('../desktop/mobile-controller.cjs');
// Captured native hierarchy with a synthetic count; no names or photo data.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-premium-plural-chats.xml'),'utf8');
const chat='You have 7 chats expiring soon. Go take a look!';
const read=source=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',photoIdentity:'0123456789abcdef'});
const attribute=(index,key,value,source=xml)=>{let i=0;return source.replace(/<node\b[^>]*>/g,tag=>{
 if(i++!==index)return tag;
 return tag.includes(` ${key}=`)?tag.replace(new RegExp(` ${key}="[^"]*"`),` ${key}="${value}"`)
  :tag.replace(/\s*\/?>$/,ending=>` ${key}="${value}"${ending}`);
});};
function blocked(source){
 assert.notEqual(source,xml);const s=read(source);assert.equal(s.kind,'blocked');
 assert.ok(Object.values(s.controls).every(v=>!v));assert.equal(s.identity,null);
 assert.equal(s.profileDiscriminator,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
}

test('the native plural expiring-chat reminder exposes only Close for bounded counts and exact grammar',()=>{
 for(const copy of ['You have 1 chat expiring soon. Go take a look!',
  'You have 2 chats expiring soon. Go take a look!',chat,'You have 17 chats expiring soon. Go take a look!',
  'You have 999999 chats expiring soon. Go take a look!'])for(const scale of [1,2]){
  const source=xml.replace(chat,copy).replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`);
  const s=read(source);assert.equal(s.kind,'promoOffer');
  assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Close');
  assert.deepEqual(s.controls.dismiss.bounds,{x:608*scale,y:182*scale,width:96*scale,height:96*scale});
  assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.equal(s.composerText,'');
 }
});

test('plural chat count support rejects malformed counts, changed copy and reordered or duplicate benefits',()=>{
 for(const count of ['0 chats','-1 chat','01 chat','02 chats','1 chats','2 chat','1.5 chats','+2 chats','2,000 chats','1000000 chats'])
  blocked(xml.replace(chat,`You have ${count} expiring soon. Go take a look!`));
 for(const copy of ['You have 2 chats expiring soon. Go take a look',
  'You have 2 chats expiring soon. Go take a look! Send a message',
  'You have 2 chats expiring soon. Go take a look!\n','You have 2 chats expired. Go take a look!'])blocked(attribute(16,'text',copy));
 const spotlight='Don’t forget to use your 2 Spotlights';
 blocked(xml.replace(spotlight,'You have 2 chats expiring soon. Go take a look!'));
 blocked(xml.replace(chat,'__swap__').replace(spotlight,chat).replace('__swap__',spotlight));
 blocked(xml.replace(spotlight,'Don’t forget to use your 3 Spotlights'));
});

test('plural reminders still require complete passive native ownership and isolated Close geometry',()=>{
 for(const [index,key,value]of [
  [7,'enabled','false'],[7,'content-desc','Buy now'],[7,'clickable','false'],
  [7,'bounds','[608,1088][704,1184]'],[7,'bounds','[608,183][704,279]'],
  [9,'scrollable','false'],[14,'clickable','true'],[16,'focusable','true'],[16,'hint','Message'],
  [16,'class','android.widget.EditText'],[16,'visible-to-user','false'],[16,'package','other.app'],
  [19,'text','Send a Compliment'],[21,'text','Subscribe'],[22,'clickable','true'],
 ])blocked(attribute(index,key,value));
 const tags=xml.match(/<node\b[^>]*>/g),close=tags[7],copy=tags[16];
 blocked(xml.replace(close,''));blocked(xml.replace(close,close+close));blocked(xml.replace(copy,''));
 blocked(xml.replace('</hierarchy>','<node package="com.bumble.app" class="android.widget.EditText" text="Example draft" bounds="[32,900][688,1000]"/></hierarchy>'));
 blocked(xml.replace('</hierarchy>','<node package="android" class="android.view.View" bounds="[608,182][704,278]"/></hierarchy>'));
});

// Anonymous People card exercises the real parser after the isolated Close.
const node=(attrs='',children='')=>'<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[21,231][1059,2162]" '+attrs+'>'+children+'</node>';
const people='<hierarchy>'+node('resource-id="com.bumble.app:id/mainApp_root"',
 node('resource-id="com.bumble.app:id/encountersStackContainer"',node('drawing-order="2"',
  node('resource-id="com.bumble.app:id/profile_root_container"',node('resource-id="com.bumble.app:id/encountersGridProfile_list"',
   node('content-desc="Example’s main photo"')+node('text="Example, 28"')))))+
 node('selected="true"',node('content-desc="People"')))+'</hierarchy>';
async function setup({fresh=xml,after=people,tapError,pending=false}={}){
 let current=xml,reads=0;const inputs=[],observed=[];
 const settings={sidebarConsentGiven:true,mobileConfig:{bumble:{mode:'like',scrollMin:0,scrollMax:0,autoOpeners:false,autoSend:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:100,scrollProfile:false,allowBackground:true}}}};
 const forbidden=async()=>assert.fail('Reminder recovery cannot vote, message, launch or navigate');
 const android={serial:'fixture-phone',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'fixture-phone',avd:'fixture-avd'}),
  hierarchy:async()=>{if(++reads===2)current=fresh;observed.push(current);return {xml:current,foreground:'com.bumble.app'};},
  tapControl:async(bounds,valid)=>{assert.equal(valid(),true);inputs.push({...bounds});if(tapError)throw tapError;current=after;},
  swipeProfile:forbidden,scrollProfile:forbidden,wheelBumbleProfile:forbidden,refreshFeed:forbidden,type:forbidden,key:forbidden,
 };
 const c=new Controller({platform:'bumble',service:{request:async action=>{assert.equal(action,'load');return settings;}},android,
  wait:async()=>{},readEvidence:async s=>({hashes:s.photos.map(()=>'0123456789abcdef')})});
 await c.load();Object.assign(c.session,{status:'paused',phase:'paused',runId:'fixture-preserved-run',count:223,endsAt:null,config:{...c.config.swipe}});
 c.binding={serial:android.serial,avd:'fixture-avd'};c.reservedCount=223;c.verificationProgress={runId:c.session.runId,count:pending?222:223};
 c.nextFeedRefreshAt=Date.now()+300000;const original=read(people);
 if(pending)c.lastAction={kind:'like',name:original.name,identity:original.identity,runId:c.session.runId,count:223,issued:true,createdAt:Date.now()};
 const invariant=()=>structuredClone({session:c.session.checkpoint(),config:c.config,binding:c.binding,pending:c.lastAction,
  reservedCount:c.reservedCount,progress:c.verificationProgress,nextFeedRefreshAt:c.nextFeedRefreshAt,settings});
 return {c,inputs,observed,invariant,before:invariant(),run:()=>pending?c.reconcilePending(original,c.token(),()=>true):c.request('review')};
}

test('plural chat reminder closes once before review while preserving the run and any unchanged pending Like',async()=>{
 for(const pending of [false,true]){
  const x=await setup({pending});await x.run();
  assert.deepEqual(x.inputs,[{x:608,y:182,width:96,height:96}]);
  assert.deepEqual(x.observed.slice(0,3),[xml,xml,people]);
  assert.equal(x.c.screen.kind,'profile');assert.deepEqual(x.invariant(),x.before);
 }
});

test('changed, uncertain or uncleared plural reminders cannot trigger an extra action or alter the run',async()=>{
 for(const fresh of [people,xml.replace(chat,'You have 8 chats expiring soon. Go take a look!'),xml.replace('Get connecting','Send message')]){
  const x=await setup({fresh});await assert.rejects(x.run(),{code:'MOBILE_SCREEN_CHANGED'});
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.invariant(),x.before);
 }
 for(const options of [{after:xml},{tapError:Object.assign(Error('Uncertain Close'),{code:'ANDROID_COMMAND_TIMEOUT'})}]){
  const x=await setup({...options,pending:true});await assert.rejects(x.run(),/popup did not close|Uncertain Close/);
  assert.deepEqual(x.inputs,[{x:608,y:182,width:96,height:96}]);assert.deepEqual(x.invariant(),x.before);
 }
});
