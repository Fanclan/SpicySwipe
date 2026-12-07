'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const {videoPairClock}=require('./fixtures/hinge-video-pair-clock.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-tall-video-clock.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app'});
const tick=(value,n)=>value.replace(/Elapsed time: \d+ seconds?/g,'Elapsed time: '+n+' second'+(n===1?'':'s'));
// Synthetic geometry from the existing public fixture, not a reconstruction of
// the earlier private cache: upper139px, lower796px, existing three-child card.
function threeChildPair(height){
 const end=137+height,lower=end+40;
 return videoPairClock().replaceAll('[40,137][680,573]',`[40,137][680,${end}]`)
  .replaceAll('[40,89][680,573]',`[40,89][680,${end}]`)
  .replaceAll('[544,437][680,573]',`[544,${end-136}][680,${end}]`).replaceAll('[564,457][660,553]',`[564,${end-116}][660,${end-20}]`)
  .replaceAll('[40,613][680,1112]',`[40,${lower}][680,1112]`).replaceAll('[40,525][680,1280]',`[40,${lower-88}][680,1280]`)
  .replaceAll('[40,613][680,853]',`[40,${lower}][680,${lower+240}]`).replaceAll('[72,621][648,717]',`[72,${lower+8}][648,${lower+104}]`)
  .replaceAll('[585,645][648,693]',`[585,${lower+32}][648,${lower+80}]`);
}
const synthetic=threeChildPair(139);
const passive=s=>{
 assert.equal(s.kind,'profile');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(v=>v===null));assert.match(s.recoveryChromeKey,/^[a-f0-9]{64}$/);
};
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
 let seen=0;return source.replace(/<node\b[^>]*>/g,tag=>seen++===index?tag+
  '<node class="android.view.View" package="co.hinge.app" text="" content-desc="" clickable="false" enabled="true" bounds="[50,300][100,350]"/>':tag);
};

for(const [name,source,surface]of [['captured five-child video',xml,null],['synthetic tall three-child video',synthetic,{x:40,y:137,width:640,height:139}]])
 test(name+' timer remains fresh without inventing identity, navigation or actions',async()=>{
  let current=source;
  const c=new Controller({platform:'hinge',service:{},android:{serial:'offline-fixture',inputEpoch:0,
   hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('No action'),
   scrollProfile:async()=>assert.fail('Freshness cannot navigate')}});
  Object.assign(c.session,{runId:'original-run',status:'paused',phase:'paused',count:106,endsAt:null});
  c.reservedCount=106;c.verificationProgress={runId:'original-run',count:105};
  c.lastAction={kind:'like',name:'Previous',identity:'previous-profile',runId:'original-run',count:106,issued:true,sessionEndsAt:null};
  const saved=structuredClone(c.checkpoint()),token=c.token(),before=await c.read(token);
  passive(before);assert.deepEqual(before.reviewScrollSurface,surface);
  for(const seconds of [0,1,9,59,120,86400]){
   current=tick(source,seconds);const after=await c.fresh(before,token);
   assert.deepEqual(after,before);assert.deepEqual(c.checkpoint(),saved);
  }
 });

test('captured clock rejects changed native ownership, player roles, overlays and clipped Like structure',()=>{
 const variants=[
  mutate(xml,26,{'content-desc':"Other&apos;s video"}),mutate(xml,59,{'content-desc':'Skip Other'}),
  mutate(xml,32,{'content-desc':'Unfamiliar action'}),mutate(xml,48,{'content-desc':'Send a Rose'}),
  mutate(xml,36,{'content-desc':'Unfamiliar content'}),
  ...[27,37].flatMap(index=>['UnknownPlayer','custom.y2m','android.webkit.WebView','android.widget.EditText'].map(type=>mutate(xml,index,{class:type}))),
  mutate(xml,38,{class:'android.view.View'}),mutate(xml,39,{class:'android.view.View'}),
  ...[22,23,25,26,27,28,29,30,31,33,34,36,37,38,39,40,41,42,43,44,45,46,47].flatMap(index=>[
   mutate(xml,index,{clickable:'true'}),mutate(xml,index,{focusable:'true'}),
   mutate(xml,index,{enabled:'false'}),mutate(xml,index,{hint:'Unfamiliar editor'}),
   mutate(xml,index,{editable:'true'}),mutate(xml,index,{'context-clickable':'true'}),
  ]),
  ...[35,43,48].flatMap(index=>['scrollable','long-clickable','focused','checkable','checked','selected','password','editable','context-clickable'].map(key=>mutate(xml,index,{[key]:'true'}))),
  mutate(xml,35,{clickable:'false'}),mutate(xml,35,{focusable:'false'}),mutate(xml,48,{clickable:'false'}),
  mutate(xml,48,{enabled:'false'}),mutate(xml,48,{focusable:'false'}),mutate(xml,32,{hint:'Unfamiliar control'}),mutate(xml,43,{text:'Other text'}),
  mutate(xml,21,{scrollable:'false'}),mutate(xml,66,{selected:'false'}),
  mutate(xml,41,{'drawing-order':'4'}),mutate(xml,44,{'drawing-order':'2'}),
  mutate(xml,40,{bounds:'[40,235][680,476]'}),mutate(xml,41,{bounds:'[40,954][680,1112]'}),
  mutate(xml,44,{bounds:'[40,1058][680,1112]'}),mutate(xml,45,{bounds:'[40,1059][533,1112]'}),
  mutate(xml,47,{bounds:'[544,1058][680,1112]'}),mutate(xml,48,{bounds:'[564,1078][660,1112]'}),
  mutate(xml,37,{bounds:'[40,234][680,1195]'}),mutate(xml,38,{bounds:'[40,235][680,1194]'}),
  mutate(xml,33,{bounds:'[40,235][680,1111]'}),mutate(xml,42,{bounds:'[72,244][648,340]'}),
  ...[22,23,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48].map(index=>extraChild(xml,index)),
 ];
 for(const [i,candidate]of variants.entries()){
  assert.notEqual(candidate,xml,'Mutation '+i);
  assert.notEqual(read(tick(candidate,0)).screenKey,read(tick(candidate,9)).screenKey,'Mutation '+i);
 }
 for(const index of [21,22,26,27,33,35,37,40,42,43,44,48,59]){
  const card=read(mutate(xml,index,{package:'other.app'}));assert.equal(card.kind,'blocked');assert.equal(card.identity,null);
  assert.ok(Object.values(card.controls).every(v=>v===null));
 }
 assert.equal(readScreen(xml,{foreground:'other.app'}).kind,'blocked');
});

test('normalizing a tall video clock preserves every meaningful geometry, content and control change',()=>{
 const before=read(xml);
 const variants=[xml.replaceAll('Sample','Someone Else'),xml.replace('Example activity','Different activity'),
  mutate(xml,43,{bounds:'[585,268][648,316]'}),mutate(xml,43,{'drawing-order':'1'}),
  mutate(xml,37,{bounds:'[40,235][680,1196]'}),mutate(xml,26,{bounds:'[40,137][680,196]'}),
  mutate(xml,48,{'content-desc':'Like video'}),mutate(xml,56,{'content-desc':'Other control'}),
  mutate(xml,79,{'content-desc':'Matches, 1 new message'}),mutate(xml,66,{selected:'false'}),
 ];
 for(const [i,candidate]of variants.entries())assert.notEqual(read(tick(candidate,9)).screenKey,before.screenKey,'Mutation '+i);
 assert.equal(before.reviewScrollSurface,null);assert.equal(before.reviewWheelPoint,null);assert.equal(before.reviewScrollFrame,null);
 assert.equal(before.recoveryDrag,undefined);passive(before);
});

test('a tall three-child clock still needs a separate owned named-video sibling',()=>{
 for(const candidate of [synthetic.replace('Example&apos;s video','Other&apos;s video'),
  synthetic.replace('Skip Example','Skip Other'),synthetic.replace('Like video prompt','Unfamiliar control'),
  synthetic.replace('first-player','foreign-player').replace('class="ycl"','class="UnknownPlayer"'),
  synthetic.replace('[40,316][680,1112]','[40,316][680,1111]')]){
  assert.notEqual(read(tick(candidate,0)).screenKey,read(tick(candidate,9)).screenKey);
 }
});

test('the separately owned three-child clock remains stable at and above the former width boundary',()=>{
 for(const height of [295,294,139]){
  const source=threeChildPair(height),before=read(source);passive(before);
  assert.deepEqual(before.reviewScrollSurface,{x:40,y:137,width:640,height});
  assert.deepEqual(read(tick(source,9)),before);
 }
});
