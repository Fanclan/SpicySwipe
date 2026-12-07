'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-four-child-video-clock.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const tick=(value,n)=>value.replace(/Elapsed time: \d+ seconds?/g,'Elapsed time: '+n+' second'+(n===1?'':'s'));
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
const extraChild=(source,index)=>{
 let seen=0;const child='<node class="android.view.View" package="co.hinge.app" text="" content-desc="" clickable="false" enabled="true" bounds="[80,400][100,420]"/>';
 return source.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  return /\/>$/.test(tag)?tag.replace(/\/>$/,'>')+child+'</node>':tag+child;
 });
};
const passive=screen=>{
 assert.equal(screen.kind,'profile');assert.equal(screen.identity,null);
 assert.deepEqual(screen.photos,[]);assert.deepEqual(screen.prompts,[]);
 assert.ok(Object.values(screen.controls).every(control=>control===null));
 assert.match(screen.recoveryChromeKey,/^[a-f0-9]{64}$/);
 assert.deepEqual(screen.reviewScrollSurface,{x:40,y:137,width:640,height:187});
 assert.deepEqual(screen.scrollSurface,screen.reviewScrollSurface);
 assert.equal(screen.reviewWheelPoint,null);assert.equal(screen.reviewScrollFrame,null);
 assert.equal(screen.recoveryDrag,undefined);
};

test('captured four-child video elapsed clock stays fresh with its existing passive review surface',()=>{
 const before=read(xml);passive(before);
 for(const seconds of [0,1,3,5,59,120,86400])assert.deepEqual(read(tick(xml,seconds)),before);
});

test('real Controller freshness preserves an issued pending Like and its verification ledger across four-child clock ticks',async()=>{
 let current=xml;
 const c=new Controller({platform:'hinge',service:{},android:{serial:'offline-fixture',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),
  tapControl:async()=>assert.fail('Freshness must not vote'),
  scrollProfile:async()=>assert.fail('Freshness must not navigate')}});
 Object.assign(c.session,{runId:'original-run',status:'paused',phase:'paused',count:324,endsAt:null});
 c.config.swipe.maxSwipes=c.session.config.maxSwipes=1000;
 c.config.swipe.sessionMinutes=c.session.config.sessionMinutes=null;
 c.reservedCount=324;c.verificationProgress={runId:'original-run',count:323};
 c.lastAction={kind:'like',name:'Previous',identity:'previous-profile',runId:'original-run',count:324,issued:true,sessionEndsAt:null};
 const saved=structuredClone(c.checkpoint()),pending=c.lastAction,token=c.token(),before=await c.read(token);
 passive(before);
 for(const seconds of [3,1,0,120]){
  current=tick(xml,seconds);assert.deepEqual(await c.fresh(before,token),before);
  assert.equal(c.lastAction,pending);assert.deepEqual(c.checkpoint(),saved);
 }
 current=mutate(tick(xml,9),41,{bounds:'[40,1083][680,1112]'});
 await assert.rejects(c.fresh(before,token),error=>error.code==='MOBILE_SCREEN_CHANGED');
 assert.equal(c.lastAction,pending);assert.deepEqual(c.checkpoint(),saved);
});

test('four-child clock normalization requires its exact shade, clock, paint and no-footer geometry',()=>{
 const variants=[
  mutate(xml,40,{bounds:'[40,364][680,605]'}),mutate(xml,41,{bounds:'[40,1083][680,1112]'}),
  mutate(xml,42,{bounds:'[72,373][648,469]'}),mutate(xml,43,{bounds:'[585,395][648,443]'}),
  ...[37,38,39].map(index=>mutate(xml,index,{bounds:'[40,275][680,1280]'})),
  ...[33,34,35,36].map(index=>mutate(xml,index,{bounds:'[40,364][680,1111]'})),
  ...[35,40,41,42,43].map(index=>mutate(xml,index,{'drawing-order':'9'})),
  mutate(xml,0,{bounds:'[0,0][720,1279]'}),
  ...[33,34,35,36,37,38,39,40,41,42,43].map(index=>extraChild(xml,index)),
 ];
 for(const [i,candidate]of variants.entries()){
  assert.notEqual(candidate,xml,'Mutation '+i);
  assert.notEqual(read(tick(candidate,1)).screenKey,read(tick(candidate,9)).screenKey,'Mutation '+i);
 }
});

test('four-child clock normalization rejects altered ownership, player roles, interactive metadata and missing anchor',()=>{
 const lower=[33,34,35,36,37,38,39,40,41,42,43],anchor=[22,23,24,25,26,27,28,29,30,31,32];
 const variants=[
  mutate(xml,26,{'content-desc':"Other&apos;s video"}),mutate(xml,54,{'content-desc':'Skip Other'}),
  mutate(xml,32,{'content-desc':'Unfamiliar action'}),mutate(xml,36,{'content-desc':'Unfamiliar content'}),
  mutate(xml,21,{scrollable:'false'}),mutate(xml,61,{selected:'false'}),
  ...[27,37].flatMap(index=>['UnknownPlayer','custom.y2m','android.webkit.WebView','android.widget.EditText'].map(type=>mutate(xml,index,{class:type}))),
  mutate(xml,38,{class:'android.view.View'}),mutate(xml,39,{class:'android.view.View'}),
  ...lower.filter(index=>index!==35).flatMap(index=>[
   mutate(xml,index,{clickable:'true'}),mutate(xml,index,{focusable:'true'}),
  ]),
  ...[...lower,...anchor].flatMap(index=>[
   mutate(xml,index,{enabled:'false'}),mutate(xml,index,{'visible-to-user':'false'}),
   ...['scrollable','long-clickable','focused','checkable','checked','selected','password','editable','context-clickable'].map(key=>mutate(xml,index,{[key]:'true'})),
   mutate(xml,index,{hint:'Unfamiliar editor'}),mutate(xml,index,{text:'Other text'}),
  ]),
  ...lower.map(index=>mutate(xml,index,{'resource-id':'co.hinge.app:id/other'})),
  mutate(xml,35,{clickable:'false'}),mutate(xml,35,{focusable:'false'}),
  ...anchor.filter(index=>index!==32).flatMap(index=>[mutate(xml,index,{clickable:'true'}),mutate(xml,index,{focusable:'true'})]),
  ...anchor.map(index=>extraChild(xml,index)),
 ];
 for(const [i,candidate]of variants.entries()){
  assert.notEqual(candidate,xml,'Mutation '+i);
  assert.notEqual(read(tick(candidate,1)).screenKey,read(tick(candidate,9)).screenKey,'Mutation '+i);
 }
 for(const index of [21,...lower,...anchor,54,61]){
  const screen=read(mutate(xml,index,{package:'other.app'}));
  assert.equal(screen.kind,'blocked');assert.equal(screen.identity,null);
  assert.ok(Object.values(screen.controls).every(control=>control===null));
 }
 assert.equal(readScreen(xml,{foreground:'other.app'}).kind,'blocked');
});

test('four-child normalization retains all non-timer attributes in the screen revision',()=>{
 const before=read(xml),variants=[
  xml.replaceAll('Sample','Someone Else'),xml.replace('Example activity','Different activity'),
  mutate(xml,43,{'content-desc':'Remaining time: 5 seconds'}),
  mutate(xml,43,{'drawing-order':'1'}),mutate(xml,43,{'resource-id':'co.hinge.app:id/clock'}),
  mutate(xml,26,{bounds:'[40,137][680,323]'}),mutate(xml,37,{bounds:'[40,276][680,1279]'}),
  mutate(xml,32,{'content-desc':'Like video'}),mutate(xml,74,{'content-desc':'Matches, 8 new messages'}),
  mutate(xml,61,{selected:'false'}),
 ];
 for(const [i,candidate]of variants.entries()){
  assert.notEqual(candidate,xml,'Mutation '+i);
  assert.notEqual(read(tick(candidate,9)).screenKey,before.screenKey,'Mutation '+i);
 }
});
