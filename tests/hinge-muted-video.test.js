'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-video-muted-banner.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const edit=(source,index,attrs)=>{
 let seen=0;
 return source.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  for(const [key,value] of Object.entries(attrs))tag=tag.replace(new RegExp(' '+key+'="[^"]*"'),' '+key+'="'+value+'"');
  return tag;
 });
};

test('the clipped date-ideas banner and muted video allow only a pending-action wheel in the clear margin',()=>{
 const s=read(xml);
 assert.equal(s.kind,'profile');assert.equal(s.identity,null);
 assert.equal(s.reviewScrollSurface,null);assert.equal(s.reviewScrollFrame,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624});
 const {frame}=s.pendingVideoWheel;
 assert.equal(frame.chromeKey,s.recoveryChromeKey);
 assert.equal(new Set(frame.landmarks.map(n=>n.key)).size,2);
 assert.deepEqual(frame.landmarks.map(({key,...box})=>box),[
  {x:40,y:247,width:640,height:240},{x:585,y:279,width:63,height:48}
 ]);
 assert.deepEqual(read(xml.replace('1 second','8 seconds')),s);
});

const at=(value,index)=>[...value.matchAll(/<node\b/g)][index].index;
// Synthetic frames for checking translation and clipping rules, independent
// of which point the application happens to reach on a particular review.
function frameAt(top){
 let value=xml;
 if(top===320||top===326||top===348||top===361){
  // The clock is the fourth and final child when the footer is below the fold.
  const footer=at(value,41);
  let end=footer;
  for(let i=0;i<3;i++)end=value.indexOf('</node>',end)+7;
  value=value.slice(0,footer)+value.slice(end);
  for(const [i,b] of [[22,`[40,${top-219}][680,${top-40}]`],
   [23,`[40,${Math.max(137,top-219)}][680,${top-40}]`],[24,`[40,${Math.max(137,top-219)}][680,${top-40}]`],
   [25,`[80,${top-179}][408,${top-80}]`],[26,`[80,${top-179}][408,${top-80}]`],
   [27,`[440,${top-186}][640,${top-90}]`],[28,`[440,${top-179}][640,${top-97}]`]])
   value=edit(value,i,{bounds:b});
 }
 // Measured endpoint after the banner's passive button leaves the viewport.
 if(top===233){
  for(const [i,b] of [[22,'[40,89][680,193]'],[23,'[40,137][680,193]'],[24,'[40,137][680,193]'],
   [25,'[80,137][408,153]'],[26,'[80,137][408,153]'],[27,'[440,89][640,143]'],[28,'[0,0][0,0]']])
   value=edit(value,i,{bounds:b});
 }
 const end=Math.min(1112,top+960),paintEnd=Math.min(1280,top+1049);
 const panels=[[29,31,40,top,680,end],[32,32,40,Math.max(top,137),680,end],[33,35,40,top-88,680,paintEnd],
  [36,36,40,top,680,top+240],[37,37,40,top+720,680,end],[38,38,72,top+8,648,top+104],
  [39,39,48,top+8,144,top+104],[40,40,585,top+32,648,top+80]];
 if(top<=247)panels.push([41,41,40,top+824,680,end],[42,42,40,top+824,532,end],
  [43,44,544,top+824,680,end],[45,45,564,top+844,660,Math.min(top+940,end)]);
 for(const [first,last,x,y,right,bottom]of panels)
  for(let i=first;i<=last;i++)value=edit(value,i,{bounds:`[${x},${y}][${right},${bottom}]`});
 if(top>=178&&top<=228){
  // At 220 only three pixels of the title are left. The action and its
  // child have both left Discover, so neither node is in the native tree.
  const action=at(value,27);
  value=value.slice(0,action)+value.slice(value.indexOf('</node>',action)+7);
  for(const i of [22,23,24])value=edit(value,i,{bounds:`[40,${i===22?89:137}][680,${top-40}]`});
  if(top<=217){
   const heading=at(value,25);
   return value.slice(0,heading)+value.slice(value.indexOf('</node>',heading)+7);
  }
  for(const i of [25,26])value=edit(value,i,{bounds:`[80,137][408,${top-80}]`});
  return value;
 }
 if(top===233)return value;
 if(top<=119)return value.slice(0,at(value,22))+value.slice(at(value,29));
 const action=at(value,28);
 return value.slice(0,action)+`<node class="android.widget.TextView" package="co.hinge.app" text="Try it" content-desc="" clickable="false" focusable="false" enabled="true" drawing-order="0" bounds="[507,${top-155}][573,${top-121}]"/>`+value.slice(action);
}

// The video has moved above Discover's top edge. Keep no other cards
// below it, so a generic text route cannot mask a missing video route.
function footerAt(end,shade){
 let value=frameAt(119);
 for(const [from,to,x,y,right,bottom] of [
  [22,24,40,89,680,end],[25,25,40,137,680,end],[26,28,40,0,680,end+89],
  [29,29,40,89,680,end-720],[30,30,40,end-240,680,end],
  [34,34,40,end-136,680,end],[35,35,40,end-136,532,end],[36,37,544,end-136,680,end],
  [38,38,564,end-116,660,end-20]
 ])for(let i=from;i<=to;i++)value=edit(value,i,{bounds:`[${x},${y}][${right},${bottom}]`});
 value=edit(value,34,{'drawing-order':shade?'3':'2'});
 value=value.slice(0,at(value,31))+value.slice(at(value,34));
 if(shade)return value;
 value=edit(value,30,{'drawing-order':'1'});
 return value.slice(0,at(value,29))+value.slice(at(value,30));
}

test('a hidden shade or clipped timer cannot serve as a shared motion landmark',()=>{
 const clipped=edit(frameAt(92),33,{bounds:'[585,137][648,172]'});
 const steps=[[clipped,1052],[footerAt(924,true),924],[footerAt(796,false),796],
  [footerAt(947,true),947],[footerAt(819,false),819],[footerAt(857,false),857]];
 const frame=read(frameAt(115)).pendingVideoWheel.frame;
 const bottom=frame.landmarks.slice(-2);
 for(const [value,end] of steps){
  const s=read(value);
  assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(v=>!v));
  assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624},'end '+end);
  const next=s.pendingVideoWheel.frame;
  assert.equal(next.ownerKey,frame.ownerKey);assert.equal(next.chromeKey,frame.chromeKey);
  assert.deepEqual(next.landmarks,bottom.map(n=>({...n,y:n.y+end-1075})));
 }
 for(const invalid of [
  footerAt(858,false),edit(footerAt(819,false),29,{bounds:'[40,579][680,818]'}),
  edit(footerAt(819,false),30,{bounds:'[40,682][680,819]'}),
  edit(clipped,33,{bounds:'[585,137][648,171]'}),edit(clipped,33,{clickable:'true'}),
  edit(clipped,32,{'content-desc':'Like'}),edit(clipped,34,{bounds:'[40,917][680,1052]'})
 ])assert.equal(read(invalid).pendingVideoWheel,undefined);
});

test('losing shared landmarks stops the pass before continuing on the next cooldown',async()=>{
 const frames=[frameAt(348),frameAt(220),edit(frameAt(92),33,{bounds:'[585,137][648,172]'}),
  footerAt(924,true),footerAt(796,false)];
 const binding={serial:'emulator-5554',avd:'Test_Hinge'};
 let index=0,now=100000,saved,settings={sidebarConsentGiven:true,mobileConfig:{}};
 const android={...binding,inputEpoch:0,cancelInput(){this.inputEpoch++},deviceIdentity:async()=>binding,
  hierarchy:async()=>({xml:frames[index],foreground:'co.hinge.app'}),
  wheelDiscover:async(point,valid)=>{
   assert.ok(valid());assert.equal(saved.nextFeedRefreshAt,now+300000);
   assert.deepEqual(point,index===0?read(frames[0]).reviewWheelPoint:{x:24,y:624});
   if(index<frames.length-1)index++;
   // A stationary last frame must end this pass too.
  }};
 const service={request:async(action,data)=>{
  if(action==='save')settings={...settings,...data};
  else assert.equal(action,'load');
  return settings;
 }};
 const c=new Controller({android,service,platform:'hinge',wait:async()=>{},isManagedPhone:b=>b.avd===binding.avd,
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',autoOpeners:false,autoSend:false,
  swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:true,allowBackground:true}});
 const runId='muted-video-test';
 Object.assign(c.session,{status:'paused',phase:'paused',runId,count:8,endsAt:null,config:{...c.config.swipe}});
 c.session.now=()=>now;c.reservedCount=8;c.verificationProgress={runId,count:7};c.binding=binding;
 c.lastAction={kind:'like',identity:'prior-card',name:'Earlier',issued:true,runId,sessionEndsAt:null,count:8,createdAt:1};
 c.persist();const original=saved.pendingAction;
 for(const expected of [1,2,4]){
  const s=c.snapshot();
  await assert.rejects(c.request('verifyPending',{expectedRunId:runId,expectedCount:8,
   expectedResumeEpoch:s.resumeEpoch,pendingActionToken:s.pendingActionToken}),/movement was not confirmed/);
  assert.equal(index,expected);assert.deepEqual(saved.pendingAction,original);
  assert.equal(saved.session.count,8);assert.equal(saved.verificationProgress.count,7);
  now+=300001;
 }
});

test('the banner can lose its entire action while a fragment of the original heading remains',()=>{
 const before=read(frameAt(348)).pendingVideoWheel.frame;
 for(let top=218;top<=227;top++){
  const s=read(frameAt(top));
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);
  assert.ok(Object.values(s.controls).every(value=>value===null));
  assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624},'top '+top);
  const {frame}=s.pendingVideoWheel;
  assert.equal(frame.ownerKey,before.ownerKey);assert.equal(frame.chromeKey,before.chromeKey);
  assert.equal(frame.landmarks.length,2);
  for(const n of before.landmarks)assert.deepEqual(frame.landmarks.find(m=>m.key===n.key),{...n,y:n.y-348+top});
 }
 const title=frameAt(220);
 for(const invalid of [
  frameAt(228),edit(title,25,{clickable:'true'}),edit(title,26,{text:'Other'}),
  edit(title,26,{bounds:'[80,137][408,141]'}),edit(title,22,{bounds:'[40,89][680,181]'}),
  edit(title,24,{focusable:'true'}),edit(title,26,{bounds:'[0,0][0,0]'})
 ])assert.equal(read(invalid).pendingVideoWheel,undefined);
});

test('only the exact passive banner remnant survives below the clipped heading',()=>{
 const before=read(frameAt(326)).pendingVideoWheel.frame;
 for(let top=178;top<=217;top++){
  const s=read(frameAt(top));
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);
  assert.ok(Object.values(s.controls).every(v=>!v));
  assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624},'top '+top);
  const next=s.pendingVideoWheel.frame;
  assert.equal(next.ownerKey,before.ownerKey);assert.equal(next.chromeKey,before.chromeKey);
  assert.deepEqual(next.landmarks,before.landmarks.map(n=>({...n,y:n.y+top-326})));
 }
 const remainder=frameAt(198),bodyEnd=remainder.indexOf('</node>',at(remainder,24));
 const visible=frameAt(218),heading=at(visible,25);
 const extra='<node class="android.view.View" package="co.hinge.app" text="" content-desc="" clickable="false" enabled="true" bounds="[80,137][408,141]"/>';
 for(const invalid of [
  edit(remainder,22,{bounds:'[40,89][680,159]'}),edit(remainder,23,{bounds:'[40,136][680,158]'}),
  edit(remainder,24,{clickable:'true'}),edit(remainder,24,{text:'Other'}),edit(remainder,24,{focusable:'true'}),
  edit(remainder,24,{'content-desc':'Like'}),edit(remainder,24,{'drawing-order':'1'}),
  edit(remainder,25,{'drawing-order':'0'}),edit(remainder,24,{bounds:'[0,0][0,0]'}),
  remainder.slice(0,bodyEnd)+extra+remainder.slice(bodyEnd),
  remainder.slice(0,at(remainder,22))+remainder.slice(at(remainder,25)),
  visible.slice(0,heading)+visible.slice(visible.indexOf('</node>',heading)+7)
 ]){
  assert.notEqual(invalid,remainder);assert.equal(read(invalid).pendingVideoWheel,undefined);
 }
});

test('a clipped passive banner child preserves the two independent video measurements across both steps',()=>{
 const frames=[361,233,105].map(top=>read(frameAt(top)));
 for(const s of frames){
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);
  assert.ok(Object.values(s.controls).every(value=>value===null));
  assert.deepEqual(s.pendingVideoWheel?.point,{x:24,y:624});
 }
 for(const i of [1,2]){
  const a=frames[i-1].pendingVideoWheel.frame,b=frames[i].pendingVideoWheel.frame;
  assert.equal(a.ownerKey,b.ownerKey);assert.equal(a.chromeKey,b.chromeKey);
  assert.equal(a.landmarks.length,2);
  for(const n of a.landmarks)assert.deepEqual(b.landmarks.find(m=>m.key===n.key),{...n,y:n.y-128});
 }
});

test('only the fully clipped passive leaf may report an empty rectangle',()=>{
 const clipped=frameAt(233),empty={bounds:'[0,0][0,0]'};
 for(const value of [
  edit(xml,28,empty),edit(clipped,27,empty),edit(clipped,27,{bounds:'[441,89][640,143]'}),
  edit(clipped,28,{bounds:'[1,1][1,1]'}),edit(clipped,28,{bounds:'[440,137][640,138]'}),
  edit(clipped,28,{clickable:'true'}),edit(clipped,28,{focusable:'true'}),
  edit(clipped,28,{'content-desc':'Like'}),edit(clipped,28,{enabled:'false'}),
  edit(clipped,39,empty),edit(clipped,40,empty),edit(clipped,45,empty),edit(clipped,47,empty),
  edit(frameAt(105),33,{bounds:'[585,137][648,184]'}),frameAt(104)
 ])assert.equal(read(value).pendingVideoWheel,undefined);
});

test('a two-child muted clock cannot be confused with the two-cell video footer',()=>{
 const before=read(frameAt(320));
 assert.equal(before.kind,'profile');assert.equal(before.reviewScrollFrame,null);
 assert.deepEqual(before.pendingVideoWheel?.point,{x:24,y:624});
 assert.equal(before.identity,null);
 assert.equal(read(frameAt(320).replace('Try it','Buy it')).pendingVideoWheel,undefined);
});

test('two full rectangles survive the muted video moving beyond the clipped banner',()=>{
 const a=read(xml),b=read(frameAt(119));
 assert.equal(b.kind,'profile');assert.equal(b.identity,null);
 assert.equal(b.pendingVideoWheel.frame.ownerKey,a.pendingVideoWheel.frame.ownerKey);
 assert.equal(b.pendingVideoWheel.frame.chromeKey,a.pendingVideoWheel.frame.chromeKey);
 for(const mark of a.pendingVideoWheel.frame.landmarks){
  assert.deepEqual(b.pendingVideoWheel.frame.landmarks.find(n=>n.key===mark.key),{...mark,y:mark.y-128});
 }
});

test('the muted video rejects unknown upper cards, changed controls, wrong ownership and obstructed gutters',()=>{
 const extra='<node class="android.view.View" package="co.hinge.app" text="" content-desc="" clickable="true" enabled="true" bounds="[20,616][36,640]"/>';
 for(const changed of [
  edit(xml,26,{text:'Different banner'}),edit(xml,26,{clickable:'true'}),
  edit(xml,27,{bounds:'[439,89][640,157]'}),edit(xml,28,{enabled:'false'}),
  edit(xml,33,{'drawing-order':'3'}),edit(xml,33,{class:'rol'}),
  edit(xml,35,{bounds:'[40,159][680,1279]'}),edit(xml,36,{bounds:'[40,247][680,486]'}),
  edit(xml,39,{'content-desc':'Like'}),edit(xml,39,{focusable:'false'}),
  edit(xml,39,{bounds:'[48,254][144,351]'}),edit(xml,39,{'drawing-order':'1'}),
  edit(xml,40,{bounds:'[585,280][648,328]'}),edit(xml,40,{clickable:'true'}),
  edit(xml,45,{bounds:'[564,1090][660,1112]'}),edit(xml,57,{'content-desc':"Save Other's profile for later"}),
  xml.replace('</hierarchy>',extra+'</hierarchy>')
 ]){
  assert.notEqual(changed,xml);
  assert.equal(read(changed).pendingVideoWheel,undefined);
 }
});
