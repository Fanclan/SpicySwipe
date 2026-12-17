'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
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

// Synthetic frames for checking translation and clipping rules, independent
// of which point the application happens to reach on a particular review.
function frameAt(top){
 const at=(value,index)=>[...value.matchAll(/<node\b/g)][index].index;
 let value=xml;
 if(top===320||top===361){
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
 if(top===233)return value;
 if(top<=119)return value.slice(0,at(value,22))+value.slice(at(value,29));
 const action=at(value,28);
 return value.slice(0,action)+`<node class="android.widget.TextView" package="co.hinge.app" text="Try it" content-desc="" clickable="false" focusable="false" enabled="true" drawing-order="0" bounds="[507,${top-155}][573,${top-121}]"/>`+value.slice(action);
}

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
