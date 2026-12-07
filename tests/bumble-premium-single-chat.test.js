'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const Controller=require('../desktop/mobile-controller.cjs');
// Captured native20-node layout; only the passive chat count is sanitized.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-premium-single-chat.xml'),'utf8');
const chat='You have 7 chats expiring soon. Go take a look!';
const read=value=>readScreen(value,{platform:'bumble',foreground:'com.bumble.app',photoIdentity:'0123456789abcdef'});
const edit=(index,attrs,source=xml)=>{let i=0;return source.replace(/<node\b[^>]*>/g,tag=>{
 if(i++!==index)return tag;
 for(const [key,value]of Object.entries(attrs)){
  const pattern=new RegExp(' '+key+'="[^"]*"');
  tag=pattern.test(tag)?tag.replace(pattern,' '+key+'="'+value+'"'):tag.replace(/(\/?>)$/,' '+key+'="'+value+'"$1');
 }
 return tag;
});};
function noProfileAuthority(s){
 assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(!s.composerText);
 assert.ok(!s.bumbleWheelPoint);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumblePhotoViewerKey);
}
function blocked(value){
 assert.notEqual(value,xml);const s=read(value);assert.equal(s.kind,'blocked');
 assert.ok(Object.values(s.controls).every(v=>!v));noProfileAuthority(s);
}

test('the captured single chat reminder exposes only its separated native Close',()=>{
 // Plural/extreme counts and2x geometry are contract variants, not extra captures.
 for(const copy of ['You have 1 chat expiring soon. Go take a look!',chat,
  'You have 2 chats expiring soon. Go take a look!','You have 999999 chats expiring soon. Go take a look!'])
 for(const scale of [1,2]){
  const source=xml.replace(chat,copy).replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`);
  const s=read(source);assert.equal(s.kind,'promoOffer');noProfileAuthority(s);
  assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Close');
  assert.deepEqual(s.controls.dismiss.bounds,{x:608*scale,y:326*scale,width:96*scale,height:96*scale});
 }
});

test('single chat composition retains bounded existing wording and rejects unknown benefit or CTA authority',()=>{
 for(const count of ['0 chats','01 chat','1 chats','2 chat','-1 chat','1.5 chats','1000000 chats'])
  blocked(xml.replace(chat,`You have ${count} expiring soon. Go take a look!`));
 for(const copy of ['You have 2 chats expiring soon. Go take a look',chat+'\n',chat+' Send a message',
  'Subscribe to chat','Don’t forget to use your 2 Spotlights','You have 2 new Compliments to use'])blocked(edit(16,{text:copy}));
 for(const [i,attrs]of [[13,{text:'A different promotion'}],[18,{text:'Send a message'}],
  [18,{text:'Subscribe'}],[7,{'content-desc':'Continue'}],[10,{'content-desc':'Example’s main photo'}],
  [11,{'content-desc':'Other badge'}],[9,{scrollable:'true'}]])blocked(edit(i,attrs));
 const leaf=xml.match(/<node\b[^>]*>/g)[16];blocked(xml.replace(leaf,''));blocked(xml.replace(leaf,leaf+leaf));
});

test('single chat dismissal requires complete passive ownership and intact Close/content geometry',()=>{
 for(let i=0;i<20;i++)for(const [key,value]of [['package','other.app'],['enabled','false'],
  ['visible-to-user','false'],['hint','Message'],['editable','true'],['context-clickable','true']])blocked(edit(i,{[key]:value}));
 for(const [i,attrs]of [[7,{bounds:'[608,1088][704,1184]'}],[7,{bounds:'[608,327][704,423]'}],
  [7,{clickable:'false'}],[7,{focusable:'false'}],[6,{bounds:'[0,326][720,1232]'}],
  [8,{bounds:'[32,420][688,1184]'}],[10,{bounds:'[240,446][480,767]'}],
  [15,{bounds:'[40,917][136,1014]'}],[16,{bounds:'[136,942][656,1056]'}],
  [16,{clickable:'true'}],[16,{focusable:'true'}],[16,{class:'android.widget.EditText'}],
  [19,{bounds:'[32,1088][689,1184]'}],[19,{clickable:'true'}],[2,{'resource-id':'other:id/content'}]])blocked(edit(i,attrs));
 const overlay='<node class="android.widget.EditText" package="com.bumble.app" text="Example draft" bounds="[608,326][704,422]"/>';
 blocked(xml.replace('</hierarchy>',overlay+'</hierarchy>'));
 blocked(xml.replace('</hierarchy>',overlay.replace('com.bumble.app','android')+'</hierarchy>'));
 assert.equal(readScreen(xml,{platform:'bumble',foreground:'co.hinge.app'}).kind,'blocked');
});

// Anonymous public fixture identity; no captured profile content is retained.
const node=(attrs='',children='')=>'<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[21,231][1059,2162]" '+attrs+'>'+children+'</node>';
const people='<hierarchy>'+node('resource-id="com.bumble.app:id/mainApp_root"',
 node('resource-id="com.bumble.app:id/encountersStackContainer"',node('drawing-order="2"',
  node('resource-id="com.bumble.app:id/profile_root_container"',node('resource-id="com.bumble.app:id/encountersGridProfile_list"',
   node('content-desc="Example’s main photo"')+node('text="Example, 28"')))))+
 node('selected="true"',node('content-desc="People"')))+'</hierarchy>';
async function setup({fresh=xml,after=people,lost=false,cancel=false}={}){
 let current=xml,reads=0,saved;const inputs=[];
 const config={mode:'like',scrollMin:0,scrollMax:0,autoOpeners:false,autoSend:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:false,allowBackground:true}};
 const forbidden=async()=>assert.fail('No vote, message, launch, key or wheel is authorized');
 const android={serial:'fixture-phone',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'fixture-phone',avd:'fixture-avd'}),
  hierarchy:async()=>{if(++reads===2)current=fresh;return {xml:current,foreground:'com.bumble.app'};},
  tapControl:async(bounds,valid)=>{if(cancel)c.invalidate('Canceled');if(!valid())throw Error('Canceled');
   inputs.push({...bounds});if(lost)throw Object.assign(Error('Uncertain Close'),{code:'ANDROID_COMMAND_TIMEOUT'});current=after;},
  swipeProfile:forbidden,scrollProfile:forbidden,wheelBumbleProfile:forbidden,refreshFeed:forbidden,type:forbidden,key:forbidden};
 const c=new Controller({platform:'bumble',android,wait:async()=>{},
  service:{request:async action=>{assert.equal(action,'load');return {sidebarConsentGiven:true,mobileConfig:{bumble:config}};}},
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}},
  readEvidence:async s=>({hashes:s.photos.map(()=>'0123456789abcdef')})});
 await c.load();Object.assign(c.session,{status:'paused',phase:'paused',runId:'original-bumble-run',count:89,endsAt:null,config:{...c.config.swipe}});
 c.binding=await android.deviceIdentity();c.reservedCount=89;c.verificationProgress={runId:c.session.runId,count:88};
 c.nextFeedRefreshAt=Date.now()+300000;const original=read(people);
 c.lastAction={kind:'like',name:original.name,identity:original.identity,issued:true,runId:c.session.runId,sessionEndsAt:null,count:89,createdAt:1};
 c.persist();const before=structuredClone(saved),guard=c.lastAction;
 const run=()=>{const s=c.snapshot();return c.request('verifyPending',{expectedRunId:s.session.runId,expectedCount:s.session.count,
  expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken});};
 return {c,run,inputs,before,saved:()=>saved,guard};
}

test('single chat Close preserves the exact89/88 pending run without opening chats or claiming confirmation',async()=>{
 const x=await setup();const result=await x.run();
 assert.deepEqual(x.inputs,[{x:608,y:326,width:96,height:96}]);
 assert.equal(result.session.status,'paused');assert.equal(result.session.count,89);assert.equal(result.verifiedCount,88);
 assert.equal(result.hasPendingAction,true);assert.equal(result.completionVerified,false);assert.equal(x.c.lastAction,x.guard);
 assert.deepEqual(x.saved(),x.before);
});

test('changed, canceled, uncertain or uncleared single chat reminders cannot produce another input',async()=>{
 for(const fresh of [people,xml.replace(chat,'You have 8 chats expiring soon. Go take a look!'),xml.replace('Get connecting','Send message')]){
  const x=await setup({fresh});await assert.rejects(x.run(),{code:'MOBILE_SCREEN_CHANGED'});
  assert.deepEqual(x.inputs,[]);assert.deepEqual(x.saved(),x.before);
 }
 for(const options of [{cancel:true},{lost:true},{after:xml}]){
  const x=await setup(options);await assert.rejects(x.run());
  assert.equal(x.inputs.length,options.cancel?0:1);assert.equal(x.c.lastAction,x.guard);
  for(const key of ['pendingAction','verificationProgress','binding','config'])assert.deepEqual(x.saved()[key],x.before[key]);
  assert.equal(x.saved().session.count,89);assert.equal(x.saved().session.limit,1000);
 }
});
