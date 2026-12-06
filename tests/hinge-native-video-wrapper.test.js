'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const {clippedVideoClock}=require('./fixtures/hinge-clipped-video-clock.cjs');
const {photoFormVideoClock}=require('./fixtures/hinge-photo-form-video-clock.cjs');
const {videoPairClock}=require('./fixtures/hinge-video-pair-clock.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-poll-y2m-video.xml'),'utf8');
const profile=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-profile.xml'),'utf8');
const read=(value,options={})=>readScreen(value,{foreground:'co.hinge.app',...options});
const clock=(value,seconds)=>value.replace(/Elapsed time: \d+ seconds?/g,`Elapsed time: ${seconds} second${seconds===1?'':'s'}`);
const mutate=(value,index,attrs)=>{
 let seen=0;
 return value.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  for(const [key,next]of Object.entries(attrs)){
   const pattern=new RegExp(` ${key}="[^"]*"`);
   assert.match(tag,pattern);tag=tag.replace(pattern,` ${key}="${next}"`);
  }
  return tag;
 });
};
const readOnly=s=>{
 assert.equal(s.kind,'profile');assert.equal(s.name,'Sample');assert.equal(s.identity,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.ok(s.reviewScrollSurface);assert.ok(s.reviewWheelPoint);assert.ok(s.reviewScrollFrame);
};

test('captured poll and y2m video remain fresh through timer ticks without inventing identity or actions',async()=>{
 let current=xml;
 const controller=new Controller({platform:'hinge',service:{},android:{serial:'fixture',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),
  tapControl:async()=>assert.fail('Freshness must not tap'),
  scrollProfile:async()=>assert.fail('Freshness must not navigate')}});
 const runId='e'.repeat(32);
 controller.config.swipe={...controller.config.swipe,maxSwipes:1000,sessionMinutes:null};
 Object.assign(controller.session,{runId,status:'paused',phase:'paused',count:971,endsAt:null,config:controller.config.swipe});
 controller.reservedCount=971;controller.verificationProgress={runId,count:970};
 controller.lastAction={kind:'like',name:'Previous',identity:'f'.repeat(64),runId,count:971,issued:true,createdAt:1,sessionEndsAt:null};
 const saved=structuredClone(controller.checkpoint()),token=controller.token(),before=await controller.read(token);
 readOnly(before);
 for(const seconds of [1,2,12,3599,86400,0]){
  current=clock(xml,seconds);const after=await controller.fresh(before,token);
  assert.deepEqual(after,before);readOnly(after);assert.deepEqual(controller.checkpoint(),saved);
 }
 current=clock(xml.replace('Option A','Different choice'),3);
 await assert.rejects(controller.fresh(before,token),{code:'MOBILE_SCREEN_CHANGED'});
 assert.deepEqual(controller.checkpoint(),saved);
});

test('all observed native player wrappers preserve clipped, photo-form, and stacked-video observations',()=>{
 const contexts=[
  {source:profile.replace('</hierarchy>',clippedVideoClock()+'</hierarchy>'),options:{}},
  {source:photoFormVideoClock(),options:{photoIdentity:'0123456789abcdef',commentText:''}},
  {source:videoPairClock(),options:{}},
 ];
 for(const {source,options}of contexts)for(const wrapper of ['ycl','rol','y2m']){
  const candidate=source.replaceAll('class="ycl"',`class="${wrapper}"`),before=read(candidate,options);
  const existing=read(source,options);
  assert.ok(['profile','like'].includes(before.kind));
  for(const key of ['kind','identity','photos','prompts','controls','composerTextVerified','reviewScrollSurface'])
   assert.deepEqual(before[key],existing[key],wrapper+' '+key);
  for(const seconds of [0,1,9,13,120])assert.deepEqual(read(clock(candidate,seconds),options),before,wrapper);
 }
});

test('captured video clock normalization still requires its inert native subtree and clipped ownership',()=>{
 const variants=[
  ...['UnknownPlayer','custom.y2m','android.webkit.WebView','android.widget.EditText'].map(type=>mutate(xml,50,{class:type})),
  ...['clickable','focusable','focused','scrollable','long-clickable','checkable','checked','selected','password'].map(key=>mutate(xml,50,{[key]:'true'})),
  mutate(xml,50,{enabled:'false'}),mutate(xml,50,{text:'Unfamiliar content'}),mutate(xml,50,{'content-desc':'Unfamiliar content'}),
  mutate(xml,51,{class:'android.view.View'}),mutate(xml,52,{class:'android.view.View'}),
  mutate(xml,51,{bounds:'[40,878][680,1280]'}),mutate(xml,52,{bounds:'[40,877][680,1279]'}),
  mutate(xml,53,{clickable:'true'}),mutate(xml,54,{focusable:'true'}),
  mutate(xml,55,{clickable:'true'}),mutate(xml,55,{focusable:'true'}),mutate(xml,55,{text:'Different content'}),
  mutate(xml,55,{enabled:'false'}),mutate(xml,55,{bounds:'[585,997][740,1045]'}),
  mutate(xml,49,{'content-desc':'Unknown video content'}),mutate(xml,21,{scrollable:'false'}),
  mutate(xml,47,{bounds:'[40,965][680,1111]'}),
 ];
 const player=xml.match(/<node[^>]*class="y2m"[^>]*bounds="\[40,877\]\[680,1280\]"[^>]*>/)[0];
 variants.push(xml.replace(player,player+'<node class="android.view.View" package="co.hinge.app" text="Extra child" enabled="true" clickable="false" bounds="[40,877][680,1280]"/>'));
 for(const [index,candidate]of variants.entries()){
  assert.notEqual(candidate,xml);
  assert.notEqual(read(candidate).screenKey,read(clock(candidate,5)).screenKey,'Mutation '+index);
 }
 for(const index of [21,46,47,48,49,50,51,52,53,54,55]){
  const result=read(mutate(xml,index,{package:'other.app'}));
  assert.equal(result.kind,'blocked');assert.equal(result.identity,null);
  assert.ok(Object.values(result.controls).every(value=>value===null));
 }
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});

test('normalizing the owned timer retains profile, content, geometry, navigation, and control changes',()=>{
 const before=read(xml);readOnly(before);
 for(const candidate of [
  xml.replaceAll('Sample','Someone Else'),xml.replace('Option A','Another choice'),
  xml.replace('Pick an activity','A different question'),xml.replace('Example activity','Different activity'),
  mutate(xml,55,{bounds:'[585,996][648,1044]'}),mutate(xml,50,{bounds:'[40,876][680,1280]'}),
  xml.replace('content-desc="More"','content-desc="Other action"'),
  xml.replace('selected="true"','selected="false"'),
  xml.replace('content-desc="Matches"','content-desc="Matches, 1 new message"'),
 ]){
  assert.notEqual(candidate,xml);assert.notEqual(read(clock(candidate,5)).screenKey,before.screenKey);
 }
});
