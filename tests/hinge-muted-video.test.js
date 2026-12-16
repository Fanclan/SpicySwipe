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
 if(top===320){
  // The clock is the fourth and final child when the footer is below the fold.
  const footer=at(value,41);
  let end=footer;
  for(let i=0;i<3;i++)end=value.indexOf('</node>',end)+7;
  value=value.slice(0,footer)+value.slice(end);
  for(const [i,b] of [[22,'[40,101][680,280]'],[23,'[40,137][680,280]'],[24,'[40,137][680,280]'],
   [25,'[80,141][408,240]'],[26,'[80,141][408,240]'],[27,'[440,134][640,230]'],[28,'[440,141][640,223]']])
   value=edit(value,i,{bounds:b});
 }
 const end=Math.min(1112,top+960),paintEnd=Math.min(1280,top+1049);
 const panels=[[29,31,40,top,680,end],[32,32,40,Math.max(top,137),680,end],[33,35,40,top-88,680,paintEnd],
  [36,36,40,top,680,top+240],[37,37,40,top+720,680,end],[38,38,72,top+8,648,top+104],
  [39,39,48,top+8,144,top+104],[40,40,585,top+32,648,top+80]];
 if(top===119)panels.push([41,41,40,943,680,1079],[42,42,40,943,532,1079],[43,44,544,943,680,1079],[45,45,564,963,660,1059]);
 for(const [first,last,x,y,right,bottom]of panels)
  for(let i=first;i<=last;i++)value=edit(value,i,{bounds:`[${x},${y}][${right},${bottom}]`});
 if(top===119)return value.slice(0,at(value,22))+value.slice(at(value,29));
 const action=at(value,28);
 return value.slice(0,action)+'<node class="android.widget.TextView" package="co.hinge.app" text="Try it" content-desc="" clickable="false" focusable="false" enabled="true" drawing-order="0" bounds="[507,165][573,199]"/>'+value.slice(action);
}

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
