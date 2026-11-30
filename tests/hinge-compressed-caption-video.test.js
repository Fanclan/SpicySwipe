const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-compressed-caption-video.xml'),'utf8');
const read=value=>readScreen(value,{foreground:'co.hinge.app',photoIdentity:'0123456789abcdef'});
const untouched=s=>{
 assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));
 assert.equal(s.recoveryChromeKey,undefined);assert.equal(s.recoveryDrag,undefined);
 assert.equal(s.reviewWheelPoint,null);
};
// Exact anonymous native tree. Indices identify owned roles, never text supplied by a profile.
const mutate=(source,index,attrs)=>{
 let i=0;return source.replace(/<node\b[^>]*>/g,tag=>{
  if(i++!==index)return tag;
  for(const [key,value] of Object.entries(attrs)){
   const re=new RegExp(` ${key}="[^"]*"`);
   tag=re.test(tag)?tag.replace(re,value===null?'':` ${key}="${value}"`):tag.replace(/\s*\/?>(?=$)/,end=>` ${key}="${value}"${end}`);
  }
  return tag;
 });
};
const range=(source,index)=>{
 const tags=[...source.matchAll(/<\/?node\b[^>]*>/g)];let i=0,start,depth=0;
 for(const tag of tags){
  if(start===undefined){if(tag[0].startsWith('</')||i++!==index)continue;start=tag.index;}
  if(tag[0].startsWith('</'))depth--;else if(!tag[0].endsWith('/>'))depth++;
  if(!depth)return [start,tag.index+tag[0].length];
 }
 throw Error('Fixture node not found');
};
const remove=(source,index)=>{const [a,b]=range(source,index);return source.slice(0,a)+source.slice(b)};
const addChild=(source,index,child)=>{
 const [a,b]=range(source,index),node=source.slice(a,b);
 const changed=node.endsWith('/>')?node.replace(/\s*\/>$/,`>${child}</node>`):node.replace(/<\/node>$/,`${child}</node>`);
 return source.slice(0,a)+changed+source.slice(b);
};
const reject=source=>{
 assert.notEqual(source,xml);const s=read(source);
 assert.equal(s.reviewScrollSurface??null,null);assert.equal(s.scrollSurface??null,null);
 assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(value=>value===null));
};

test('a compressed native captioned video with a shallow clipped empty Like wrapper supplies navigation only',()=>{
 const s=read(xml);assert.equal(s.kind,'profile');untouched(s);
 assert.deepEqual(s.reviewScrollSurface,{x:40,y:592,width:640,height:520});
 assert.deepEqual(s.scrollSurface,s.reviewScrollSurface);
 const scaled=xml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*2},${b*2}][${c*2},${d*2}]`);
 const doubled=read(scaled);untouched(doubled);
 assert.deepEqual(doubled.reviewScrollSurface,{x:80,y:1184,width:1280,height:1040});
});

test('empty video Like wrappers must prove shallow clipping at the owned viewport bottom',()=>{
 const both=box=>mutate(mutate(xml,33,{bounds:box}),34,{bounds:box});
 for(const sample of [
  both('[544,976][680,1112]'),both('[544,1092][680,1111]'),both('[544,1091][680,1112]'),
  both('[543,1096][680,1112]'),both('[544,1096][679,1112]'),both('[544,1096][681,1112]'),
  both('[544,488][680,504]'),both('[0,0][0,0]'),mutate(xml,34,{bounds:'[544,1097][680,1112]'}),
  mutate(xml,33,{bounds:null}),mutate(xml,34,{bounds:'malformed'}),
  mutate(xml,21,{bounds:'[0,487][720,1112]'}),mutate(xml,23,{bounds:'[40,488][680,1111]'}),
 ])reject(sample);
});

test('clipped video fallback retains exact caption, ancestry, order, native roles and passivity',()=>{
 const variants=[
  remove(xml,25),mutate(xml,25,{'content-desc':'Unverified caption'}),
  mutate(xml,25,{'drawing-order':'2'}),mutate(xml,33,{'drawing-order':'3'}),
  ...[22,23,27,28,29,30].map(index=>mutate(xml,index,{'drawing-order':'9'})),
  mutate(xml,28,{class:'UnknownPlayer'}),mutate(xml,29,{class:'android.view.View'}),
  mutate(xml,30,{class:'android.widget.EditText'}),mutate(xml,27,{'content-desc':"Other's video"}),
  mutate(xml,32,{'content-desc':'Play video'}),
  addChild(xml,34,'<node class="android.view.View" package="co.hinge.app" clickable="false" bounds="[544,1096][680,1112]" />'),
  addChild(xml,23,'<node class="android.view.View" package="co.hinge.app" clickable="false" bounds="[40,488][680,592]" />'),
  remove(xml,33).replace('</hierarchy>',xml.slice(...range(xml,33))+'</hierarchy>'),
 ];
 for(const index of [22,23,24,25,26,27,28,29,30,31,33,34]){
  for(const flag of ['clickable','focusable','scrollable','long-clickable','focused','checkable','checked','selected','password','editable','context-clickable'])
   variants.push(mutate(xml,index,{[flag]:'true'}));
  variants.push(mutate(xml,index,{enabled:'false'}),mutate(xml,index,{package:'other.app'}),
   mutate(xml,index,{hint:'Unverified hint'}),mutate(xml,index,{'resource-id':'unverified-role'}));
 }
 for(const sample of variants)reject(sample);
});

test('foreign video controls and occupied input corridors cannot use the clipped fallback',()=>{
 const extra=(cls,label,box,click='true')=>`<node package="co.hinge.app" class="android.${cls}" content-desc="${label}" enabled="true" clickable="${click}" bounds="${box}" />`;
 for(const sample of [
  addChild(xml,21,extra('widget.Button','Like video prompt','[544,800][640,896]')),
  addChild(xml,19,extra('widget.Button','Like video prompt','[544,800][640,896]')),
  mutate(xml,32,{bounds:'[300,600][396,696]'}),mutate(xml,63,{bounds:'[300,948][424,1072]'}),
  addChild(xml,19,extra('view.View','', '[320,750][400,850]')),
  addChild(xml,19,extra('widget.EditText','', '[320,750][400,850]','false')),
 ])reject(sample);
 assert.equal(readScreen(xml,{foreground:'other.app'}).kind,'blocked');
});

async function pendingReview(mode='valid'){
 const Controller=require('../desktop/mobile-controller.cjs');
 let saved,settings={sidebarConsentGiven:true,mobileConfig:{}},reads=0,moves=0,identities=0;
 const endpoint=Error('Synthetic endpoint after the one owned navigation');
 const android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'emulator-5554',avd:++identities>1&&mode==='binding'?'Other_Hinge':'Example_Hinge'}),
  hierarchy:async()=>{
   if(moves)throw endpoint;
   const sample=++reads>1&&mode==='changed'?mutate(xml,25,{'content-desc':'Video prompt: Changed activity'}):xml;
   return {xml:sample,foreground:'co.hinge.app'};
  },
  scrollProfile:async(options,valid)=>{
   assert.equal(valid(),true);assert.deepEqual(options.surface,{x:40,y:592,width:640,height:520});
   assert.equal(options.direction,'up');assert.equal(options.fraction,.45);moves++;
   if(mode==='lost-ack')throw endpoint;
  },
  wheelDiscover:async()=>assert.fail('No unverified wheel route'),
  tapControl:async()=>assert.fail('No Unmute, Like, or Skip input'),
  refreshFeed:async()=>assert.fail('No app refresh'),type:async()=>assert.fail('No message'),
 };
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save'){settings={...settings,...data};return settings;}
  assert.fail('No voting record or generation request');
 }};
 const c=new Controller({android,service,platform:'hinge',readEvidence:async()=>({hashes:[]}),wait:async()=>{},
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',swipe:{maxSwipes:1000,sessionMinutes:null,scrollProfile:true,allowBackground:true}});
 Object.assign(c.session,{status:'paused',phase:'paused',runId:'original-compressed-video-run',count:882,endsAt:null,config:{...c.config.swipe}});
 c.reservedCount=882;c.verificationProgress={runId:c.session.runId,count:881};c.binding=await android.deviceIdentity();
 const guard=c.lastAction={kind:'like',identity:'previous-static-profile',name:'Previous',issued:true,
  runId:c.session.runId,sessionEndsAt:null,count:882,createdAt:1000};
 c.persist();const initial=structuredClone(saved),token=c.token(),screen=await c.read(token);
 await assert.rejects(c.identifyProfile(screen,token,()=>true,true),
  mode==='valid'||mode==='lost-ack'?e=>e===endpoint:/changed|another device/i);
 assert.equal(moves,mode==='valid'||mode==='lost-ack'?1:0);
 assert.equal(c.lastAction,guard);assert.deepEqual(saved,initial);
 assert.equal(c.session.count,882);assert.equal(c.verificationProgress.count,881);assert.equal(c.session.status,'paused');
 return reads;
}

test('real pending Hinge review freshly binds the clipped video and preserves its issued Like after navigation or lost ACK',async()=>{
 assert.equal(await pendingReview(),2,'one initial capture and one independent capture before navigation');
 await pendingReview('lost-ack');
});

test('a changed clipped video or device cancels pending review before native navigation',async()=>{
 await pendingReview('changed');await pendingReview('binding');
});
