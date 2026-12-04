const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const Controller=require('../desktop/mobile-controller.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-retry-matches-badge.xml'),'utf8');
const read=source=>readScreen(source,{foreground:'co.hinge.app'});
const mutate=(source,index,attrs)=>{
 let i=0;return source.replace(/<node\b[^>]*>/g,tag=>{
  if(i++!==index)return tag;
  for(const [key,value]of Object.entries(attrs)){
   const re=new RegExp(` ${key}="[^"]*"`);
   tag=re.test(tag)?tag.replace(re,value===null?'':` ${key}="${value}"`):tag.replace(/\s*\/?>(?=$)/,end=>` ${key}="${value}"${end}`);
  }
  return tag;
 });
};
const range=(source,index)=>{
 let i=0,start,depth=0;
 for(const tag of source.matchAll(/<\/?node\b[^>]*>/g)){
  if(start===undefined){if(tag[0].startsWith('</')||i++!==index)continue;start=tag.index;}
  if(tag[0].startsWith('</'))depth--;else if(!tag[0].endsWith('/>'))depth++;
  if(!depth)return [start,tag.index+tag[0].length];
 }
 throw Error('Fixture node not found');
};
const remove=(source,index)=>{const [a,b]=range(source,index);return source.slice(0,a)+source.slice(b);};
const addChild=(source,index,child)=>{
 const [a,b]=range(source,index),node=source.slice(a,b);
 const changed=node.endsWith('/>')?node.replace(/\s*\/>$/,`>${child}</node>`):node.replace(/<\/node>$/,`${child}</node>`);
 return source.slice(0,a)+changed+source.slice(b);
};
const onlyRetry=s=>{
 assert.equal(s.kind,'feedError');assert.equal(s.identity,null);assert.equal(s.name,'');
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.deepEqual(s.controls.retry.bounds,{x:240,y:1021,width:240,height:91});
 assert.equal(s.controls.retry.label,'Try again');
 assert.ok(Object.entries(s.controls).every(([key,value])=>key==='retry'||value===null));
};
const rejected=source=>{
 assert.notEqual(source,xml);const s=read(source);
 assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(value=>value===null));
};

test('the captured native Hinge retry form accepts only its owned navigation badges and exposes Retry alone',()=>{
 onlyRetry(read(xml));
 for(const count of ['1 new message','2 new messages','123 new messages']){
  const matches=xml.replace('3 new messages',count);onlyRetry(read(matches));
  for(const likes of ['1 new like','2 new likes','123 new likes']){
   onlyRetry(read(matches.replace('content-desc="Likes You"',`content-desc="Likes You, ${likes}"`)));
  }
 }
 onlyRetry(read(xml.replace('Matches, 3 new messages','Matches')));
 assert.notEqual(read(xml).screenKey,read(xml.replace('3 new messages','4 new messages')).screenKey);
});

test('badged retry rejects malformed counts, duplicate labels, wrong tab owners, and interactive badges',()=>{
 const badge=xml.slice(...range(xml,55));
 const variants=[
  ...['0 new messages','01 new message','1 new messages','2 new message','-1 new message','1 new message and more']
   .map(value=>xml.replace('3 new messages',value)),
  xml.replace('Matches, 3 new messages','Likes You, 3 new likes'),
  addChild(xml,54,badge),
  addChild(xml,54,badge.replace('Matches, 3 new messages','Matches')),
  addChild(remove(xml,55),50,badge),
  xml.replace('</hierarchy>',badge+'</hierarchy>'),
  addChild(xml,55,'<node package="co.hinge.app" class="android.view.View" bounds="[432,1112][576,1232]"/>'),
  mutate(xml,55,{text:'Hidden instruction'}),mutate(xml,55,{text:'Matches, 3 new messages'}),
  mutate(xml,55,{'content-desc':' Matches, 3 new messages '}),
  mutate(xml,55,{bounds:'[431,1112][576,1232]'}),
  mutate(xml,54,{bounds:'[431,1112][576,1232]'}),
  mutate(xml,54,{selected:'true'}),mutate(xml,54,{clickable:'false'}),
  mutate(xml,54,{class:'android.widget.FrameLayout'}),
  mutate(xml,55,{class:'android.widget.TextView'}),
  mutate(xml,55,{enabled:'false'}),mutate(xml,55,{'visible-to-user':'false'}),
  mutate(xml,55,{package:'other.app'}),
 ];
 for(const flag of ['clickable','focusable','focused','long-clickable','scrollable','checkable','checked','selected','password'])
  variants.push(mutate(xml,55,{[flag]:'true'}));
 for(const sample of variants)rejected(sample);
});

test('a navigation badge never authorizes an altered retry form, unrelated action, or foreign foreground',()=>{
 const variants=[
  xml.replace('Something went wrong','Another error'),
  xml.replace("Oops, something's gone wrong.", 'Something unexpected happened.'),
  xml.replace('Try again','Continue'),
  mutate(xml,25,{clickable:'false'}),mutate(xml,25,{bounds:'[240,1021][480,1232]'}),
  mutate(xml,27,{bounds:'[240,1021][481,1112]'}),
  mutate(xml,42,{selected:'false'}),remove(xml,58),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.Button" content-desc="Send like" clickable="true" bounds="[240,1021][480,1112]"/></hierarchy>'),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.EditText" bounds="[240,1021][480,1112]"/></hierarchy>'),
 ];
 for(const sample of variants)rejected(sample);
 assert.equal(readScreen(xml,{foreground:'other.app'}).kind,'blocked');
});

async function controllerFixture({lostAck=false,changed=false}={}){
 let saved,now=100000,settings={sidebarConsentGiven:true,mobileConfig:{}},reads=0;
 const taps=[],android={serial:'emulator-5554',inputEpoch:0,cancelInput(){this.inputEpoch++},
  deviceIdentity:async()=>({serial:'emulator-5554',avd:'Example_Hinge'}),
  hierarchy:async()=>({xml:changed&&++reads>1?xml.replace('3 new messages','4 new messages'):xml,foreground:'co.hinge.app'}),
  tapControl:async(bounds,valid)=>{
   assert.equal(valid(),true);assert.deepEqual(bounds,{x:240,y:1021,width:240,height:91});
   assert.equal(saved.nextFeedRetryAt,now+30000);assert.equal(saved.session.count,414);
   assert.deepEqual(saved.pendingAction,initial.pendingAction);assert.equal(saved.verificationProgress.count,413);
   taps.push(bounds);if(lostAck)throw Object.assign(Error('Retry acknowledgement lost'),{code:'ANDROID_COMMAND_TIMEOUT'});
  },
  wheelDiscover:async()=>assert.fail('No wheel'),scrollProfile:async()=>assert.fail('No swipe'),
  refreshFeed:async()=>assert.fail('No app relaunch'),type:async()=>assert.fail('No message'),
 };
 const service={request:async(action,data)=>{
  if(action==='load')return settings;
  if(action==='save'){settings={...settings,...data};return settings;}
  assert.fail('No Like, Skip, generation, or activity record');
 }};
 const c=new Controller({android,service,platform:'hinge',readEvidence:async()=>({hashes:[]}),wait:async()=>{},
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}}});
 await c.request('config',{mode:'like',swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,scrollProfile:true,allowBackground:true}});
 Object.assign(c.session,{status:'running',phase:'reviewing',runId:'native-retry-run',count:414,endsAt:null,config:{...c.config.swipe}});
 c.session.now=()=>now;c.reservedCount=414;c.verificationProgress={runId:c.session.runId,count:413};c.binding=await android.deviceIdentity();
 const guard=c.lastAction={kind:'like',identity:'previous-static-identity',name:'Previous',issued:true,
  runId:c.session.runId,sessionEndsAt:null,count:414,createdAt:1000};
 c.persist();const initial=structuredClone(saved);
 const step=()=>c.sessionStep(c.session.config,()=>true,()=>assert.fail('Retry cannot charge another profile'),async()=>true,c.token());
 return {c,android,guard,initial,taps,step,saved:()=>saved,advance:ms=>{now+=ms}};
}

test('the real Hinge controller retries the badged native error once while preserving pending 414 and its cooldown',async()=>{
 const x=await controllerFixture();const result=await x.step();
 assert.equal(x.taps.length,1);assert.equal(result.retryAfter,30000);assert.equal(x.c.screen.kind,'feedError');
 assert.equal(x.c.lastAction,x.guard);assert.deepEqual(x.saved().pendingAction,x.initial.pendingAction);
 assert.equal(x.saved().session.count,414);assert.equal(x.saved().verificationProgress.count,413);
 assert.equal(x.saved().session.runId,'native-retry-run');assert.equal(x.saved().session.endsAt,null);assert.equal(x.saved().session.config.maxSwipes,1000);
 await x.step();assert.equal(x.taps.length,1);assert.equal(x.saved().nextFeedRetryAt,130000);
});

test('badged Retry preserves its cooldown after lost acknowledgement and stops on a changed fresh screen',async()=>{
 const lost=await controllerFixture({lostAck:true});
 await lost.step();assert.equal(lost.taps.length,1);await lost.step();assert.equal(lost.taps.length,1);
 assert.deepEqual(lost.saved().pendingAction,lost.initial.pendingAction);assert.equal(lost.saved().verificationProgress.count,413);
 const changed=await controllerFixture({changed:true});await changed.step();
 assert.equal(changed.taps.length,0);assert.equal(changed.c.lastAction,changed.guard);
 assert.deepEqual(changed.saved().pendingAction,changed.initial.pendingAction);assert.equal(changed.saved().session.count,414);
});
