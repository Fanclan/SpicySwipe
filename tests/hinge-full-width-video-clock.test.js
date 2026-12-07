'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const Controller=require('../desktop/mobile-controller.cjs');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-full-width-video-clock.xml'),'utf8');
const read=(source,options={})=>readScreen(source,{foreground:'co.hinge.app',photoIdentity:'0123456789abcdef',...options});
const tick=(source,seconds=6)=>source.replace(/Elapsed time: \d+ seconds?/g,`Elapsed time: ${seconds} second${seconds===1?'':'s'}`);
const mutate=(source,index,attrs)=>{
 let seen=0;return source.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  for(const [key,value]of Object.entries(attrs)){
   const pattern=new RegExp(' '+key+'="[^"]*"');
   tag=pattern.test(tag)?tag.replace(pattern,' '+key+'="'+value+'"'):tag.replace(/(\s*\/?>)$/,' '+key+'="'+value+'"$1');
  }
  return tag;
 });
};
const extraChild=(source,index)=>{
 let seen=0;return source.replace(/<node\b[^>]*>/g,tag=>{
  if(seen++!==index)return tag;
  const child='<node class="android.view.View" package="co.hinge.app" text="" content-desc="" enabled="true" clickable="false" bounds="[40,1031][680,1112]"/>';
  return /\/\s*>$/.test(tag)?tag.replace(/\/\s*>$/,'>')+child+'</node>':tag+child;
 });
};

test('captured full-display player clock remains fresh beside the same existing photo target',()=>{
 const before=read(xml);assert.equal(before.kind,'profile');assert.ok(before.identity);
 assert.equal(before.photos.length,1);assert.ok(before.photos[0].like);assert.deepEqual(before.prompts,[]);
 assert.deepEqual(before.photos[0].bounds,{x:40,y:351,width:640,height:640});
 for(const seconds of [6,0,1,59,120,86400])assert.deepEqual(read(tick(xml,seconds)),before);
 // Normalizing a clock never supplies missing photo-derived identity or a Like target.
 const anonymous=read(xml,{photoIdentity:undefined});assert.equal(anonymous.identity,null);assert.equal(anonymous.photos[0].like,null);
 assert.deepEqual(read(tick(xml),{photoIdentity:undefined}),anonymous);
});

test('real Controller keeps389 verified slots and no pending action through clock ticks, but rejects changed photo evidence',async()=>{
 let current=xml,visual='0123456789abcdef';
 const c=new Controller({platform:'hinge',service:{},photoHashes:async()=>[visual],android:{serial:'offline',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('No input during observation'),
  scrollProfile:async()=>assert.fail('No navigation during observation')}});
 Object.assign(c.session,{runId:'original-run',status:'paused',phase:'paused',count:389,endsAt:null});
 c.config.swipe.maxSwipes=c.session.config.maxSwipes=1000;c.config.swipe.sessionMinutes=c.session.config.sessionMinutes=null;
 c.reservedCount=389;c.verificationProgress={runId:'original-run',count:389};
 const checkpoint=structuredClone(c.checkpoint()),token=c.token(),before=await c.read(token);
 c.selectedPhoto=before.photos[0];
 for(const seconds of [6,1,0,120]){current=tick(xml,seconds);assert.deepEqual(await c.fresh(before,token),before);assert.deepEqual(c.checkpoint(),checkpoint);assert.equal(c.lastAction,null);}
 current=tick(xml,7);visual='fedcba9876543210';
 await assert.rejects(c.fresh(before,token),{code:'MOBILE_SCREEN_CHANGED'});
 assert.deepEqual(c.checkpoint(),checkpoint);assert.equal(c.lastAction,null);
});

test('full-display clock normalization rejects shifted, overwide, mismatched, or unowned native geometry',()=>{
 const variants=[
  ...[36,37,38].flatMap(index=>['[1,1031][720,1280]','[0,1030][720,1280]','[0,1031][719,1280]','[0,1031][720,1279]'].map(bounds=>mutate(xml,index,{bounds}))),
  ...['[1,1031][720,1280]','[0,1030][720,1280]','[0,1031][719,1280]','[0,1031][721,1280]','[0,1031][720,1279]'].map(bounds=>[36,37,38].reduce((s,i)=>mutate(s,i,{bounds}),xml)),
  mutate(xml,0,{bounds:'[0,0][721,1280]'}),mutate(xml,0,{bounds:'[0,0][720,1281]'}),
  mutate(xml,21,{bounds:'[1,351][720,1112]'}),mutate(xml,21,{scrollable:'false'}),
  ...[32,33,34,35,39].map(index=>mutate(xml,index,{bounds:'[41,1031][680,1112]'})),
  mutate(xml,39,{bounds:'[40,1031][680,1111]'}),mutate(xml,40,{bounds:'[72,1038][648,1112]'}),
  mutate(xml,41,{bounds:'[585,1062][648,1110]'}),
  ...[36,37,38].map(index=>mutate(xml,index,{class:'android.webkit.WebView'})),
 ];
 for(const [i,source]of variants.entries())assert.notEqual(read(source).screenKey,read(tick(source)).screenKey,'geometry mutation '+i);
 for(const index of [21,32,33,34,35,36,37,38,39,40,41]){
  const s=read(mutate(xml,index,{package:'other.app'}));assert.equal(s.kind,'blocked');assert.equal(s.identity,null);
  assert.ok(Object.values(s.controls).every(value=>value===null));
 }
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});

test('full-display clock requires its complete passive subtree without extra controls or content',()=>{
 const variants=[];
 for(const index of [32,33,34,35,36,37,38,39,40,41]){
  for(const [key,value]of [['hint','Other'],['editable','true'],['context-clickable','true'],['resource-id','unknown'],['enabled','false'],['visible-to-user','false'],['text','Other'],['drawing-order','9']])variants.push(mutate(xml,index,{[key]:value}));
  for(const key of ['scrollable','long-clickable','focused','checkable','checked','selected','password'])variants.push(mutate(xml,index,{[key]:'true'}));
  if(index!==34)for(const key of ['clickable','focusable'])variants.push(mutate(xml,index,{[key]:'true'}));
  variants.push(extraChild(xml,index));
 }
 variants.push(mutate(xml,34,{clickable:'false'}),mutate(xml,34,{focusable:'false'}),mutate(xml,35,{'content-desc':'Unknown content'}));
 for(const [i,source]of variants.entries())assert.notEqual(read(source).screenKey,read(tick(source)).screenKey,'subtree mutation '+i);
});

test('all non-timer attributes and ordinary photo actions remain in the screen revision',()=>{
 const before=read(xml);
 for(const source of [xml.replaceAll('Sample','Another Sample'),xml.replace('Example activity','Different activity'),
  mutate(xml,27,{bounds:'[40,351][680,990]'}),mutate(xml,31,{bounds:'[564,874][660,970]'}),
  mutate(xml,31,{enabled:'false'}),mutate(xml,90,{'content-desc':'Matches, 8 new messages'}),
  mutate(xml,41,{'content-desc':'Remaining time: 5 seconds'}),mutate(xml,41,{hint:'Other'})]){
  assert.notEqual(read(source).screenKey,before.screenKey);
 }
});
