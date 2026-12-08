'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const Controller=require('../desktop/mobile-controller.cjs');

// Complete native hierarchy with profile/account text replaced. The video label
// and its card are inset, while the inert native player reports viewport width.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-video-viewport-paint.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const mutate=(changes,source=xml)=>{
 let index=0;
 return source.replace(/<node\b[^>]*>/g,tag=>{
  const attrs=changes[index++];if(!attrs)return tag;
  for(const [key,value]of Object.entries(attrs)){
   const pattern=new RegExp(' '+key+'="[^"]*"');
   assert.ok(pattern.test(tag),'native attribute exists: '+key);
   tag=tag.replace(pattern,' '+key+'="'+value+'"');
  }
  return tag;
 });
};
const paint=bounds=>Object.fromEntries([26,27,28].map(i=>[i,{bounds}]));
const media=bounds=>Object.fromEntries([22,23,24,25].map(i=>[i,{bounds}]));
const subtree=index=>{
 let seen=0,start=null,depth=0;
 for(const match of xml.matchAll(/<\/?node\b[^>]*>/g)){
  const tag=match[0],closing=tag.startsWith('</');
  if(!closing&&seen++===index)start=match.index;
  if(start===null)continue;
  if(closing)depth--;else if(!tag.endsWith('/>'))depth++;
  if(depth===0)return xml.slice(start,match.index+tag.length);
 }
 assert.fail('Missing native subtree '+index);
};
const noRoute=value=>{
 const s=read(value);
 assert.ok(s.reviewScrollSurface==null);assert.ok(s.scrollSurface==null);
 assert.equal(s.pendingVideoWheel,undefined);
 assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(control=>control===null));
};

test('an owned square video with viewport-width native paint supplies only its visible card for review',()=>{
 const s=read(xml);
 assert.equal(s.kind,'profile');assert.equal(s.name,'Example');assert.equal(s.identity,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.match(s.recoveryChromeKey,/^[a-f0-9]{64}$/);
 assert.deepEqual(s.reviewScrollSurface,{x:40,y:351,width:640,height:640});
 assert.deepEqual(s.scrollSurface,s.reviewScrollSurface);
 assert.equal(s.reviewWheelPoint,null);assert.equal(s.reviewScrollFrame,null);
 assert.equal(s.pendingVideoWheel,undefined);assert.equal(s.recoveryDrag,undefined);
});

test('the existing equal-width video paint still supplies the original review surface',()=>{
 const s=read(mutate(paint('[40,351][680,991]')));
 assert.deepEqual(s.reviewScrollSurface,{x:40,y:351,width:640,height:640});
 assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(value=>value===null));
});

test('the captured viewport-width video geometry scales without exposing the paint overflow',()=>{
 // Synthetic scale of the complete native tree, not another device observation.
 const scaled=xml.replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,(_all,x,y,right,bottom)=>
  `bounds="[${Number(x)*2},${Number(y)*2}][${Number(right)*2},${Number(bottom)*2}]"`);
 const s=read(scaled);
 assert.deepEqual(s.reviewScrollSurface,{x:80,y:702,width:1280,height:1280});
 assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
});

test('viewport-width video paint rejects partial, shifted, oversized or vertically different paint',()=>{
 for(const bounds of ['[1,351][720,991]','[0,351][719,991]','[1,351][721,991]',
  '[0,351][721,991]','[20,351][700,991]','[0,350][720,991]','[0,351][720,992]',
  '[0,352][720,991]','[0,351][720,990]']){
  assert.doesNotThrow(()=>noRoute(mutate(paint(bounds))),bounds);
 }
 for(const bounds of ['[41,351][681,991]','[40,351][679,991]','[41,351][679,989]',
  '[40,352][680,991]']){
  assert.doesNotThrow(()=>noRoute(mutate(media(bounds))),bounds);
 }
});

test('viewport-width video paint retains exact inert player structure and card ownership',()=>{
 for(const [name,changes]of [
  ['frame mismatch',{27:{bounds:'[0,351][719,991]'}}],
  ['texture mismatch',{28:{bounds:'[1,351][720,991]'}}],
  ['unknown player',{26:{class:'unknown.Player'}}],
  ['other known player with unproved expanded paint',{26:{class:'rol'}}],
  ['clickable player',{26:{clickable:'true'}}],
  ['focusable player',{26:{focusable:'true'}}],
  ['scrollable texture',{28:{scrollable:'true'}}],
  ['interactive card',{23:{clickable:'true'}}],
  ['misaligned body',{24:{bounds:'[40,350][680,991]'}}],
  ['different owner',{21:{bounds:'[1,351][720,1112]'}}],
  ['foreign package',{26:{package:'other.app'}}],
  ['clipped Like',{33:{bounds:'[564,895][660,1001]'}}],
  ['disabled Like',{33:{enabled:'false'}}],
  ['center obstruction',{30:{bounds:'[312,359][408,455]'}}],
 ]) assert.doesNotThrow(()=>noRoute(mutate(changes)),name);
 const wrongForeground=readScreen(xml,{foreground:'other.app'});
 assert.equal(wrongForeground.kind,'blocked');assert.ok(wrongForeground.reviewScrollSurface==null);
});

test('viewport-width video paint rejects detached, duplicate or extra native roles',()=>{
 const button=subtree(33),otherCard=subtree(35);
 const detached=xml.replace(button,'').replace(otherCard,otherCard.replace(/<\/node>\s*$/,button+'</node>'));
 noRoute(detached);
 for(const index of [25,26,27,28,33]){
  const node=subtree(index);
  assert.doesNotThrow(()=>noRoute(xml.replace(node,node+node)),'duplicate native role '+index);
 }
 const texture=subtree(28);
 noRoute(xml.replace(texture,texture.replace(/\s*\/>$/,'>'+button+'</node>')));
 const owner=subtree(21);
 noRoute(xml.replace(owner,owner+owner));
});

test('pending reconciliation uses the bounded video surface and retains its issued Like until two identified reads',async()=>{
 for(const stable of [true,false]){
  const next=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-profile.xml'),'utf8').replaceAll('Sample','Example');
  let current=xml,saved,moves=0,identifiedReads=0,settings={sidebarConsentGiven:true,mobileConfig:{}};
  const android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
   deviceIdentity:async()=>({serial:'emulator-5554',avd:'Example_Hinge'}),
   hierarchy:async()=>{
    if(moves){identifiedReads++;assert.equal(c.lastAction,pending);assert.equal(saved.verificationProgress.count,21);}
    return {xml:!stable&&identifiedReads===2?xml:current,foreground:'co.hinge.app'};
   },
   scrollProfile:async(options,valid)=>{
    assert.equal(valid(),true);assert.deepEqual(options.surface,{x:40,y:351,width:640,height:640});
    assert.equal(options.direction,'up');assert.equal(saved.nextFeedRefreshAt,400000);
    assert.deepEqual(saved.pendingAction,pending);moves++;current=next;
   },
   tapControl:async()=>assert.fail('Reconciliation cannot submit another Like'),
   wheelDiscover:async()=>assert.fail('The bounded media route needs no gutter'),
   refreshFeed:async()=>assert.fail('The recognized video needs no relaunch'),
   type:async()=>assert.fail('Reconciliation cannot send text'),
  };
  const service={request:async(action,data)=>{
   if(action==='load')return settings;
   if(action==='save'){settings={...settings,...data};return settings;}
   assert.fail('Reconciliation cannot record a new vote or generate content');
  }};
  const c=new Controller({platform:'hinge',android,service,readScreen,wait:async()=>{},
   readEvidence:async()=>({hashes:[]}),isManagedPhone:binding=>binding.avd==='Example_Hinge',
   checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
  await c.request('config',{mode:'like',autoOpeners:false,autoSend:false,
   swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:true,allowBackground:true}});
  const runId='a'.repeat(32);
  Object.assign(c.session,{status:'running',phase:'reviewing',runId,count:22,endsAt:null,config:{...c.config.swipe}});
  c.session.now=()=>100000;c.reservedCount=22;c.binding=await android.deviceIdentity();
  c.verificationProgress={runId,count:21};
  const pending=c.lastAction={kind:'like',identity:'previous-static-identity',name:'Previous',issued:true,
   runId,count:22,sessionEndsAt:null,createdAt:1000};
  c.persist();const original=structuredClone(saved);
  const epoch=c.session.epoch,result=await c.reconcilePending(pending,c.token(),()=>c.session.valid(epoch));
  assert.equal(result,stable);assert.equal(moves,1);assert.equal(identifiedReads,2);
  assert.equal(saved.session.runId,runId);assert.equal(saved.session.count,22);
  assert.equal(saved.session.config.maxSwipes,1000);assert.equal(saved.session.endsAt,null);
  assert.equal(saved.verificationProgress.count,stable?22:21);
  assert.deepEqual(saved.pendingAction,stable?null:original.pendingAction);
 }
});
