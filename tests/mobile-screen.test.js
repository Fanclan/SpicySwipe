const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readScreen } = require('../desktop/mobile-screen.cjs');
const profile = fs.readFileSync(path.join(__dirname, 'fixtures/mobile/hinge-profile.xml'), 'utf8');
const like = fs.readFileSync(path.join(__dirname, 'fixtures/mobile/hinge-like.xml'), 'utf8');
const read = (xml, options = {}) => readScreen(xml, { platform: 'hinge', foreground: 'co.hinge.app', ...options });
const {nativePhotoForm}=require('./fixtures/hinge-native-photo-form.cjs');
const {yourTurnLimit}=require('./fixtures/hinge-your-turn-limit.cjs');
const emptySheetXml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-empty-sheet.xml'),'utf8');
const wrappedLoadingXml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-loading-native-wrappers.xml'),'utf8');
const y2mLoadingXml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-loading-y2m-wrappers.xml'),'utf8');

for(const [wrapperClass,loadingXml]of [['rol',wrappedLoadingXml],['y2m',y2mLoadingXml]]){

test('native Discover loading recognizes the observed passive wrappers without identity or actions ('+wrapperClass+')',()=>{
 const wrappedLoadingXml=loadingXml;
 for(const xml of [wrappedLoadingXml,wrappedLoadingXml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*2},${b*2}][${c*2},${d*2}]`)]){
  const s=read(xml);assert.equal(s.kind,'feedLoading');assert.equal(s.identity,null);assert.equal(s.name,'');
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(Object.values(s.controls).every(v=>v===null));
 }
});
test('native loading wrappers reject unknown classes, interaction, editors, content and navigation changes ('+wrapperClass+')',()=>{
 const wrappedLoadingXml=loadingXml;
 const [wrapper,navigationWrapper]=[...wrappedLoadingXml.matchAll(new RegExp(`<node[^>]*class="${wrapperClass}"[^>]*>`,'g'))].map(match=>match[0]);
 const mutate=(from,to)=>wrappedLoadingXml.replace(wrapper,wrapper.replace(from,to));
 const variants=[
  wrappedLoadingXml.replace(`class="${wrapperClass}"`,'class="unknown.wrapper"'),
  wrappedLoadingXml.replace(`class="${wrapperClass}"`,`class="${wrapperClass==='rol'?'y2m':'rol'}"`),
  mutate('clickable="false"','clickable="true"'),mutate('focusable="false"','focusable="true"'),
  mutate('long-clickable="false"','long-clickable="true"'),mutate('selected="false"','selected="true"'),
  wrappedLoadingXml.replace(wrapper,wrapper.replace('hint=""','hint="" editable="true"')),
  wrappedLoadingXml.replace(wrapper,wrapper.replace('hint=""','hint="" context-clickable="true"')),
  mutate('enabled="true"','enabled="false"'),mutate('text=""','text="Unsent comment"'),
  mutate('hint=""','hint="Edit comment"'),mutate('resource-id=""','resource-id="unknown"'),
  mutate('bounds="[0,0][720,1280]"','bounds="[0,20][720,1280]"'),
  mutate(`class="${wrapperClass}"`,'class="android.widget.EditText"'),
  wrappedLoadingXml.replace(navigationWrapper,navigationWrapper.replace('focusable="false"','focusable="true"')),
  wrappedLoadingXml.replace(navigationWrapper,navigationWrapper.replace('bounds="[0,1112][720,1280]"','bounds="[0,1113][720,1280]"')),
  wrappedLoadingXml.replace(navigationWrapper,navigationWrapper.replace(`class="${wrapperClass}"`,'class="ycl"')),
  wrappedLoadingXml.replace(wrapper,wrapper.replace(`class="${wrapperClass}"`,'class="ycl"')),
  wrappedLoadingXml.replace(wrapper,wrapper+wrapper).replace('</hierarchy>','</node></hierarchy>'),
  wrappedLoadingXml.replace('text="Discover"','text="Example profile"'),
  wrappedLoadingXml.replace('content-desc="Profile Hub"','content-desc="Discover"'),
  wrappedLoadingXml.replace('selected="true"','selected="false"'),
  wrappedLoadingXml.replace('package="co.hinge.app"','package="android"'),
  wrappedLoadingXml.replace('</hierarchy>','<node class="android.view.View" package="co.hinge.app" enabled="true" clickable="true" text="Send Like" bounds="[0,100][720,200]"/></hierarchy>'),
  ...['android.widget.ProgressBar','android.webkit.WebView','android.widget.EditText'].map(type=>wrappedLoadingXml.replace('</hierarchy>',`<node class="${type}" package="co.hinge.app" enabled="true" clickable="false" bounds="[250,450][470,670]"/></hierarchy>`)),
  wrappedLoadingXml.replace('</hierarchy>',''),
 ];
 for(const [index,xml]of variants.entries()){
  assert.notEqual(xml,wrappedLoadingXml);const s=read(xml);assert.equal(s.kind,'blocked','variant '+index);
  assert.ok(Object.values(s.controls).every(v=>v===null),'variant '+index);
 }
 assert.equal(read(wrappedLoadingXml,{foreground:'other.app'}).kind,'blocked');
});
}

test('an exact empty native sheet grants navigation evidence only, without identity or controls',()=>{
 for(const xml of [emptySheetXml,emptySheetXml.replaceAll('[0,0][720,1280]','[0,0][1080,1920]')]){
  const s=read(xml);assert.equal(s.kind,'blocked');assert.match(s.emptySheetKey,/^[a-f0-9]{64}$/);
  assert.equal(s.name,'');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
  assert.equal(s.composerTextVerified,false);assert.ok(Object.values(s.controls).every(v=>v===null));
  assert.equal(read(xml,{photoIdentity:'0123456789abcdef',commentText:''}).identity,null);
 }
});

test('empty native sheet recovery rejects extra content, editors, controls and changed ownership',()=>{
 const leaf=emptySheetXml.match(/<node[^>]*content-desc="Close sheet"[^>]*\/>/)[0];
 const variants=[
  emptySheetXml.replace('content-desc="Close sheet"','content-desc="Close"'),
  emptySheetXml.replace(leaf,leaf.replace('clickable="true"','clickable="false"')),
  emptySheetXml.replace(leaf,leaf.replace('focusable="false"','focusable="true"')),
  emptySheetXml.replace(leaf,leaf.replace('text=""','text="Account restriction"')),
  emptySheetXml.replace(leaf,leaf.replace('hint=""','hint="Comment"')),
  emptySheetXml.replace(leaf,leaf.replace('class="android.view.View"','class="android.widget.EditText"')),
  emptySheetXml.replace(leaf,leaf.replace('bounds="[0,0][720,1280]"','bounds="[0,100][720,1280]"')),
  emptySheetXml.replace('resource-id="android:id/content"','resource-id="other:id/content"'),
  emptySheetXml.replace('class="android.view.ViewGroup"','class="android.widget.ScrollView"'),
  emptySheetXml.replace('enabled="true"','enabled="false"'),
  emptySheetXml.replace('package="co.hinge.app"','package="android"'),
  emptySheetXml.replace(leaf,leaf.replace('/>',' visible-to-user="false"/>')),
  emptySheetXml.replace(leaf,leaf.replace('/>',' visible-to-user="unknown"/>')),
  emptySheetXml.replace(leaf,leaf.replace('/>',' editable="true"/>')),
  emptySheetXml.replace(leaf,leaf.replace('/>',' tooltip-text="Unknown"/>')),
  emptySheetXml.replace(leaf,leaf+leaf),emptySheetXml.replace(leaf,''),
  emptySheetXml.replace('</hierarchy>',leaf+'</hierarchy>'),
  emptySheetXml.replaceAll('[0,0][720,1280]','[0,0][1280,720]'),
  emptySheetXml.replace('rotation="0"','rotation="1"'),
 ];
 for(const [index,xml]of variants.entries()){
  assert.notEqual(xml,emptySheetXml);const s=read(xml);assert.equal(s.emptySheetKey,undefined,'variant '+index);
  assert.ok(Object.values(s.controls).every(v=>v===null),'variant '+index);
 }
 assert.equal(read(emptySheetXml,{foreground:'other.app'}).emptySheetKey,undefined);
});

test('Hinge Your Turn Limits reports the account action without exposing any controls',()=>{
 const s=read(yourTurnLimit());
 assert.equal(s.kind,'accountLimit');assert.equal(s.accountLimit,'hingeYourTurn');
 assert.match(s.reason,/reply|conversation/i);assert.match(s.reason,/resume/i);
 assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);
 assert.ok(Object.values(s.controls).every(v=>v===null));
});
test('Your Turn Limits must be the exact native account sheet, never profile text or a different gate',()=>{
 const xml=yourTurnLimit();
 const variants=[xml.replace('8 or more people','9 or more people'),xml.replace('View matches','Buy more Likes'),
  xml.replace('Too many people are waiting for your reply','Another account limit'),
  xml.replace('class="android.widget.ScrollView"','class="android.view.View"'),
  xml.replace('resource-id="turn-title" class="android.widget.TextView"','resource-id="turn-title" class="android.widget.EditText"'),
  xml.replace('resource-id="turn-body" class="android.widget.TextView" package="co.hinge.app" enabled="true" clickable="false"','resource-id="turn-body" class="android.widget.TextView" package="co.hinge.app" enabled="true" clickable="true"'),
  xml.replace('content-desc="Close sheet"','content-desc="Close other"'),
  xml.replace('</hierarchy>','<node class="android.widget.EditText" package="co.hinge.app" bounds="[0,0][720,200]"/></hierarchy>'),
  xml.replace('</hierarchy>','<node class="android.view.View" package="co.hinge.app" clickable="true" bounds="[0,0][720,200]"/></hierarchy>'),
  xml.replaceAll('co.hinge.app','com.example.other')];
 for(const candidate of variants){assert.notEqual(candidate,xml);const s=read(candidate);assert.notEqual(s.kind,'accountLimit');assert.ok(Object.values(s.controls).every(v=>v===null));}
});

test('native photo form ownership recognizes shallow and deep clipped previews without pixel matching',()=>{
 for(const height of [181,271,400]){
  const s=read(nativePhotoForm({height}),{photoIdentity:'0123456789abcdef',commentText:''});
  assert.equal(s.kind,'like');assert.equal(s.nativePhotoForm,true);assert.equal(s.photos.length,1);
  assert.equal(s.photos[0].bounds.height,height);assert.equal(s.controls.sendLike.label,'Send priority like');
  assert.equal(s.composerTextVerified,true);assert.equal(s.composerText,'');
 }
 assert.equal(read(like,{commentText:''}).nativePhotoForm,true);
 assert.equal(read(profile).nativePhotoForm,undefined);
});

test('native photo form ownership rejects aligned photos or Send controls outside the selected card',()=>{
 for(const options of [{detachedPhoto:true},{detachedForm:true},{detachedSend:true},{photoOwner:'Other'}]){
  const s=read(nativePhotoForm(options),{photoIdentity:'0123456789abcdef',commentText:''});
  assert.equal(s.kind,'blocked',JSON.stringify(options));assert.equal(s.nativePhotoForm,undefined);assert.equal(s.controls.sendLike,null);
 }
 const disabled=nativePhotoForm({detachedSend:true}).replace('content-desc="Send priority like" enabled="true"','content-desc="Send priority like" enabled="false"');
 assert.equal(read(disabled,{photoIdentity:'0123456789abcdef',commentText:''}).kind,'blocked');
});

test('native photo form ownership requires inert bounded photo wrappers and a shared bounded comment form',()=>{
 const xml=nativePhotoForm();
 const mutations=[
  xml.replace('resource-id="photo-subtree" class="android.view.View"','resource-id="photo-subtree" class="android.widget.FrameLayout"'),
  xml.replace('resource-id="photo-visible" class="android.view.View" clickable="false"','resource-id="photo-visible" class="android.view.View" clickable="true"'),
  xml.replace('resource-id="photo-full" class="android.view.View" clickable="false" scrollable="false"','resource-id="photo-full" class="android.view.View" clickable="false" scrollable="true"'),
  xml.replace('resource-id="photo-subtree" class="android.view.View" clickable="false" scrollable="false" bounds="[72,137][648,318]"','resource-id="photo-subtree" class="android.view.View" clickable="false" scrollable="false" bounds="[40,137][680,318]"'),
  xml.replace('resource-id="comment-form" class="android.view.View" clickable="false" scrollable="false" bounds="[40,318][680,608]"','resource-id="comment-form" class="android.view.View" clickable="false" scrollable="false" bounds="[40,319][680,608]"'),
  xml.replace('bounds="[296,502][648,584]"','bounds="[296,502][700,584]"'),
 ];
 for(const candidate of mutations){assert.notEqual(candidate,xml);const s=read(candidate,{photoIdentity:'0123456789abcdef',commentText:''});assert.equal(s.kind,'blocked');assert.equal(s.nativePhotoForm,undefined);}
});

test('native photo form ownership never supplies ordinary action or blank-text verification by itself',()=>{
 const xml=nativePhotoForm(), unverified=read(xml,{photoIdentity:'0123456789abcdef'});
 assert.equal(unverified.nativePhotoForm,true);assert.equal(unverified.controls.sendLike,null);
 assert.equal(read(xml,{photoIdentity:'0123456789abcdef',commentText:'Unsent draft'}).controls.sendLike,null);
 for(const candidate of [xml.replace('Send priority like','Send a Rose'),xml.replace('Send priority like','Purchase Like'),xml.replace('Send priority like','Send priority like with message')])assert.equal(read(candidate,{photoIdentity:'0123456789abcdef',commentText:''}).controls.sendLike,null);
});
test('an anonymous low-detail native crop grants only blank-form recovery, never identity or Like permission',async()=>{
 const xml=nativePhotoForm({height:271}),Controller=require('../desktop/mobile-controller.cjs');
 const c=new Controller({platform:'hinge',service:{},android:{serial:'synthetic',inputEpoch:0,hierarchy:async()=>({xml,foreground:'co.hinge.app'})},
  readEvidence:async()=>({hashes:[null],squareHashes:[null],commentText:''})});
 c.config.mode='like';c.config.swipe.likeRatio=1;
 const s=await c.read(c.token());assert.equal(s.kind,'like');assert.equal(s.nativePhotoForm,true);assert.equal(s.identity,null);
 assert.equal(s.photos[0].visual,null);assert.equal(s.controls.sendLike,null);assert.equal(c.resumableLike(s),false);assert.equal(c.refreshablePhotoForm(s),true);
});

test('native photo form ownership cannot survive extra editors, sibling sends, or foreign overlays',()=>{
 const xml=nativePhotoForm(),extra=content=>xml.replace('</hierarchy>',content+'</hierarchy>');
 const mutations=[
  extra('<node class="android.view.View" content-desc="Edit comment" bounds="[72,342][648,478]"/>'),
  extra('<node class="android.widget.Button" content-desc="Send like" bounds="[296,502][648,584]"/>'),
  extra('<node class="android.widget.Button" content-desc="Send a Rose" bounds="[296,502][648,584]"/>'),
  extra('<node class="android.widget.Button" content-desc="Send a Rose" enabled="false" bounds="[296,502][648,584]"/>'),
  extra('<node package="com.android.systemui" class="android.view.View" bounds="[0,0][720,1280]"/>'),
  xml.replace('content-desc="Skip Sample"','content-desc="Skip Other"'),
 ];
 for(const candidate of mutations){const s=read(candidate,{photoIdentity:'0123456789abcdef',commentText:''});assert.equal(s.kind,'blocked');assert.equal(s.nativePhotoForm,undefined);assert.equal(s.controls.sendLike,null);}
});

test('native photo form ownership rejects unfamiliar editable or password surfaces',()=>{
 for(const attrs of ['class="android.widget.EditText"','class="com.example.TextInputEditText"','class="android.view.View" password="true"']){
  const xml=nativePhotoForm().replace('</hierarchy>','<node '+attrs+' bounds="[72,700][648,800]"/></hierarchy>');
  const s=read(xml,{photoIdentity:'0123456789abcdef',commentText:''});
  assert.equal(s.kind,'blocked');assert.equal(s.nativePhotoForm,undefined);assert.equal(s.controls.sendLike,null);
 }
});

test('observed Discover profile returns decoded prompts and exact photo/skip bounds', () => {
 const screen = read(profile);
 assert.equal(screen.kind, 'profile'); assert.equal(screen.name, 'Sample');
 assert.equal(screen.context.bio, 'A perfect weekend: Hiking & coffee.');
 assert.equal(screen.context.history, ''); assert.ok(screen.identity); assert.ok(screen.screenKey);
 assert.deepEqual(screen.controls.skip.bounds, { x: 53, y: 1963, width: 163, height: 163 });
 assert.equal(screen.photos.length, 1); assert.equal(screen.photos[0].like.label, 'Like photo');
 assert.deepEqual(screen.photos[0].like.bounds, { x: 875, y: 1464, width: 126, height: 126 });
 assert.equal(screen.emptyConversation, false); assert.equal(screen.controls.sendMessage, null);
});

test('Like view preserves profile identity but priority and Rose controls are never authorized', () => {
 const screen = read(like);
 assert.equal(screen.kind, 'like'); assert.equal(screen.identity, read(profile).identity);
 assert.equal(screen.controls.comment.label, 'Edit comment'); assert.equal(screen.controls.sendLike, null);
 assert.equal(screen.controls.skip, null); assert.match(screen.reason, /priority|verified/i);
 assert.equal(screen.composerText, '');
});

test('screen revisions include bounds while profile identity requires substance beyond name', () => {
 const original = read(profile), moved = read(profile.replace('[53,642][1027,1616]', '[53,643][1027,1617]'));
 assert.notEqual(original.screenKey, moved.screenKey); assert.equal(original.identity, moved.identity);
 const other = read(profile.replace('Hiking &amp; coffee.', 'Books &amp; tea.'));
 assert.notEqual(original.identity, other.identity);
 const noPrompt = read(profile.replace('Prompt: A perfect weekend. Answer: Hiking &amp; coffee.', ''));
 assert.equal(noPrompt.identity, null); assert.equal(noPrompt.controls.skip, null);
});

test('disabled or duplicate selectors and non-Discover navigation cannot authorize actions', () => {
 assert.equal(read(profile.replace('content-desc="Skip Sample"', 'content-desc="Skip Sample"').replace(/(<node[^>]*content-desc="Skip Sample"[^>]*enabled=")true/, '$1false')).controls.skip, null);
 assert.equal(read(profile.replace('content-desc="Discover"', 'content-desc="Standouts"')).kind, 'blocked');
 const duplicate = profile.replace('</hierarchy>', '<node text="" content-desc="Skip Sample" package="co.hinge.app" class="android.widget.Button" enabled="true" clickable="true" bounds="[1,1][40,40]" /></hierarchy>');
 assert.equal(read(duplicate).kind, 'blocked');
});

test('foreground mismatch and system or unknown dialogs block all controls', () => {
 assert.equal(read(profile, { foreground: 'com.android.launcher3' }).kind, 'blocked');
 for (const extra of ['<node package="com.android.systemui" class="android.view.View" text="Permission" />', '<node package="co.hinge.app" class="android.app.Dialog" text="Continue" />']) {
  const screen = read(profile.replace('</hierarchy>', extra + '</hierarchy>'));
  assert.equal(screen.kind, 'blocked'); assert.equal(screen.controls.skip, null);
 }
 assert.equal(read(profile, { platform: 'bumble', foreground: 'com.bumble.app' }).kind, 'blocked');
});

test('strict XML parsing rejects malformed, unbounded, entity and ambiguous documents', () => {
 for (const xml of [null, '', '<hierarchy><node></hierarchy>', '<hierarchy/><hierarchy/>', '<!DOCTYPE hierarchy [<!ENTITY x SYSTEM "file:///secret">]><hierarchy/>', '<hierarchy><node text="&unknown;" /></hierarchy>', '<hierarchy><node text="one" text="two" /></hierarchy>', '<hierarchy><node text="a & b" /></hierarchy>', profile + 'garbage', '<hierarchy>' + '<node>'.repeat(150) + '</node>'.repeat(150) + '</hierarchy>', ' '.repeat(2 * 1024 * 1024 + 1)]) {
  const screen = read(xml); assert.equal(screen.kind, 'blocked'); assert.equal(screen.controls.skip, null);
 }
});

test('XML entities decode once without treating profile text as markup', () => {
 const screen = read(profile.replace('Hiking &amp; coffee.', 'Tea &lt;3 &quot;books&quot; &apos;yes&apos; &#x1F600; &amp;lt;'));
 assert.equal(screen.context.bio, 'A perfect weekend: Tea <3 "books" \'yes\' 😀 &lt;');
 assert.equal(read(profile.replace('Hiking &amp; coffee.', '&#0;')).kind, 'blocked');
});

test('network failures block even an otherwise recognized profile', () => {
 const broken = profile.replace('</hierarchy>', '<node package="co.hinge.app" class="android.widget.TextView" text="No network connection" /></hierarchy>');
 assert.equal(read(broken).kind, 'blocked'); assert.match(read(broken).reason, /network/i);
 const matches = fs.readFileSync(path.join(__dirname, 'fixtures/mobile/hinge-matches-offline.xml'), 'utf8');
 assert.equal(read(matches).kind, 'blocked'); assert.match(read(matches).reason, /network/i); assert.equal(read(matches).emptyConversation, false);
});

test('observed scroll details provide only actual sibling-attributed profile facts', () => {
 const details = fs.readFileSync(path.join(__dirname, 'fixtures/mobile/hinge-profile-details.xml'), 'utf8');
 const screen = read(details);
 assert.match(screen.context.bio, /Age: 30/); assert.match(screen.context.bio, /Religion: Sample religion/); assert.match(screen.context.bio, /Languages Spoken: English/);
 assert.doesNotMatch(screen.context.bio, /Height:|Dating Intentions:/);
 assert.equal(screen.identity,read(profile).identity);
 assert.equal(screen.controls.sendLike,null);
});

test('a photo clipped by its scrolling container cannot supply an actionable Like', () => {
 const clipped = profile.replace('scrollable="true" long-clickable="false" password="false" selected="false" bounds="[0,642][1080,2179]"', 'scrollable="true" long-clickable="false" password="false" selected="false" bounds="[0,700][1080,2179]"');
 assert.equal(read(clipped).controls.like, null); assert.equal(read(clipped).photos[0].like,null);
});

test('compressed Hinge Discover identifies the inert photo surface below a separate filter and banner', () => {
 const photo = '<node class="android.widget.ImageView" content-desc="Sample&apos;s photo" clickable="false" bounds="[40,774][680,1112]"/>';
 const owner = '<node class="android.view.View" clickable="false" scrollable="true" bounds="[0,774][720,1112]">';
 const filter = '<node class="android.widget.HorizontalScrollView" scrollable="true" bounds="[0,80][720,146]"/>';
 const banner = '<node class="android.view.View" clickable="true" bounds="[40,380][680,510]"/>';
 const chrome = '<node class="android.view.View" content-desc="Discover" selected="true" bounds="[0,1112][144,1228]"/><node class="android.widget.Button" content-desc="Skip Sample" clickable="true" bounds="[40,972][160,1092]"/>';
 const feed = (content, extra='') => '<hierarchy><node package="co.hinge.app" class="android.widget.FrameLayout" bounds="[0,0][720,1280]">'+filter+banner+content+chrome+extra+'</node></hierarchy>';
 const ordinary = owner + photo + '</node>';
 const current = read(feed(ordinary),{photoIdentity:'0123456789abcdef'});
 assert.equal(current.kind,'profile');
 assert.deepEqual(current.scrollSurface,{x:40,y:774,width:640,height:338});
 assert.equal(current.photos[0].like,null);
 const overlay='<node class="android.view.View" clickable="true" bounds="[280,790][460,1100]"/>';
 const nativeControl='<node class="android.widget.Button" clickable="false" bounds="[280,790][460,1100]"/>';
 for (const xml of [feed(ordinary, overlay), feed(ordinary,nativeControl), feed(ordinary+ordinary),
  feed(owner+'</node>'+photo), feed(ordinary.replace('scrollable="true"','long-clickable="true" scrollable="true"')),
  feed(ordinary.replace('class="android.widget.ImageView"', 'long-clickable="true" class="android.widget.ImageView"')),
  feed(ordinary.replace('[0,774][720,1112]','[0,774][700,1112]'))]) {
  assert.equal(read(xml).scrollSurface,null);
 }
 assert.equal(Object.hasOwn(read(profile),'scrollSurface'),false);
 assert.equal(Object.hasOwn(read(feed(ordinary,'<node class="android.app.Dialog"/>')),'scrollSurface'),false);
});

function withSaveForLater(xml) {
 const row=/<node[^>]*bounds="\[53,1963\]\[216,2126\]"[^>]*>(<node[^>]*content-desc="Skip Sample"[^>]*\/>)<\/node>/;
 const saveBox='[53,1746][216,1909]';
 const wrapper='<node class="android.view.View" package="co.hinge.app" enabled="true" clickable="false"';
 const save='<node class="android.widget.Button" package="co.hinge.app" content-desc="Save Sample&apos;s profile for later" enabled="true" clickable="true" focusable="true" bounds="'+saveBox+'" />';
 return xml.replace(row,wrapper+' bounds="[53,1746][216,2126]">'+wrapper+' bounds="'+saveBox+'">'+save+'</node>$1</node>');
}

test('Save for later above Skip leaves ordinary Discover and Like confirmation targets unchanged',()=>{
 for(const [xml,kind] of [[profile,'profile'],[like,'like']]){
  const screen=read(withSaveForLater(xml),{commentText:''}),original=read(xml,{commentText:''});
  assert.equal(screen.kind,kind,screen.reason);
  assert.deepEqual(screen.controls,original.controls);
  assert.equal(screen.identity,original.identity);
 }
 assert.equal(read(withSaveForLater(like)).controls.sendLike,null);
});

test('Save for later accepts trailing name whitespace without changing profile ownership or targets',()=>{
 for(const xml of [profile,like])for(const name of ['Sample',"Sam O'Neil",'Dotted İ']){
  const saved=withSaveForLater(xml).replaceAll('Sample',name);
  const before=read(saved,{commentText:''});
  for(const space of [' ','  ','&#160;']){
   const changed=saved.replace('Save '+name+'&apos;', 'Save '+name+space+'&apos;');
   const s=read(changed,{commentText:''});
   assert.equal(s.kind,xml===profile?'profile':'like',s.reason);
   assert.equal(s.identity,before.identity);
   assert.deepEqual(s.controls,before.controls);
   assert.deepEqual(s.saveSkipBounds,before.saveSkipBounds);
   assert.notEqual(s.screenKey,before.screenKey);
   assert.equal(read(changed).controls.sendLike,null);
  }
 }
});

test('Save for later still rejects an ambiguous owner, edited suffix or mixed duplicate',()=>{
 for(const xml of [profile,like]){
  const saved=withSaveForLater(xml),spaced=saved.replace('Save Sample','Save Sample ');
  const extra=saved.match(/<node[^>]*content-desc="Save Sample[^>]*\/>/)[0];
  for(const changed of [spaced.replace('Save Sample','Save sample'),spaced.replace('Save Sample','Save Sample Jr'),
   spaced.replace('&apos;s profile','&apos; s profile'),spaced.replace('for later','for later today'),
   spaced.replace('</hierarchy>',extra+'</hierarchy>')]){
   const s=read(changed,{commentText:''});
   assert.equal(s.kind,'blocked');
   assert.ok(Object.values(s.controls).every(c=>c===null));
  }
 }
});

test('Save for later requires the current person, paired controls and unobstructed actions',()=>{
 for(const xml of [profile,like]){
  const saved=withSaveForLater(xml);
  const button=saved.match(/<node[^>]*content-desc="Save Sample[^>]*\/>/)[0];
  for(const changed of [
   saved.replace('Save Sample','Save Other'),saved.replace('for later','for later now'),
   saved.replace(button,button+button),saved.replace(button,'').replace('</hierarchy>',button+'</hierarchy>'),
   saved.replace(button,button.replace('android.widget.Button','android.widget.ImageButton')),
   saved.replace(button,button.replace('clickable="true"','clickable="true" long-clickable="true"')),
   saved.replaceAll('[53,1746][216,1909]','[53,1846][216,2009]'),
   saved.replace('[53,1746][216,2126]','[53,1800][216,2126]'),
  ]){
   const s=read(changed,{commentText:''});
   assert.equal(s.kind,'blocked');
   assert.ok(Object.values(s.controls).every(c=>c===null));
  }
 }
});

test('Save for later may not cover a photo Like or sit inside the submission form',()=>{
 const covered=withSaveForLater(profile).replace('[875,1464][1001,1590]','[53,1746][216,1909]');
 const inside=withSaveForLater(like).replaceAll('[53,1746][216,1909]','[53,1270][216,1433]')
  .replace('[53,1746][216,2126]','[53,1270][216,2126]');
 for(const xml of [covered,inside]){
  const screen=read(xml,{commentText:''});
  assert.equal(screen.kind,'blocked');
  assert.ok(Object.values(screen.controls).every(c=>c===null));
 }
});

test('Save for later stays above the Discover tab and outside the center swipe path',()=>{
 const saved=withSaveForLater(profile);
 const moved=saved.replaceAll('[53,1746][216,','[459,1746][622,').replace('[53,1963][216,2126]','[459,1963][622,2126]');
 assert.equal(read(moved).kind,'blocked');
 const separated=saved.replaceAll('[53,1746][216,1909]','[53,800][216,963]').replace('[53,1746][216,2126]','[53,800][216,2126]');
 assert.equal(read(separated).kind,'blocked');
 assert.deepEqual(read(saved).saveSkipBounds,{x:53,y:1746,width:163,height:380});
});

test('only observed button classes and a shared photo card authorize Like or Skip', () => {
 const skipView = profile.replace(/(<node[^>]*class=")android\.widget\.Button("[^>]*content-desc="Skip Sample")/, '$1android.view.View$2');
 assert.equal(read(skipView).controls.skip,null);
 const likeView = profile.replace(/(<node[^>]*class=")android\.widget\.Button("[^>]*content-desc="Like photo")/, '$1android.view.View$2');
 assert.equal(read(likeView).controls.like,null);
 const detached=profile.replace(/<node[^>]*content-desc="Like photo"[^>]*\/>/,'').replace('</hierarchy>','<node text="" content-desc="Like photo" package="co.hinge.app" class="android.widget.Button" enabled="true" clickable="true" bounds="[875,1464][1001,1590]" /></hierarchy>');
 assert.equal(read(detached).controls.like,null);
});

test('valid XML permits a greater-than character inside quoted text', () => {
 const screen=read(profile.replace('Hiking &amp; coffee.','Coffee > tea.'));
 assert.equal(screen.context.bio,'A perfect weekend: Coffee > tea.');
});

test('custom clickable same-package overlays cannot intercept profile actions',()=>{
 const overlay='<node package="co.hinge.app" class="android.view.View" text="Continue" clickable="true" enabled="true" bounds="[0,0][1080,2400]" />';const s=read(profile.replace('</hierarchy>',overlay+'</hierarchy>'));assert.equal(s.kind,'blocked');
});
test('missing or zero-sized ancestor bounds cannot authorize a photo tap',()=>{
 for(const replacement of ['bounds="invalid"','bounds="[0,0][0,0]"']){const altered=profile.replace('bounds="[0,0][1080,2400]"',replacement);assert.equal(read(altered).photos.some(p=>p.like),false)}
});
test('invalid XML self-close syntax and forbidden raw characters fail closed',()=>{
 assert.equal(read(profile.replace('/>','/ >')).kind,'blocked');assert.equal(read(profile.replace('Hiking &amp; coffee.','Hiking \ufffe')).kind,'blocked');
});
test('local photo evidence enables a name-only card, but never blocked screens',()=>{
 const xml=profile.replace('Prompt: A perfect weekend. Answer: Hiking &amp; coffee.','');
 const s=read(xml,{photoIdentity:'0123456789abcdef'});assert.ok(s.identity);assert.ok(s.controls.like);assert.ok(s.controls.skip);
 assert.equal(read(xml,{photoIdentity:'bad'}).identity,null);
 assert.equal(read(xml,{photoIdentity:'0123456789abcdef',foreground:'other.app'}).controls.like,null);
});
test('observed priority Like needs independently verified comment contents',()=>{
 const empty=read(like,{commentText:''});assert.equal(empty.controls.sendLike.label,'Send priority like');assert.ok(empty.controls.composer);assert.equal(empty.composerTextVerified,true);
 const typed=read(like,{commentText:'Hello'});assert.equal(typed.composerText,'Hello');assert.equal(typed.composerTextVerified,true);
 assert.equal(read(like).controls.sendLike,null);assert.equal(read(like).composerTextVerified,false);
 const unknown=like.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" text="Buy" clickable="true" enabled="true" bounds="[1,1][50,50]" /></hierarchy>');assert.equal(read(unknown,{commentText:''}).kind,'blocked');
 const duplicated=like.replace('content-desc="Send a Rose"','content-desc="Send priority like"');assert.equal(read(duplicated,{commentText:''}).controls.sendLike,null);
});
test('Hinge cropped photo rectangles cannot authorize a Like even if XML calls them visible',()=>{
 const cropped=profile.replaceAll('[53,642][1027,1616]','[53,1000][1027,1616]');assert.equal(read(cropped).controls.like,null);
});
test('observed comment-submit labels must agree with independently read field contents',()=>{
 const typed=like.replace('Send priority like','Send priority like with message').replace('Send a Rose','Send a Rose with message');
 assert.equal(read(typed,{commentText:'Hello'}).controls.sendLike.label,'Send priority like with message');
 assert.equal(read(typed,{commentText:''}).controls.sendLike,null);
 assert.equal(read(like,{commentText:'Hello'}).controls.sendLike,null);
});

const roseOffer=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-rose-offer.xml'),'utf8');
test('exact observed Rose offer exposes only Send Like anyway',()=>{
 const s=read(roseOffer);assert.equal(s.kind,'likeOffer');assert.equal(s.controls.sendLike.label,'Send Like anyway');assert.deepEqual(s.controls.sendLike.bounds,{x:306,y:2138,width:468,height:126});assert.equal(s.controls.like,null);assert.equal(s.controls.skip,null);assert.equal(s.controls.comment,null);
});
test('Rose offer rejects wrong title, altered offer and ambiguous normal action',()=>{
 for(const xml of [roseOffer.replace('Send a Rose instead?','Buy more Likes?'),roseOffer.replace('Upgrade your Like to a Rose to be seen first and increase your chance of a match.','Buy a Rose now'),roseOffer.replace('bounds="[306,2138][774,2264]"','bounds="invalid"'),roseOffer.replace('text="Send a Rose"','text="Send Like anyway"')])assert.equal(read(xml).controls.sendLike,null);
});

test('generic native prompt Like is ignored while photo Likes remain the only targets',()=>{const xml=profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" text="" content-desc="Like" clickable="true" enabled="true" bounds="[875,2070][1001,2179]" /></hierarchy>');const s=read(xml);assert.equal(s.kind,'profile');assert.equal(s.controls.like.label,'Like photo');assert.equal(s.photos.length,read(profile).photos.length);assert.equal(read(xml.replace('content-desc="Like"','content-desc="Buy"')).kind,'blocked');});

test('observed voice-prompt buttons never become photo Like targets',()=>{const xml=profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" content-desc="Play Voice Prompt" clickable="true" enabled="true" bounds="[101,1956][227,2082]" /><node class="android.widget.Button" package="co.hinge.app" content-desc="Like voice prompt" clickable="true" enabled="true" bounds="[875,2174][1001,2179]" /></hierarchy>');const s=read(xml);assert.equal(s.kind,'profile');assert.equal(s.controls.like.label,'Like photo');});

test('captioned photo Like requires the same verified full photo geometry',()=>{const s=read(profile.replace('content-desc="Like photo"','content-desc="Like photo prompt"'));assert.equal(s.kind,'profile');assert.ok(s.identity);assert.equal(s.controls.like.label,'Like photo prompt');const cropped=read(profile.replace('content-desc="Like photo"','content-desc="Like photo prompt"').replaceAll('[53,642][1027,1616]','[53,1000][1027,1616]'));assert.equal(cropped.controls.like,null);});

test('captioned photo shares a tightly bounded card with its Like button outside the image wrapper',()=>{
 const xml='<hierarchy><node class="android.widget.FrameLayout" package="co.hinge.app" bounds="[0,0][1080,2400]"><node class="android.view.View" content-desc="Discover" selected="true" bounds="[0,2179][216,2337]"/><node class="android.widget.Button" content-desc="Skip Sample" enabled="true" clickable="true" bounds="[53,1963][216,2126]"/><node class="android.view.View" bounds="[53,665][1027,1774]"><node class="android.widget.TextView" text="A photo caption" bounds="[53,665][1027,800]"/><node class="android.view.View" bounds="[53,800][1027,1774]"><node class="android.widget.ImageView" content-desc="Sample&apos;s photo" bounds="[53,800][1027,1774]"/></node><node class="android.view.View" bounds="[849,1596][1027,1774]"><node class="android.widget.Button" content-desc="Like photo prompt" enabled="true" clickable="true" bounds="[875,1622][1001,1748]"/></node></node></node></hierarchy>';
 const options={photoIdentity:'0123456789abcdef'},s=read(xml,options);assert.equal(s.kind,'profile');assert.equal(s.controls.like?.label,'Like photo prompt');assert.equal(read(xml.replace('[53,665][1027,1774]','[0,0][1080,2179]'),options).controls.like,null);assert.equal(read(xml.replace('[53,665][1027,1774]','[53,400][1027,1774]'),options).controls.like,null);
});

test('video Like buttons are recognized as profile content but never photo targets',()=>{const s=read(profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" content-desc="Like video" enabled="true" clickable="true" bounds="[875,1819][1001,1945]" /></hierarchy>'));assert.equal(s.kind,'profile');assert.equal(s.controls.like.label,'Like photo');});

test('Hinge video unmute control does not interrupt profile review or become a Like target',()=>{const xml=profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" content-desc="Unmute video" enabled="true" clickable="true" bounds="[64,1939][190,1963]" /></hierarchy>');const before=read(profile),s=read(xml);assert.equal(s.kind,'profile');assert.equal(s.identity,before.identity);assert.deepEqual(s.controls,before.controls);assert.deepEqual(s.photos,before.photos);assert.equal(read(xml.replace('Unmute video','Buy video')).kind,'blocked');});

test('Like confirmation excludes photos below its comment editor and gives images unique keys',()=>{const extra='<node package="co.hinge.app" class="android.widget.ImageView" content-desc="Sample&apos;s photo" bounds="[53,1528][1027,2179]" />';const xml=like.replace('</hierarchy>',extra+'</hierarchy>'),s=read(xml,{commentText:''});assert.equal(s.kind,'like');assert.equal(s.photos.length,1);assert.deepEqual(s.photos[0].bounds,{x:95,y:181,width:890,height:790});assert.ok(s.controls.sendLike);});

test('Hinge video prompt Like is recognized but never chosen as a photo target',()=>{const xml=profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" content-desc="Like video prompt" enabled="true" clickable="true" bounds="[875,1887][1001,2013]" /></hierarchy>');const before=read(profile),s=read(xml);assert.equal(s.kind,'profile');assert.equal(s.identity,before.identity);assert.deepEqual(s.controls,before.controls);assert.deepEqual(s.photos,before.photos);assert.equal(read(xml.replace('Like video prompt','Buy video prompt')).kind,'blocked');});

test('Hinge Like confirmation ignores known profile buttons only below the confirmation form',()=>{for(const label of ['Like','Like photo','Like prompt','Like video','Like video prompt','Like photo prompt','Unmute video','Play Voice Prompt','Like voice prompt','Show caption','Hide caption']){const extra='<node package="co.hinge.app" class="android.widget.Button" content-desc="'+label+'" enabled="true" clickable="true" bounds="[875,1969][1001,2095]" />';const xml=like.replace('</hierarchy>',extra+'</hierarchy>');const s=read(xml,{commentText:''});assert.equal(s.kind,'like',label);assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(s.controls.like,null);assert.equal(read(xml.replace('[875,1969][1001,2095]','[875,500][1001,626]'),{commentText:''}).kind,'blocked');assert.equal(read(like.replace('</hierarchy>',extra.replace(label,'Buy unknown')+'</hierarchy>'),{commentText:''}).kind,'blocked');}});

test('caption visibility controls never interrupt a profile or become Like targets',()=>{for(const label of ['Show caption','Hide caption']){const xml=profile.replace('</hierarchy>','<node class="android.widget.Button" package="co.hinge.app" content-desc="'+label+'" enabled="true" clickable="true" bounds="[64,1554][190,1680]" /></hierarchy>');const before=read(profile),s=read(xml);assert.equal(s.kind,'profile',label);assert.equal(s.identity,before.identity);assert.deepEqual(s.controls,before.controls);assert.deepEqual(s.photos,before.photos);const bad=read(xml.replace(label,'Purchase caption'));assert.equal(bad.kind,'blocked');assert.match(bad.reason,/Purchase caption/);}});

test('caption controls inside the selected confirmation photo are harmless but cannot overlap its comment or send controls',()=>{for(const label of ['Show caption','Hide caption']){const extra='<node package="co.hinge.app" class="android.widget.Button" content-desc="'+label+'" enabled="true" clickable="true" bounds="[105,202][220,318]" />';const xml=like.replace('</hierarchy>',extra+'</hierarchy>'),s=read(xml,{commentText:''});assert.equal(s.kind,'like');assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(s.controls.like,null);for(const b of ['[105,1000][220,1100]','[0,202][220,318]','[105,20][220,136]'])assert.equal(read(xml.replace('[105,202][220,318]',b),{commentText:''}).kind,'blocked');assert.equal(read(xml.replace(label,'Buy caption'),{commentText:''}).kind,'blocked');}});

test('clipped Hinge photos expose a scroll hint without authorizing a Like',()=>{
 const top=read(profile.replaceAll('[53,642][1027,1616]','[53,642][1027,1200]'));
 assert.equal(top.photos[0].revealDirection,'down');assert.equal(top.photos[0].like,null);
 const bottom=read(profile.replaceAll('[53,642][1027,1616]','[53,1312][1027,2179]'));
 assert.equal(bottom.photos[0].revealDirection,'up');assert.equal(bottom.photos[0].like,null);
 assert.equal(read(profile).photos[0].revealDirection,null);
 const interior=read(profile.replaceAll('[53,642][1027,1616]','[53,850][1027,1400]'));
 assert.equal(interior.photos[0].revealDirection,null);assert.equal(interior.photos[0].like,null);
});

const friendTakeButton='<node class="android.widget.Button" package="co.hinge.app" content-desc="Like Sample&apos;s Friend&apos;s Take" clickable="true" enabled="true" bounds="[875,1969][1001,2095]" />';
test('Friends Take with trailing name whitespace remains background content only',()=>{
 const s=read(profile.replace('</hierarchy>',friendTakeButton.replace('Sample&apos;', 'Sample &apos;')+'</hierarchy>'));
 assert.equal(s.kind,'profile');
 assert.deepEqual(s.controls,read(profile).controls);
});
test('Friends Take Like is recognized as content but only a photo can be targeted',()=>{
 const xml=profile.replace('</hierarchy>',friendTakeButton+'</hierarchy>'),s=read(xml);
 assert.equal(s.kind,'profile');assert.equal(s.controls.like.label,'Like photo');
 assert.equal(s.photos.length,read(profile).photos.length);
 const withoutPhoto=xml.replace(/<node[^>]*content-desc="Like photo"[^>]*\/>/,'');
 assert.equal(read(withoutPhoto).kind,'profile');assert.equal(read(withoutPhoto).controls.like,null);
});
test('Friends Take labels must match the current profile and native button exactly',()=>{
 for(const button of [friendTakeButton.replace('Like Sample','Like SomeoneElse'),friendTakeButton.replace('Take"','Take Premium"'),friendTakeButton.replace('android.widget.Button','custom.Button')]){
  assert.equal(read(profile.replace('</hierarchy>',button+'</hierarchy>')).kind,'blocked');
 }
});
test('Friends Take background button is ignored only below the Like confirmation form',()=>{
 const xml=like.replace('</hierarchy>',friendTakeButton+'</hierarchy>');
 const s=read(xml,{commentText:''});assert.equal(s.kind,'like');assert.ok(s.controls.sendLike);assert.equal(s.controls.like,null);
 assert.equal(read(xml.replace('[875,1969][1001,2095]','[875,500][1001,626]'),{commentText:''}).kind,'blocked');
 assert.equal(read(xml.replace('Like Sample','Like SomeoneElse'),{commentText:''}).kind,'blocked');
});

function clippedCaptionLike(label='Show caption',position='[105,91][220,206]',wrapper='[95,181][985,971]'){
 const photo=/<node\b(?=[^>]*class="android\.widget\.ImageView")(?=[^>]*content-desc="Sample(?:&apos;|')s photo")[^>]*\/>/;
 assert.match(like,photo);
 return like.replace(photo,image=>'<node class="android.view.View" bounds="'+wrapper+'"><node class="android.view.View" bounds="[95,118][985,971]"><node class="android.view.View" bounds="[95,181][985,971]">'+image+'</node></node><node class="android.view.View" bounds="[133,91][947,206]"><node class="android.widget.Button" content-desc="'+label+'" clickable="true" enabled="true" bounds="'+position+'" /></node></node>');
}
test('caption clipped behind the header stays bound to the selected confirmation image',()=>{
 for(const label of ['Show caption','Hide caption']){
  const s=read(clippedCaptionLike(label),{commentText:''});
  assert.equal(s.kind,'like');assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(s.controls.like,null);assert.equal(s.photos.length,1);
 }
});
test('clipped caption recognition rejects other containers, labels and positions',()=>{
 for(const xml of [clippedCaptionLike('Buy caption'),clippedCaptionLike('Show caption','[105,20][220,136]'),clippedCaptionLike('Show caption','[0,91][220,206]'),clippedCaptionLike('Show caption','[105,1000][220,1120]'),clippedCaptionLike('Show caption','[105,91][220,206]','[0,0][1080,2400]')]){
  assert.equal(read(xml,{commentText:''}).kind,'blocked');
 }
});

const videoClock='<node class="android.view.View" bounds="[53,1336][1027,1701]"><node class="android.widget.Button" content-desc="Unmute video" clickable="true" enabled="true" bounds="[64,1347][190,1473]" /><node class="android.view.View" text="" content-desc="Elapsed time: 13 seconds" clickable="false" scrollable="false" enabled="true" bounds="[902,1380][985,1441]" /></node>';
test('inert elapsed counter beside native Unmute video does not invalidate a stationary photo',()=>{
 const xml=profile.replace('</hierarchy>',videoClock+'</hierarchy>'),a=read(xml),b=read(xml.replace('13 seconds','16 seconds'));
 assert.equal(a.kind,'profile');assert.equal(b.screenKey,a.screenKey);assert.equal(b.identity,a.identity);assert.deepEqual(b.controls,a.controls);assert.deepEqual(b.photos,a.photos);
});
test('elapsed-counter normalization preserves action, geometry and other text changes',()=>{
 const xml=profile.replace('</hierarchy>',videoClock+'</hierarchy>'),a=read(xml);
 for(const change of [xml.replace('[902,1380][985,1441]','[902,1381][985,1442]'),xml.replace('[875,1464][1001,1590]','[875,1465][1001,1591]'),xml.replace('Hiking &amp; coffee.','Books &amp; tea.')])assert.notEqual(read(change).screenKey,a.screenKey);
 for(const sample of [xml.replace('Unmute video','Different control'),xml.replace('content-desc="Elapsed time: 13 seconds" clickable="false"','content-desc="Elapsed time: 13 seconds" clickable="true"'),xml.replace('text="" content-desc="Elapsed time','text="Other text" content-desc="Elapsed time')])assert.notEqual(read(sample).screenKey,read(sample.replace('13 seconds','16 seconds')).screenKey);
});

const {clippedVideoClock}=require('./fixtures/hinge-clipped-video-clock.cjs');
const {photoFormVideoClock}=require('./fixtures/hinge-photo-form-video-clock.cjs');
const {videoPairClock}=require('./fixtures/hinge-video-pair-clock.cjs');
test('a lower playing video clock does not invalidate the named video observation above it',()=>{
 const before=read(videoPairClock(0)),after=read(videoPairClock(6));
 assert.equal(before.kind,'profile');assert.equal(before.identity,null);
 assert.deepEqual(before.photos,[]);assert.deepEqual(before.prompts,[]);
 assert.ok(Object.values(before.controls).every(value=>value===null));
 assert.deepEqual(before.reviewScrollSurface,{x:40,y:137,width:640,height:436});
 assert.deepEqual(after,before);
});
test('video-pair clock normalization retains ownership, native player and inert timer requirements',()=>{
 const xml=videoPairClock();
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 const samples=[
  xml.replace('Example&apos;s video','Other&apos;s video'),xml.replace('Skip Example','Skip Other'),
  xml.replace('Like video prompt','Unknown control'),xml.replace('Video prompt: Example activity','Unknown content'),
  xml.replace('selected="true"','selected="false"'),
  mutate('first-body','clickable="false"','clickable="true"'),
  mutate('lower-texture','class="android.view.TextureView"','class="android.view.View"'),
  mutate('lower-player','class="ycl"','class="UnknownPlayer"'),
  mutate('lower-timer','clickable="false"','clickable="true"'),
  mutate('lower-timer','focusable="false"','focusable="true"'),
  mutate('lower-timer','text=""','text="Other text"'),
  mutate('lower-timer','enabled="true"','enabled="false"'),
  mutate('lower-overlay','clickable="false"','clickable="true"'),
  mutate('lower-controls','clickable="false"','clickable="true"'),
  xml.replace('[585,645][648,693]','[585,645][700,693]'),
  xml.replace('[40,613][680,853]','[40,613][680,1113]'),
  xml.replace('scrollable="true"','scrollable="false"'),
 ];
 for(const [index,sample]of samples.entries()){
  assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,read(sample.replace('0 seconds','6 seconds')).screenKey,'Mutation '+index);
 }
});
test('video-pair clock normalization keeps meaningful native text, geometry and controls fresh',()=>{
 const xml=videoPairClock(),before=read(xml);
 for(const sample of [xml.replace('Video prompt: Example activity','Video prompt: Different activity'),
  xml.replace('[585,645][648,693]','[585,644][648,692]'),
  xml.replace('[564,457][660,553]','[564,456][660,552]'),
  xml.replace('[40,525][680,1280]','[40,524][680,1280]'),
  xml.replaceAll('Example','Different'),xml.replace('Like video prompt','Like video'),
  xml.replace('[40,613][680,853]','[40,613][680,852]')]){
  assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,before.screenKey);
 }
});
test('a lower video clock cannot trap a verified blank photo form before Discover recovery',async()=>{
 const xml=photoFormVideoClock();let current=xml,refreshes=0;
 const Controller=require('../desktop/mobile-controller.cjs');
 const controller=new Controller({platform:'hinge',service:{},readEvidence:async()=>({hashes:['0123456789abcdef'],commentText:''}),
  android:{serial:'synthetic',inputEpoch:0,hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),
   deviceIdentity:async()=>({serial:'synthetic'}),tapControl:async()=>assert.fail('Recovery must not vote'),
   refreshFeed:async(_platform,valid)=>{assert.ok(valid());refreshes++;current=profile;}},wait:async()=>{}});
 controller.config.mode='like';controller.config.swipe.likeRatio=1;
 const token=controller.token(),before=await controller.read(token);
 assert.equal(before.kind,'like');assert.equal(before.nativePhotoForm,true);assert.equal(before.composerText,'');assert.ok(before.controls.sendLike);
 current=xml.replace('9 seconds','12 seconds');
 const after=await controller.fresh(before,token);
 assert.equal(after.identity,before.identity);assert.deepEqual(after.photos,before.photos);assert.deepEqual(after.controls,before.controls);
 await controller.refreshKnownFeed(before,token,()=>true);
 assert.equal(refreshes,1);assert.equal(controller.screen.kind,'profile');assert.equal(controller.session.count,0);assert.equal(controller.lastAction,null);
});
test('lower video clock normalization requires the native photo form and the same bounded feed owner',()=>{
 const xml=photoFormVideoClock(),options={photoIdentity:'0123456789abcdef',commentText:''};
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 const samples=[
  xml.replace('Edit comment','Other content'),
  xml.replace('Video prompt: Example activity','Unknown content'),
  mutate('form-clock-texture','class="android.view.TextureView"','class="android.view.View"'),
  mutate('form-clock-player','class="ycl"','class="UnknownPlayer"'),
  mutate('form-clock-timer','clickable="false"','clickable="true"'),
  mutate('form-clock-timer','focusable="false"','focusable="true"'),
  mutate('form-clock-timer','text=""','text="Other text"'),
  mutate('form-clock-timer','enabled="true"','enabled="false"'),
  mutate('form-clock-overlay','clickable="false"','clickable="true"'),
  mutate('form-clock-controls','clickable="false"','clickable="true"'),
  xml.replace('[585,770][648,818]','[585,770][700,818]'),
  xml.replace('[40,738][680,978]','[40,738][680,1120]'),
  xml.replace('bounds="[40,89][680,698]"','bounds="[40,89][680,800]"'),
  xml.replace('scrollable="true" bounds="[0,137][720,1112]"','scrollable="false" bounds="[0,137][720,1112]"'),
 ];
 for(const [index,sample]of samples.entries()){
  assert.notEqual(sample,xml);assert.notEqual(read(sample,options).screenKey,read(sample.replace('9 seconds','12 seconds'),options).screenKey,'Mutation '+index);
 }
});
test('lower video clock normalization retains changes to the actual form, controls and native media',()=>{
 const xml=photoFormVideoClock(),options={photoIdentity:'0123456789abcdef',commentText:''},before=read(xml,options);
 for(const sample of [xml.replace('Video prompt: Example activity','Video prompt: Another activity'),
  xml.replace('[585,770][648,818]','[585,769][648,817]'),
  xml.replace('[296,592][648,674]','[296,593][648,675]'),
  xml.replace('Sample','Different'),xml.replace('Send priority like','Send a Rose'),
  xml.replace('[40,650][680,1280]','[40,649][680,1280]')]){
  assert.notEqual(sample,xml);assert.notEqual(read(sample,options).screenKey,before.screenKey);
 }
 assert.equal(read(xml,{photoIdentity:'0123456789abcdef'}).controls.sendLike,null);
 assert.equal(read(xml,{...options,commentText:'Unsent draft'}).controls.sendLike,null);
});
test('a clipped native video timer cannot interrupt fresh verification of a stationary photo',async()=>{
 const xml=profile.replace('</hierarchy>',clippedVideoClock()+'</hierarchy>');
 let current=xml;
 const Controller=require('../desktop/mobile-controller.cjs');
 const controller=new Controller({platform:'hinge',service:{},android:{serial:'synthetic',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('Observation must not tap')}});
 const token=controller.token(),before=await controller.read(token);
 assert.equal(before.kind,'profile');assert.ok(before.controls.like);
 current=xml.replace('13 seconds','18 seconds');
 const after=await controller.fresh(before,token);
 assert.equal(after.identity,before.identity);assert.deepEqual(after.photos,before.photos);assert.deepEqual(after.controls,before.controls);
 current=current.replace('Hiking &amp; coffee.','Books &amp; tea.');
 await assert.rejects(controller.fresh(after,token),{code:'MOBILE_SCREEN_CHANGED'});
});
test('the current rol video player keeps a stationary photo fresh while its lower timer advances',async()=>{
 const xml=profile.replace('</hierarchy>',clippedVideoClock().replace('class="ycl"','class="rol"')+'</hierarchy>');
 let current=xml;
 const Controller=require('../desktop/mobile-controller.cjs');
 const controller=new Controller({platform:'hinge',service:{},android:{serial:'synthetic',inputEpoch:0,
  hierarchy:async()=>({xml:current,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('Observation must not tap')}});
 const token=controller.token(),before=await controller.read(token);
 assert.equal(before.kind,'profile');assert.ok(before.controls.like);
 current=xml.replace('13 seconds','0 seconds');
 const after=await controller.fresh(before,token);
 assert.equal(after.identity,before.identity);assert.deepEqual(after.photos,before.photos);assert.deepEqual(after.controls,before.controls);
 current=current.replace('[875,1464][1001,1590]','[875,1465][1001,1591]');
 await assert.rejects(controller.fresh(after,token),{code:'MOBILE_SCREEN_CHANGED'});
});
test('rol timer normalization keeps the exact inert native player and bounded clock requirements',()=>{
 const xml=profile.replace('</hierarchy>',clippedVideoClock().replace('class="ycl"','class="rol"')+'</hierarchy>');
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 for(const sample of [
  xml.replace('class="rol"','class="UnknownPlayer"'),xml.replace('class="rol"','class="custom.rol"'),
  mutate('clock-player','clickable="false"','clickable="true"'),mutate('clock-player','focusable="false"','focusable="true"'),
  mutate('clock-texture','class="android.view.TextureView"','class="android.view.View"'),
  mutate('clock-timer','clickable="false"','clickable="true"'),mutate('clock-timer','text=""','text="Other text"'),
  mutate('clock-overlay','clickable="false"','clickable="true"'),xml.replace('[585,1063][648,1111]','[585,1063][700,1111]'),
 ]){
  assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,read(sample.replace('13 seconds','0 seconds')).screenKey);
 }
 const before=read(xml);
 for(const sample of [xml.replace('[585,1063][648,1111]','[585,1062][648,1110]'),
  xml.replace('Video prompt: Example activity','Video prompt: Different activity'),xml.replace('Hiking &amp; coffee.','Books &amp; tea.')]){
  assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,before.screenKey);
 }
});
test('clipped video timer normalization requires the native player and inert bounded timer',()=>{
 const xml=profile.replace('</hierarchy>',clippedVideoClock()+'</hierarchy>');
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 const samples=[
  xml.replace('Video prompt: Example activity','Unknown content'),
  mutate('clock-texture','class="android.view.TextureView"','class="android.view.View"'),
  mutate('clock-player','class="ycl"','class="UnknownPlayer"'),
  mutate('clock-timer','clickable="false"','clickable="true"'),
  mutate('clock-timer','focusable="false"','focusable="true"'),
  mutate('clock-timer','text=""','text="Other text"'),
  mutate('clock-timer','enabled="true"','enabled="false"'),
  mutate('clock-controls','clickable="false"','clickable="true"'),
  mutate('clock-overlay','clickable="false"','clickable="true"'),
  xml.replace('[585,1063][648,1111]','[585,1063][700,1111]'),
 ];
 for(const [index,sample] of samples.entries()){assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,read(sample.replace('13 seconds','18 seconds')).screenKey,'Mutation '+index);}
});
test('clipped video clock changes retain media, geometry, controls and prompt text in screen freshness',()=>{
 const xml=profile.replace('</hierarchy>',clippedVideoClock()+'</hierarchy>'),before=read(xml);
 for(const sample of [xml.replace('[585,1063][648,1111]','[585,1062][648,1110]'),
  xml.replace('Video prompt: Example activity','Video prompt: Different activity'),
  xml.replace('Hiking &amp; coffee.','Books &amp; tea.'),xml.replace('[875,1464][1001,1590]','[875,1465][1001,1591]')]){
  assert.notEqual(sample,xml);assert.notEqual(read(sample).screenKey,before.screenKey);
 }
});


test('photo ownership tolerates trailing name whitespace in native labels',()=>{
 for(const name of ['Example','Dotted İ','Two Words']){
 const xml=profile.replaceAll('Sample',name).replaceAll(name+"'s photo",name+"  's photo");
 const s=read(xml);assert.equal(s.name,name);assert.equal(s.photos.length,1);assert.ok(s.controls.like);
 const noPrompt=xml.replace('Prompt: A perfect weekend. Answer: Hiking &amp; coffee.','');
 assert.ok(read(noPrompt,{photoIdentity:'0123456789abcdef'}).identity);assert.ok(read(noPrompt,{photoIdentity:'0123456789abcdef'}).controls.like);
 assert.equal(read(noPrompt).identity,null);
 }
});
test('photo ownership still rejects another name and non-photo labels',()=>{
 for(const label of ["Other 's photo","sample 's photo","Sample Extra 's photo","Sample 's video"]){
 const s=read(profile.replace("Sample's photo",label));assert.equal(s.photos.length,0);assert.equal(s.controls.like,null);
 }
});

const emptyQueue=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-empty.xml'),'utf8');
test('exact empty Discover queue exposes no actionable controls',()=>{const s=read(emptyQueue);assert.equal(s.kind,'empty');assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(v=>v===null));});
test('empty queue rejects missing body, wrong navigation and extra controls',()=>{
 for(const xml of [emptyQueue.replace('Try changing your filters','Different copy'),emptyQueue.replace('selected="true"','selected="false"'),emptyQueue.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.Button" text="Continue" clickable="true" enabled="true" bounds="[1,1][40,40]"/></hierarchy>')])assert.equal(read(xml).kind,'blocked');
});

// Synthetic navigation only: no captured messages or profile data belong in fixtures.
function emptyWithMessageBadge(message='Matches, 1 new message',likes='Likes You') {
 const tabs=['Discover','Standouts',likes,message,'Profile Hub'];
 const navigation='<node class="android.view.View" bounds="[0,2179][1080,2400]">'+tabs.map((text,i)=>'<node class="android.view.View" clickable="'+(i!==0)+'" selected="'+(i===0)+'" bounds="['+(i*216)+',2179]['+((i+1)*216)+',2337]"><node class="android.view.View" text="'+text+'" clickable="false" bounds="['+(i*216)+',2179]['+((i+1)*216)+',2337]"/></node>').join('')+'</node>';
 return emptyQueue.replace(/<node[^>]*text="Discover"[^>]*\/>/,navigation);
}
test('empty Discover accepts changing native message counts only as a navigation badge',()=>{
 for(const text of ['Matches, 1 new message','Matches, 2 new messages','Matches, 123 new messages']) {
  const s=read(emptyWithMessageBadge(text));assert.equal(s.kind,'empty');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.ok(Object.values(s.controls).every(v=>v===null));
 }
});
test('empty Discover recognizes independent Likes You and Matches counts in their native tabs',()=>{
 for(const [likes,matches] of [
  ['Likes You, 1 new like','Matches, 6 new messages'],['Likes You, 2 new likes','Matches'],
  ['Likes You, 123 new likes','Matches, 1 new message'],
 ]){
  const s=read(emptyWithMessageBadge(matches,likes));
  assert.equal(s.kind,'empty');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
  assert.ok(Object.values(s.controls).every(value=>value===null));
 }
});
test('empty Discover rejects Likes You badge duplicates, false owners and interactive labels',()=>{
 const xml=emptyWithMessageBadge('Matches, 6 new messages','Likes You, 1 new like');
 const badge=xml.match(/<node class="android.view.View" text="Likes You, 1 new like"[^>]*\/>/)[0];
 for(const sample of [
  xml.replace(badge,badge+badge),xml.replace('Likes You, 1 new like','Likes You, 0 new likes'),
  xml.replace('Likes You, 1 new like','Likes You, 1 new likes'),xml.replace('Likes You, 1 new like','Likes You, 2 new like'),
  xml.replace('Likes You, 1 new like','Likes You, 1 new like. Continue'),
  xml.replace(badge,badge.replace('clickable="false"','clickable="true"')),
  xml.replace(badge,badge.replace('clickable="false"','clickable="false" focusable="true"')),
  xml.replace(badge,badge.replace('clickable="false"','clickable="false" enabled="false"')),
  xml.replace(badge,badge.replace('[432,2179][648,2337]','[432,400][648,558]')),
  xml.replace('Likes You, 1 new like','swap').replace('Matches, 6 new messages','Likes You, 1 new like').replace('swap','Matches, 6 new messages'),
  xml.replace(badge,'').replace('</hierarchy>',badge+'</hierarchy>'),
  xml.replace('selected="true"','selected="false"'),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.widget.EditText" bounds="[10,10][100,100]"/></hierarchy>'),
  xml.replace('</hierarchy>','<node package="co.hinge.app" class="android.app.Dialog" bounds="[10,10][100,100]"/></hierarchy>'),
 ]){
  assert.notEqual(sample,xml);const s=read(sample);assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(value=>value===null));
 }
});
test('a pending Hinge Like resolves only after two independently verified badged empty feeds without input',async()=>{
 const Controller=require('../desktop/mobile-controller.cjs');
 const xml=emptyWithMessageBadge('Matches, 6 new messages','Likes You, 1 new like');
 for(const verified of [true,false]){
  let reads=0,saved;
  const guard={kind:'like',identity:'previous-card',name:'Previous',runId:'previous-run',sessionEndsAt:null};
  const controller=new Controller({platform:'hinge',wait:async()=>{},
   service:{request:async action=>{assert.equal(action,'load');return {sidebarConsentGiven:true}}},
   checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}},
   android:{serial:'synthetic',inputEpoch:0,hierarchy:async()=>{
    reads++;assert.equal(controller.lastAction,guard,'the first observation cannot release the pending action');
    return {foreground:'co.hinge.app',xml:reads===2&&!verified?xml.replace('Likes You, 1 new like','Unknown overlay'):xml};
   },tapControl:async()=>assert.fail('Do not repeat the Like'),refreshFeed:async()=>assert.fail('Observation must not restart the app')}});
  await controller.request('status');controller.lastAction=guard;controller.session.count=20;controller.reservedCount=20;
  const result=await controller.reconcilePending(guard,controller.token(),()=>true);
  assert.equal(reads,2);assert.equal(result,verified);assert.equal(controller.session.count,20);
  assert.equal(controller.lastAction,verified?null:guard);
  if(verified){assert.equal(saved.pendingAction,null);assert.equal(saved.session.count,20);}
 }
});
test('empty Discover rejects badge-like text outside the native navigation structure',()=>{
 const xml=emptyWithMessageBadge();
 for(const sample of [
  emptyQueue.replace('</hierarchy>','<node class="android.view.View" text="Matches, 1 new message" bounds="[648,2179][864,2337]"/></hierarchy>'),
  xml.replace('text="Matches, 1 new message" clickable="false"','text="Matches, 1 new message" clickable="true"'),
  xml.replace('text="Matches, 1 new message" clickable="false" bounds="[648,2179][864,2337]"','text="Matches, 1 new message" clickable="false" bounds="[648,400][864,558]"'),
  xml.replace('Matches, 1 new message','Matches, 1 new message. Buy now'),
  xml.replace('selected="true"','selected="false"'),
  xml.replace('</hierarchy>','<node class="android.widget.EditText" bounds="[10,10][100,100]"/></hierarchy>'),
  xml.replace('</hierarchy>','<node class="android.app.Dialog" bounds="[10,10][100,100]"/></hierarchy>'),
  xml.replace('</hierarchy>','<node package="com.android.systemui" bounds="[10,10][100,100]"/></hierarchy>'),
 ]) {const s=read(sample);assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(v=>v===null));}
});

// Synthetic error layout: public UI copy and geometry only, no captured user data.
const feedError = `<hierarchy><node package="co.hinge.app" class="android.view.View" bounds="[0,0][1080,2400]">
 <node class="android.widget.ScrollView" bounds="[0,356][1080,2179]">
  <node class="android.view.View" bounds="[274,1312][806,1380]"><node class="android.widget.TextView" text="Something went wrong" clickable="false" bounds="[274,1312][806,1380]"/></node>
  <node class="android.widget.TextView" text="Oops, something's gone wrong. Let's give it another try." clickable="false" bounds="[106,1401][974,1501]"/>
  <node class="android.view.View" clickable="true" enabled="true" bounds="[383,1590][698,1716]">
   <node class="android.widget.TextView" text="Try again" clickable="false" bounds="[454,1627][627,1678]"/>
   <node class="android.widget.Button" clickable="false" bounds="[383,1590][698,1715]"/>
  </node>
 </node>
 <node class="android.widget.TextView" text="Discover" clickable="false" bounds="[53,234][348,324]"/>
 <node class="android.view.View" bounds="[0,2179][1080,2400]">
  <node class="android.view.View" clickable="false" selected="true" bounds="[0,2179][216,2337]"><node class="android.view.View" content-desc="Discover" clickable="false" bounds="[0,2179][216,2337]"/></node>
  <node class="android.view.View" clickable="true" bounds="[216,2179][432,2337]"><node class="android.view.View" content-desc="Standouts" clickable="false" bounds="[216,2179][432,2337]"/></node>
  <node class="android.view.View" clickable="true" bounds="[432,2179][648,2337]"><node class="android.view.View" content-desc="Likes You" clickable="false" bounds="[432,2179][648,2337]"/></node>
  <node class="android.view.View" clickable="true" bounds="[648,2179][864,2337]"><node class="android.view.View" content-desc="Matches" clickable="false" bounds="[648,2179][864,2337]"/></node>
  <node class="android.view.View" clickable="true" bounds="[864,2179][1080,2337]"><node class="android.view.View" content-desc="Profile Hub" clickable="false" bounds="[864,2179][1080,2337]"/></node>
 </node>
</node></hierarchy>`;

test('recognized Discover feed error exposes only the native retry target',()=>{
 const s=read(feedError);
 assert.equal(s.kind,'feedError');assert.equal(s.identity,null);assert.equal(s.name,'');assert.deepEqual(s.photos,[]);
 assert.deepEqual(s.controls.retry.bounds,{x:383,y:1590,width:315,height:126});assert.equal(s.controls.retry.label,'Try again');assert.ok(s.controls.retry.key);assert.ok(s.screenKey);
 assert.ok(Object.entries(s.controls).every(([key,value])=>key==='retry'||value===null));
});

test('Discover retry rejects altered copy, ambiguous controls, geometry and navigation',()=>{
 const extra=node=>feedError.replace('</hierarchy>',node+'</hierarchy>');
 const samples=[
  feedError.replace('Something went wrong','Another error'),
  feedError.replace("Oops, something's gone wrong.", 'Unexpected failure.'),
  feedError.replace('Try again','Continue'),
  feedError.replace('selected="true"','selected="false"'),
  feedError.replace('text="Discover"','text="Standouts"'),
  feedError.replace('content-desc="Discover"','content-desc="Standouts"'),
  feedError.replace('class="android.view.View" clickable="true" enabled="true"','class="android.view.View" clickable="false" enabled="true"'),
  feedError.replace('enabled="true"','enabled="false"'),
  feedError.replace('enabled="true"','enabled="true" visible-to-user="false"'),
  feedError.replace('[383,1590][698,1716]','[383,1590][383,1716]'),
  feedError.replace('[383,1590][698,1716]','[383,1590][698,2300]'),
  feedError.replace('[383,1590][698,1715]','[383,1590][500,1715]'),
  feedError.replace('[454,1627][627,1678]','[1,1][40,40]'),
  feedError.replace('class="android.widget.Button"','class="android.view.View"'),
  feedError.replace('class="android.widget.ScrollView"','class="android.view.View"'),
  feedError.replace('co.hinge.app','other.app'),
  extra('<node class="android.widget.TextView" text="Try again" bounds="[1,1][40,40]"/>'),
  extra('<node class="android.widget.TextView" text="Subscribe" bounds="[1,1][40,40]"/>'),
  extra('<node class="android.view.View" clickable="true" bounds="[1,1][40,40]"/>'),
  extra('<node class="android.widget.EditText" bounds="[1,1][40,40]"/>'),
  extra('<node class="android.app.Dialog" bounds="[1,1][40,40]"/>'),
  extra('<node package="com.android.systemui" bounds="[1,1][40,40]"/>'),
 ];
 for(const [i,xml] of samples.entries()) {const s=read(xml);assert.equal(s.kind,'blocked','sample '+i);assert.ok(Object.values(s.controls).every(v=>v===null),'sample '+i);}
 assert.equal(read(feedError,{foreground:'other.app'}).kind,'blocked');
});


const promptText='Prompt: A perfect weekend. Answer: Hiking and coffee.';
const promptNode=(label,box,children='',extra='')=>'<node package="co.hinge.app" class="android.view.View" content-desc="'+label+'" bounds="'+box+'" enabled="true" clickable="false" '+extra+'>'+children+'</node>';
const promptButton=(label,box,extra='')=>'<node package="co.hinge.app" class="android.widget.Button" content-desc="'+label+'" bounds="'+box+'" enabled="true" '+extra+'/>';
function promptScreen(confirm=false) {
 const content=confirm
  ?promptNode('','[53,541][1027,1475]',promptNode('','[95,583][985,1092]',promptNode(promptText,'[95,583][985,1092]'))+promptNode('','[53,1092][1027,1475]',promptNode('Edit comment','[95,1124][985,1302]')+promptButton('Send a Rose','[95,1334][358,1443]','clickable="false"')+promptButton('Send priority like','[390,1334][985,1443]','clickable="false"')))
  :promptNode('','[53,280][1027,873]',promptNode('','[53,280][1027,873]',promptNode(promptText,'[53,280][1027,873]')+promptNode('','[849,695][1027,873]',promptNode('','[849,695][1027,873]',promptButton('Like prompt','[875,721][1001,847]','clickable="true"')))));
 return '<hierarchy>'+promptNode('','[0,0][1080,2400]',promptNode('Discover','[0,2179][216,2337]','','selected="true"')+promptButton('Skip Sample','[53,1963][216,2126]','clickable="true"')+promptNode('','[0,181][1080,2179]',content,'scrollable="true"'))+'</hierarchy>';
}

test('native static prompt card exposes its own fully visible Like without inventing photos',()=>{
 const s=read(promptScreen());assert.equal(s.kind,'profile');assert.equal(s.photos.length,0);assert.equal(s.controls.like,null);assert.ok(s.identity);
 assert.ok(Array.isArray(s.prompts));assert.equal(s.prompts.length,1);assert.equal(s.prompts[0].text,promptText);assert.deepEqual(s.prompts[0].bounds,{x:53,y:280,width:974,height:593});assert.equal(s.prompts[0].like.label,'Like prompt');assert.deepEqual(s.prompts[0].like.bounds,{x:875,y:721,width:126,height:126});assert.ok(s.prompts[0].key);
});

test('prompt Likes require a unique same-card button and fully visible static text',()=>{
 const xml=promptScreen(),button=promptButton('Like prompt','[875,721][1001,847]','clickable="true"');
 const samples=[xml.replaceAll('[53,280][1027,873]','[53,100][1027,873]'),xml.replace('content-desc="Like prompt" bounds="[875,721][1001,847]" enabled="true"','content-desc="Like prompt" bounds="[875,721][1001,847]" enabled="false"'),xml.replace(button,button+button),xml.replace(button,'').replace('</hierarchy>',button+'</hierarchy>'),xml.replace('content-desc="'+promptText+'"','content-desc="'+promptText+'" visible-to-user="false"'),xml.replace('[875,721][1001,847]','[1000,721][1100,847]')];
 for(const candidate of samples){const s=read(candidate);assert.ok(Array.isArray(s.prompts));assert.ok(s.prompts.every(p=>p.like===null));}
});

test('observed prompt confirmation exposes selected full text and requires verified comment contents',()=>{
 const before=read(promptScreen()),unverified=read(promptScreen(true)),s=read(promptScreen(true),{commentText:''});
 assert.equal(s.kind,'like');assert.equal(s.identity,before.identity);assert.deepEqual(s.photos,[]);assert.equal(s.prompts.length,1);assert.equal(s.prompts[0].text,before.prompts[0].text);assert.equal(s.prompts[0].like,null);assert.deepEqual(s.prompts[0].bounds,{x:95,y:583,width:890,height:509});assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(unverified.kind,'like');assert.equal(unverified.controls.sendLike,null);
});

test('prompt confirmation rejects duplicate, detached, clipped or unknown controls',()=>{
 const xml=promptScreen(true),prompt=promptNode(promptText,'[95,583][985,1092]'),send=promptButton('Send priority like','[390,1334][985,1443]','clickable="false"');
 const samples=[xml.replace(prompt,prompt+prompt),xml.replace(prompt,'').replace('</hierarchy>',prompt+'</hierarchy>'),xml.replaceAll('[95,583][985,1092]','[95,150][985,1092]'),xml.replace(send,'').replace('</hierarchy>',send+'</hierarchy>'),xml.replace('Send priority like','Send a Rose'),xml.replace('</hierarchy>',promptButton('Buy gift','[100,1200][200,1300]','clickable="true"')+'</hierarchy>')];
 for(const candidate of samples)assert.equal(read(candidate,{commentText:''}).controls.sendLike,null);
 assert.equal(read(xml,{commentText:'unexpected text'}).controls.sendLike,null);
 assert.ok(read(xml.replace('Send priority like','Send priority like with message'),{commentText:'A verified comment'}).controls.sendLike);
});


function promptWithPreviousVideo() {
 const video=promptNode('','[53,118][1027,488]',promptNode('','[53,181][1027,488]',promptNode("Sample's video",'[53,181][1027,488]')+promptNode('','[849,310][1027,488]',promptNode('','[849,310][1027,488]',promptButton('Like video','[875,336][1001,462]','clickable="true"')))));
 return promptScreen(true).replace(promptNode('','[53,541][1027,1475]','').replace('</node>',''),video+promptNode('','[53,541][1027,1475]','').replace('</node>',''));
}
test('prompt confirmation tolerates only its separate preceding owned video card',()=>{
 const xml=promptWithPreviousVideo(),s=read(xml,{commentText:''});assert.equal(s.kind,'like');assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(s.prompts.length,1);
 assert.deepEqual(read(xml.replace("Sample's video","Sample 's video"),{commentText:''}).controls,s.controls);
 for(const candidate of [xml.replace("Sample's video","Other's video"),xml.replace('Like video','Purchase video'),xml.replace('[53,118][1027,488]','[53,118][1027,1200]'),xml.replace('[875,336][1001,462]','[875,600][1001,726]')])assert.equal(read(candidate,{commentText:''}).controls.sendLike,null);
 const detached=promptScreen(true).replace('</hierarchy>',promptButton('Like video','[875,336][1001,462]','clickable="true"')+'</hierarchy>');assert.equal(read(detached,{commentText:''}).controls.sendLike,null);
});


function promptWithSibling(kind='photo',side='before') {
 const before=side==='before',box=before?'[53,118][1027,275]':'[53,1528][1027,2179]',contentBox=before?'[53,181][1027,275]':box,buttonBox=before?'[875,123][1001,249]':'[875,1969][1001,2095]';
 const text=kind==='prompt'?'Prompt: My ideal Sunday. Answer: A long walk.':"Sample's "+kind;
 const content=kind==='photo'?'<node package="co.hinge.app" class="android.widget.ImageView" content-desc="'+text+'" enabled="true" clickable="false" bounds="'+contentBox+'"/>':promptNode(text,contentBox);
 const sibling=promptNode('',box,promptNode('',contentBox,content)+promptNode('',box,promptButton('Like '+kind,buttonBox,'clickable="true"')));
 const cardStart=promptNode('','[53,541][1027,1475]','').replace('</node>','');
 return promptScreen(true).replace(cardStart,sibling+cardStart);
}
test('prompt confirmation ignores only disjoint sibling cards with their matching native content',()=>{
 for(const kind of ['photo','video','prompt'])for(const side of ['before','after']){
  const xml=promptWithSibling(kind,side),s=read(xml,{commentText:''});assert.equal(s.kind,'like',kind+' '+side);assert.equal(s.controls.sendLike.label,'Send priority like');assert.equal(s.prompts.length,1);assert.equal(s.prompts[0].text,promptText);assert.deepEqual(s.photos,[]);
  assert.equal(read(xml.replace('Like '+kind,'Buy '+kind),{commentText:''}).controls.sendLike,null);
  if(kind!=='prompt')assert.equal(read(xml.replace("Sample's "+kind,"Other's "+kind),{commentText:''}).controls.sendLike,null);
 }
});
test('prompt confirmation rejects mismatched, detached or overlapping sibling controls',()=>{
 const xml=promptWithSibling();
 for(const candidate of [xml.replace('Like photo','Like video'),xml.replace('Like photo','Like prompt'),xml.replace('[875,123][1001,249]','[875,600][1001,726]'),xml.replaceAll('[53,118][1027,275]','[53,118][1027,1200]'),xml.replace('class="android.widget.ImageView"','class="android.view.View"'),xml.replace("Sample's photo",'unrelated'),xml.replace('scrollable="true"','scrollable="false"')])assert.equal(read(candidate,{commentText:''}).controls.sendLike,null);
 const after=promptWithSibling('photo','after');assert.equal(read(after.replaceAll('[53,1528][1027,2179]','[53,1400][1027,2179]'),{commentText:''}).controls.sendLike,null);
});

// The native app can leave just its Discover header and five tabs on screen.
const blankDiscover = feedError.replace(/ <node class="android.widget.ScrollView"[\s\S]*?\n <\/node>/, '');
const badgedDiscover=fs.readFileSync(path.join(__dirname,'fixtures/mobile/hinge-blank-matches-badge.xml'),'utf8');
test('blank Discover loading recognizes Likes You and Matches badges without declaring an empty feed',()=>{
 for(const base of [wrappedLoadingXml,badgedDiscover,blankDiscover])for(const count of ['1 new like','2 new likes','123 new likes']){
  const xml=base.replace('content-desc="Likes You"','content-desc="Likes You, '+count+'"'),s=read(xml);
  assert.notEqual(xml,base);assert.equal(s.kind,'feedLoading');assert.equal(s.identity,null);assert.equal(s.name,'');
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(Object.values(s.controls).every(value=>value===null));
 }
 assert.equal(read(feedError.replace('content-desc="Likes You"','content-desc="Likes You, 1 new like"')).kind,'feedError');
});
test('loading Likes You badges retain native ownership and inert leaf requirements',()=>{
 const xml=wrappedLoadingXml.replace('content-desc="Likes You"','content-desc="Likes You, 1 new like"');
 const badge=xml.match(/<node[^>]*content-desc="Likes You, 1 new like"[^>]*\/>/)[0];
 const mutate=(from,to)=>xml.replace(badge,badge.replace(from,to));
 for(const sample of [
  xml.replace(badge,badge+badge),xml.replace('1 new like','0 new likes'),xml.replace('1 new like','1 new likes'),
  xml.replace('1 new like','2 new like'),xml.replace('1 new like','1 new like. Continue'),
  xml.replace('Likes You, 1 new like','swap').replace('Standouts','Likes You, 1 new like').replace('swap','Standouts'),
  mutate('clickable="false"','clickable="true"'),mutate('focusable="false"','focusable="true"'),
  mutate('long-clickable="false"','long-clickable="true"'),mutate('enabled="true"','enabled="false"'),
  mutate('text=""','text="Likes You, 1 new like"'),mutate('class="android.view.View"','class="android.widget.TextView"'),
  mutate('bounds="[288,1112][432,1232]"','bounds="[300,1112][420,1232]"'),
  mutate('/>','><node class="android.view.View" bounds="[288,1112][432,1232]"/></node>'),
  xml.replace('class="rol"','class="unknown.wrapper"'),xml.replace('selected="true"','selected="false"'),
 ]){
  assert.notEqual(sample,xml);const s=read(sample);assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(value=>value===null));
 }
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});
test('starting on a badged loading feed preserves an old pending Like at fresh zero',async()=>{
 const Controller=require('../desktop/mobile-controller.cjs');
 const xml=wrappedLoadingXml.replace('content-desc="Likes You"','content-desc="Likes You, 1 new like"');
 const guard={kind:'like',identity:'previous-card',name:'Previous',runId:'previous-run',sessionEndsAt:null};
 let saved;
 const controller=new Controller({platform:'hinge',wait:()=>new Promise(()=>{}),isManagedPhone:binding=>binding?.avd==='fixture-phone',
  service:{request:async action=>{if(action==='load')return{sidebarConsentGiven:true,mobileConfig:{hinge:{mode:'like',swipe:{maxSwipes:1000,sessionMinutes:null,likeRatio:1,allowBackground:true}}}};assert.equal(action,'record');return{}}},
  checkpointStore:{read:()=>null,write:value=>{saved=structuredClone(value)}},
  android:{serial:'synthetic',inputEpoch:0,deviceIdentity:async()=>({serial:'synthetic',avd:'fixture-phone'}),
   hierarchy:async()=>({xml,foreground:'co.hinge.app'}),tapControl:async()=>assert.fail('No Like or navigation tap'),
   refreshFeed:async()=>assert.fail('The loading observation does not permit this refresh')}});
 await controller.request('status');controller.lastAction=guard;controller.persist();
 try{
  const started=await controller.request('start');
  assert.equal(started.session.status,'running');assert.equal(started.session.count,0);assert.equal(started.session.limit,1000);assert.equal(started.session.endsAt,null);
  assert.ok(started.session.runId);assert.notEqual(started.session.runId,guard.runId);assert.equal(controller.lastAction,guard);
  const waiting=await controller.sessionStep(controller.session.config,()=>true,()=>assert.fail('No new profile count'),async()=>false,controller.token());
  assert.equal(waiting.phase,'waiting for Discover');assert.equal(controller.lastAction,guard);assert.deepEqual(saved.pendingAction,guard);assert.equal(saved.session.count,0);
 }finally{controller.session.pause()}
});
test('blank Discover with a message count in the ordinary fourth native tab remains read-only',()=>{
 assert.equal(read(badgedDiscover.replace('Matches, 1 new message','Matches')).kind,'feedLoading');
 for(const count of ['1 new message','2 new messages','123 new messages']){
  for(const xml of [badgedDiscover.replace('1 new message',count),blankDiscover.replace('content-desc="Matches"','content-desc="Matches, '+count+'"')]){
   const s=read(xml);
   assert.equal(s.kind,'feedLoading');assert.equal(s.identity,null);assert.equal(s.name,'');
   assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(Object.values(s.controls).every(v=>v===null));
  }
 }
 assert.notEqual(read(badgedDiscover).screenKey,read(badgedDiscover.replace('1 new message','2 new messages')).screenKey);
 assert.equal(read(feedError.replace('content-desc="Matches"','content-desc="Matches, 1 new message"')).kind,'feedError');
});
test('badged blank Discover requires the original tab owner, passive label, ordinary navigation and unobstructed screen',()=>{
 const badge=badgedDiscover.split('\n').find(line=>line.includes('content-desc="Matches, 1 new message"'));
 const mutate=(before,after)=>badgedDiscover.replace(badge,badge.replace(before,after));
 const overlay=extra=>badgedDiscover.replace('</hierarchy>',extra+'</hierarchy>');
 for(const sample of [
  badgedDiscover.replace('1 new message','1 new messages'),badgedDiscover.replace('1 new message','0 new messages'),
  badgedDiscover.replace('1 new message','1 new message. Verify account'),
  badgedDiscover.replace('content-desc="Matches, 1 new message"','content-desc="other"').replace('content-desc="Standouts"','content-desc="Matches, 1 new message"'),
  badgedDiscover.replace(badge,badge+'\n'+badge),mutate('clickable="false"','clickable="true"'),
  mutate('clickable="false"','clickable="false" focusable="true"'),mutate('clickable="false"','clickable="false" long-clickable="true"'),
  mutate('class="android.view.View"','class="android.widget.TextView"'),mutate('[432,1112][576,1232]','[476,1112][532,1232]'),
  mutate('content-desc="Matches, 1 new message"','text="Matches, 1 new message"'),
  mutate('/>','><node class="android.view.View" bounds="[432,1112][576,1232]"/></node>'),
  badgedDiscover.replace('selected="true"','selected="false"'),badgedDiscover.replace('text="Discover"','text="Matches"'),
  overlay('<node class="android.widget.Button" bounds="[65,100][200,145]"/>'),
  overlay('<node class="android.view.View" clickable="true" bounds="[100,300][300,400]"/>'),
  overlay('<node class="android.widget.EditText"/>'),overlay('<node class="android.webkit.WebView"/>')
 ]){
  const s=read(sample);assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(v=>v===null));
 }
 assert.equal(read(badgedDiscover,{foreground:'other.app'}).kind,'blocked');
});
test('blank Discover shell has no profile identity, queue-exhaustion signal, or actionable controls', () => {
 const result = read(blankDiscover);
 assert.equal(result.kind, 'feedLoading');
 assert.equal(result.identity, null);
 assert.ok(Object.values(result.controls).every(value => value === null));
 assert.deepEqual(result.photos, []);
});
test('blank Discover shell rejects overlays, extra content, and ambiguous native navigation', () => {
 const add = node => blankDiscover.replace('</hierarchy>', node + '</hierarchy>');
 for (const xml of [
  add('<node class="android.widget.TextView" text="Verify your account"/>'),
  add('<node class="android.webkit.WebView"/>'), add('<node class="android.widget.ImageView"/>'),
  add('<node class="android.widget.Button"/>'), add('<node class="android.widget.EditText"/>'),
  add('<node class="android.view.View" scrollable="true"/>'), add('<node class="android.view.View" clickable="true"/>'),
  blankDiscover.replace('selected="true"','selected="false"'),
  blankDiscover.replace('content-desc="Profile Hub"','content-desc="Discover"'),
  blankDiscover.replace('text="Discover"','text="Matches"'),
  blankDiscover.replace('clickable="true" bounds="[216,2179][432,2337]"','clickable="true" bounds="[100,2179][432,2337]"'),
 ]) assert.equal(read(xml).kind, 'blocked');
 assert.equal(read(blankDiscover,{foreground:'com.android.systemui'}).kind,'blocked');
});

test('ordinary Discover alternate review owns an inert scroll lane in the visible photo', () => {
 const owner = '<node class="android.view.View" scrollable="true" clickable="false" bounds="[0,137][720,1112]">';
 const photo = '<node class="android.widget.ImageView" content-desc="Sample&apos;s photo" clickable="false" bounds="[40,347][680,987]"/>';
 const chrome = '<node class="android.view.View" content-desc="Discover" selected="true" bounds="[0,1112][144,1228]"/><node class="android.widget.Button" content-desc="Skip Sample" clickable="true" bounds="[40,972][160,1092]"/>';
 const feed = (content, extra='') => '<hierarchy><node package="co.hinge.app" class="android.widget.FrameLayout" bounds="[0,0][720,1280]">'+content+chrome+extra+'</node></hierarchy>';
 const readCard = (content, extra) => read(feed(content,extra),{photoIdentity:'0123456789abcdef'});
 const mediaBounds = '[40,347][680,987]';
 for (const [reported, expected] of [
  [mediaBounds, {x:40,y:347,width:640,height:640}],
  ['[40,137][680,715]', {x:40,y:137,width:640,height:578}],
  ['[40,75][680,715]', {x:40,y:137,width:640,height:578}],
 ]) {
  const current = readCard(owner+photo.replace(mediaBounds,reported)+'</node>');
  assert.equal(current.kind, 'profile');
  assert.deepEqual(current.reviewScrollSurface,expected);
  assert.equal(Object.hasOwn(current,'scrollSurface'),false,'ordinary desktop reviews keep their original behavior');
 }
 const ordinary = owner+photo+'</node>';
 for (const [content,extra] of [
  [ordinary, '<node class="android.view.View" clickable="true" bounds="[330,400][410,430]"/>'],
  [ordinary, '<node class="android.widget.Button" clickable="false" bounds="[340,400][410,430]"/>'],
  [ordinary, '<node class="android.view.View" long-clickable="true" bounds="[352,400][354,430]"/>'],
  [ordinary, '<node class="android.view.View" clickable="true" bounds="invalid"/>'],
  [ordinary+owner+'</node>'],
  [owner+'</node>'+photo],
  [owner+'<node class="android.view.View" scrollable="true" clickable="false" bounds="[40,350][680,987]">'+photo+'</node></node>'],
  [owner.replace('clickable="false"','clickable="true"')+photo+'</node>'],
  [owner.replace('[0,137][720,1112]','[0,137][700,1112]')+photo+'</node>'],
  [owner+photo.replace(mediaBounds,'[40,45][680,149]')+'</node>'],
  [owner+photo.replace(mediaBounds,'[0,347][810,987]')+'</node>'],
 ]) {
  assert.equal(readCard(content,extra).reviewScrollSurface,null);
 }
 assert.equal(Object.hasOwn(read(like),'reviewScrollSurface'),false);
 assert.equal(Object.hasOwn(read(feed(ordinary),{foreground:'other.app'}),'reviewScrollSurface'),false);
 const clippedNav = feed(ordinary).replace('[0,1112][144,1228]','[0,1112][144,1350]');
 assert.equal(read(clippedNav).reviewScrollSurface,null);
 const detached = feed('').replace('</hierarchy>','<node class="android.view.View" bounds="[0,0][720,1280]">'+ordinary+'</node></hierarchy>');
 assert.equal(read(detached).reviewScrollSurface,null);
 const prompt = photo.replace('android.widget.ImageView','android.view.View').replace('Sample&apos;s photo','Prompt: On weekends. Answer: Hiking.');
 assert.deepEqual(readCard(owner+prompt+'</node>').reviewScrollSurface,{x:40,y:347,width:640,height:640});
});

test('alternate Discover can cross only the clear heading and padding of an owned native choices card', () => {
 const xmlNode=(cls,rect,attr='',children='')=>'<node class="android.'+cls+'" bounds="'+rect+'" '+attr+'>'+children+'</node>';
 const view=(rect,children='',attr='')=>xmlNode('view.View',rect,'clickable="false" '+attr,children);
 const text=(rect,value)=>xmlNode('widget.TextView',rect,'clickable="false" text="'+value+'"');
 const button=(rect,attr)=>xmlNode('widget.Button',rect,attr);
 const panel='[40,650][680,1112]';
 const opt=(rect,buttonRect,childRect)=>xmlNode('view.View',rect,'clickable="true"',text(childRect,'Option')+button(buttonRect,'clickable="false"'));
 const group=opt('[89,862][295,958]','[88,862][296,958]','[124,878][260,940]')+
  opt('[317,862][523,958]','[316,862][524,958]','[352,878][488,940]')+
  opt('[89,978][370,1074]','[88,978][371,1074]','[164,994][335,1056]');
 const like=view('[544,1078][680,1112]',view('[544,1078][680,1112]',button('[564,1098][660,1112]','clickable="true" content-desc="Like"')));
 const elements=view(panel)+text('[88,790][403,830]','Choose one')+group+like;
 const frame=(children)=>view(panel,view(panel,children));
 const feed=(children,extra='')=>'<hierarchy>'+xmlNode('widget.FrameLayout','[0,0][720,1280]','package="co.hinge.app"',
  view('[0,137][720,1112]',children,'scrollable="true"')+
  xmlNode('view.View','[0,1112][144,1228]','content-desc="Discover" selected="true"')+
  button('[40,972][160,1092]','clickable="true" content-desc="Skip Sample"')+extra)+'</hierarchy>';
 const s=read(feed(frame(elements)));
 assert.equal(s.kind,'profile');
 assert.equal(s.reviewNewChoiceLane,false);
 assert.equal(s.identity,null);
 assert.equal(s.controls.like,null);
 assert.equal(s.prompts.length,0);
 assert.equal(s.photos.length,0);
 assert.equal(Object.hasOwn(s,'scrollSurface'),false);
 const lane=s.reviewScrollSurface;
 assert.ok(lane);
 const center=lane.x+lane.width/2;
 assert.ok(lane.height>=120 && lane.width>=96 && center>=88 && center<=403);
 assert.ok(lane.y>=650+10 && lane.y+lane.height<=862-10,'all device motion stays above the choice hit boxes');
 const display='[0,0][720,1280]';
 const ordered=(backOrder,frontOrder='3',backAttr='',content=frame(elements))=>{
  const behind=xmlNode('view.ViewGroup',display,'clickable="false" '+backOrder,view(display,'',backAttr));
  const foreground=feed(content).slice('<hierarchy>'.length,-'</hierarchy>'.length)
   .replace('class="android.widget.FrameLayout"', 'class="android.widget.FrameLayout" drawing-order="'+frontOrder+'"');
  return '<hierarchy>'+xmlNode('view.ViewGroup',display,'package="co.hinge.app"',foreground+behind)+'</hierarchy>';
 };
 assert.deepEqual(read(ordered('drawing-order="2"')).reviewScrollSurface,lane);
 for(const xml of [
  ordered('drawing-order="4"'),ordered('drawing-order="3"'),ordered(''),
  ordered('drawing-order="2"','3','long-clickable="true"'),
  feed(frame(elements),button('[201,650][287,862]','clickable="true" content-desc="Like"')),
  feed(frame(elements),button('invalid','clickable="false"')),
  feed(frame(elements),xmlNode('view.View','[195,650][298,862]','long-clickable="true"')),
  feed(frame(elements),xmlNode('view.View','[195,650][298,862]','clickable="false" content-desc="Unknown overlay"')),
  feed(frame(elements),xmlNode('app.Dialog','[195,650][298,862]','')),
  feed(frame(elements.replace('text="Choose one"','text=""'))),
  feed(frame(elements.replace('text="Choose one"','text="Choose one" scrollable="true"'))),
  feed(frame(elements.replace('content-desc="Like"','content-desc="Like video"'))),
  feed(frame(elements.replace(group,''))),
  feed(frame(elements+button('[125,660][375,855]','clickable="true" content-desc="More"'))),
  feed(frame(elements).replace('clickable="false"','clickable="true"')),
  feed(frame(elements)+frame(elements)),
  feed('',frame(elements)),
  feed(frame(elements).replaceAll(panel,'[40,760][680,1112]')),
 ]) assert.ok(read(xml).reviewScrollSurface==null,'unexpected or obstructed panel cannot supply a lane');

 // Once the card scrolls behind the native header, Compose clips the body
 // while its outer wrapper and inert backdrop keep their original top edge.
 const outer='[40,108][680,672]', clipped='[40,137][680,672]';
 const observedHeading=text('[88,248][403,288]','Choose one').replace('clickable="false"','drawing-order="1" clickable="false"');
 const observedChoices=opt('[89,320][295,416]','[88,320][296,416]','[124,336][260,398]')+
  opt('[317,320][523,416]','[316,320][524,416]','[352,336][488,398]')+
  opt('[89,436][370,532]','[88,436][371,532]','[164,452][335,514]');
 const observedLike=view('[544,536][680,672]',view('[544,536][680,672]',
  button('[564,556][660,652]','clickable="true" content-desc="Like"')));
 const inside=(backdrop=outer)=>view(backdrop,'','drawing-order="0"')+observedHeading+observedChoices+observedLike;
 const card=(body=clipped,backdrop=outer)=>view(outer,view(body,inside(backdrop)));
 const canonical=read(feed(card()));
 assert.deepEqual(canonical.reviewScrollSurface,{x:197,y:149,width:96,height:159});
 assert.equal(canonical.reviewNewChoiceLane,true);
 assert.equal(canonical.controls.like,null);assert.equal(canonical.identity,null);
 for(const xml of [
  feed(card('[41,137][680,672]')), feed(card('[40,137][679,672]')),
  feed(card('[40,138][680,672]')), feed(card('[40,136][680,672]')), feed(card('[40,137][680,671]')),
  feed(card(clipped,'[40,107][680,672]')), feed(card(clipped,'[40,108][680,671]')),
  feed(view(outer)+view(clipped,inside())), feed(view(outer,view(clipped,inside())+view(clipped))),
  feed(card(),button('[240,160][250,270]','clickable="true" content-desc="Like"')),
 ]) assert.ok(read(xml).reviewScrollSurface==null,'a different offset, edge, owner or overlay cannot authorize the clipped lane');

 // A wheel event has no touch path. Its entire hit margin must land on a
 // static native text leaf inside the verified scroller; two landmarks prove movement.
 const adjacent=key=>view('[40,712][680,891]',view('[40,712][680,891]',
  view('[80,752][408,851]',text('[80,752][408,851]',key))+
  opt('[440,745][640,841]','[440,752][640,834]','[507,776][573,810]')));
 const pair=card()+adjacent('A second static landmark');
 const both=read(feed(pair));
 assert.deepEqual(both.reviewWheelPoint,{x:245,y:268});
 const inForeground=ordered('drawing-order="2"','3','',pair);
 assert.deepEqual(read(inForeground).reviewWheelPoint,both.reviewWheelPoint);
 const marker=both.reviewScrollFrame;
 assert.match(marker.ownerKey,/^[a-f0-9]{64}$/);assert.match(marker.chromeKey,/^[a-f0-9]{64}$/);
 assert.deepEqual(marker.landmarks.map(({x,y,width,height})=>[x,y,width,height]),[[88,248,315,40],[80,752,328,99]]);
 assert.equal(new Set(marker.landmarks.map(n=>n.key)).size,2);
 assert.doesNotMatch(JSON.stringify(marker),/Choose one|second static|Sample/);
 const shifted=pair.replaceAll('[88,248][403,288]','[88,216][403,256]').replaceAll('[80,752][408,851]','[80,720][408,819]');
 const moved=read(feed(shifted));
 assert.equal(marker.chromeKey,moved.reviewScrollFrame.chromeKey);
 assert.equal(marker.ownerKey,moved.reviewScrollFrame.ownerKey);
 assert.deepEqual(moved.reviewScrollFrame.landmarks.map(n=>[n.key,n.y]),marker.landmarks.map(n=>[n.key,n.y-32]));
 for(const [expected,scenes] of [
  [null,[feed(card()+adjacent('Choose one')),
  ordered('drawing-order="4"','3','',pair), ordered('drawing-order="3"','3','',pair),
  ordered('','3','',pair), ordered('drawing-order="2"','3','focusable="true"',pair),
  inForeground.replace('bounds="[0,0][720,1280]" clickable="false" ></node>','bounds="invalid" clickable="false" ></node>'),
  feed(pair,xmlNode('view.View','[0,0][720,1280]','scrollable="true"')),
  feed(pair,button('invalid','clickable="false"')), feed(pair+view('[0,137][720,1112]','','scrollable="true"'))]],
  [{x:244,y:801},[
  feed(pair.replace('drawing-order="0"','drawing-order="2"')), feed(pair.replace('drawing-order="1"','')),
  feed(pair.replace('clickable="false" text="Choose one"','clickable="false" focusable="true" text="Choose one"')),
  feed(pair,button('[249,276][280,290]','clickable="true" content-desc="Like"')),
  feed(pair,xmlNode('view.View','[235,258][255,278]','clickable="false" content-desc="Unowned overlay"'))]],
  [{x:245,y:268},[feed(card()),
  feed(pair.replace('class="android.view.View" bounds="[80,752][408,851]"','class="android.widget.NumberPicker" bounds="[80,752][408,851]"')),
  feed(pair.replace('class="android.view.View" bounds="[80,752][408,851]"','class="android.view.View" scrollable="true" bounds="[80,752][408,851]"')),
  feed(pair.replace('class="android.view.View" bounds="[80,752][408,851]"','class="android.view.View" selected="true" bounds="[80,752][408,851]"'))]]
 ]) for(const xml of scenes){
  const rejected=read(xml);
  assert.deepEqual(rejected.reviewWheelPoint??null,expected);
  assert.ok(rejected.reviewScrollFrame==null);
 }

 // The wheel start recorded only the two heading positions. Intermediate poll
 // rows here are a synthetic reconstruction; the landing rectangles were measured.
 const scene=(landed,options={})=>{
  const dy=landed?0:128, outer=landed?'[40,89][680,454]':'[40,18][680,582]', body=landed?'[40,137][680,454]':'[40,137][680,582]';
  const rect=(x,y,r,b)=>'['+x+','+(y+dy)+']['+r+','+(b+dy)+']';
  const option=(x,y,r,b,labelBox,value)=>opt(rect(x,y,r,b),rect(x,y,r,b),labelBox).replace('text="Option"','text="'+value+'"');
  const rows=option(89,102,295,198,landed?'[124,137][260,180]':rect(124,118,260,180),'First option')+
   option(317,102,523,198,landed?'[352,137][488,180]':rect(352,118,488,180),'Second option')+
   option(89,218,370,314,rect(124,234,335,296),options.third || 'Third option');
  const stack=view(outer,view(body,view(outer,'','drawing-order="0"')+
   (landed?'':text('[88,158][403,198]','Poll heading').replace('clickable="false"','clickable="false" drawing-order="1"'))+
   rows+view(rect(544,318,680,454),view(rect(544,318,680,454),button(rect(564,338,660,434),'clickable="true" content-desc="Like"')))));
  const pane=rect(40,494,680,673), left=rect(80,534,408,633);
  const panel=view(pane,view(pane,view(pane,view(left,text(left,'Passive neighbor'))+
   option(440,527,640,623,rect(507,558,573,592),options.side || 'Neighbor choice'))));
  return feed(stack+panel,options.cover?button('[232,571][257,596]','clickable="true" content-desc="Like"'):'');
 };
 const first=read(scene(false)), landed=read(scene(true));
 assert.deepEqual(first.reviewWheelPoint,{x:245,y:178});
 assert.deepEqual(landed.reviewWheelPoint,{x:244,y:583});
 const landing=landed.reviewScrollFrame.landmarks;
 assert.deepEqual(landing.map(({x,y,width,height})=>[x,y,width,height]),[[124,234,211,62],[80,534,328,99],[507,558,66,34]]);
 for(const mark of landing){
  const previous=first.reviewScrollFrame.landmarks.find(other=>other.key===mark.key);
  assert.ok(previous);assert.deepEqual({...previous,y:previous.y-128},mark);
 }
 assert.deepEqual(landed.prompts,[]);assert.equal(landed.controls.like,null);assert.equal(landed.identity,null);
 const covered=read(scene(true,{cover:true}));
 assert.equal(covered.reviewWheelPoint,null,'geometry from a choice can never provide input');
 assert.deepEqual(covered.reviewScrollFrame.landmarks.map(m=>[m.x,m.y]),[[124,234],[507,558]]);
 for(const opts of [{cover:true,third:'Neighbor choice'},{cover:true,side:'Elapsed time: 5 seconds'}]){
  const sparse=read(scene(true,opts));assert.equal(sparse.reviewWheelPoint,null);assert.equal(sparse.reviewScrollFrame,null);
 }
 const unsafeOption=read(scene(true,{cover:true}).replace('class="android.view.View" bounds="[89,218][370,314]"','class="android.view.View" scrollable="true" bounds="[89,218][370,314]"'));
 assert.equal(unsafeOption.reviewWheelPoint,null);assert.equal(unsafeOption.reviewScrollFrame,null);
 const edge=read(feed(card()+view('[80,950][408,1112]',text('[80,1050][408,1112]','Clipped at the viewport'))));
 assert.deepEqual(edge.reviewWheelPoint,{x:245,y:268});
 assert.equal(edge.reviewScrollFrame,null,'a viewport-clipped label may resize during motion');
});

function recoveryScene({moved=false,other='',backOrder=2,backAttr='',photoBlock='',ownerAttr='',otherOwner=false,
 name='Sample',skipBox='[40,948][164,1072]',tab='Discover',clipped=false,ownerId='discover-list',includeLike=true,header=355}={}){
 const rect='[0,0][720,1280]',photoBounds=clipped?'[40,355][680,910]':'[40,355][680,995]';
 const node=(cls,box,props,body='')=>'<node class="android.'+cls+'" bounds="'+box+'" '+props+'>'+body+'</node>';
 const view=(box,props,body)=>node('view.View',box,'clickable="false" '+props,body);
 const chrome=view('[0,1112][144,1232]','selected="true" focusable="true"',view('[0,1112][144,1232]','content-desc="'+tab+'"',''))+
  node('widget.Button',skipBox,'clickable="true" content-desc="Skip '+name+'"');
 const photo=()=>node('widget.ImageView',photoBounds,'clickable="false" content-desc="'+name+'&apos;s photo"');
 const like=node('widget.Button','[551,868][650,965]','clickable="true" content-desc="Like photo"');
 const card=view(photoBounds,'',view(photoBounds,'',view(photoBounds,'',photo())+photoBlock+(includeLike?like:'')));
 const prompt=view('[40,360][680,800]','',view('[40,360][680,800]','content-desc="Prompt: Weekend activity. Answer: Reading."','')+
  node('widget.Button','[551,665][650,765]','clickable="true" content-desc="Like prompt"'));
 const owner=view('[0,'+header+'][720,1112]','scrollable="true" resource-id="'+ownerId+'" '+ownerAttr,moved?prompt:card);
 const front=node('widget.FrameLayout',rect,'clickable="false" drawing-order="3"',view(rect,'',owner+chrome+other+(otherOwner?owner:'')));
 const back=node('view.ViewGroup',rect,'clickable="false" '+(backOrder===null?'':'drawing-order="'+backOrder+'"'),
  view(rect,backAttr,''));
 return '<hierarchy>'+node('view.ViewGroup',rect,'clickable="false" package="co.hinge.app"',front+back)+'</hierarchy>';
}

test('original square photo exposes a bounded passive recovery drag and continuous Discover chrome',()=>{
 const readScene=opts=>read(recoveryScene(opts),{photoIdentity:'0123456789abcdef'});
 const source=readScene({});assert.equal(source.kind,'profile');assert.match(source.recoveryChromeKey,/^[a-f0-9]{64}$/);
 const imageWithoutFingerprint=read(recoveryScene());assert.equal(imageWithoutFingerprint.recoveryDrag,undefined);
 assert.equal(source.recoveryDrag?.chromeKey,source.recoveryChromeKey);
 const lane=source.recoveryDrag.surface,photo=source.photos[0].bounds;
 assert.ok(lane.width>=96&&lane.height>=120);
 assert.ok(lane.x>=photo.x&&lane.y>=photo.y&&lane.x+lane.width<=photo.x+photo.width&&lane.y+lane.height<=photo.y+photo.height);
 const moved=readScene({moved:true,header:137});
 assert.equal(moved.kind,'profile');assert.equal(moved.prompts[0]?.like?.label,'Like prompt');
 assert.equal(moved.recoveryDrag,undefined);assert.equal(moved.recoveryChromeKey,source.recoveryChromeKey);
 for(const opts of [{name:'Other'},{skipBox:'[42,948][166,1072]'},{ownerId:'different-list'}])
  assert.notEqual(readScene(opts).recoveryChromeKey,source.recoveryChromeKey);
 for(const opts of [{otherOwner:true},{tab:'Standouts'},{ownerAttr:'focusable="true"'}])assert.equal(readScene(opts).recoveryChromeKey,undefined);
});

test('recovery does not cross unknown z-order, covered or incomplete media, or actionable layers',()=>{
 const readScene=opts=>read(recoveryScene(opts),{photoIdentity:'0123456789abcdef'});
 const overlay=(attrs,rect='[349,652][380,700]')=>'<node class="android.view.View" bounds="'+rect+'" '+attrs+'/>';
 for(const opts of [
  {backOrder:3},{backOrder:4},{backOrder:null},{backAttr:'focusable="true"'},{backAttr:'content-desc="Passive unknown overlay"'},
  {other:overlay('clickable="false"')},{other:overlay('clickable="true"')},{other:overlay('clickable="false" scrollable="true"')},
  {other:overlay('clickable="false"','invalid')},{photoBlock:overlay('clickable="false"')},
  {clipped:true},{includeLike:false}
 ])assert.equal(readScene(opts).recoveryDrag,undefined,JSON.stringify(opts));
});

test('a recovery drag stays inside the useful clear interval around the photo center',()=>{
 const overlay='<node class="android.view.View" clickable="false" bounds="[210,882][511,995]"/>';
 const source=read(recoveryScene({other:overlay}),{photoIdentity:'0123456789abcdef'});
 const surface=source.recoveryDrag?.surface;assert.ok(surface);
 assert.ok(surface.y+surface.height<=882-12,'input and its contact margin end before the passive overlay');
 assert.ok(Math.min(1280*.65*.36,surface.height*.72)>=224,'the bounded gesture still moves through substantial photo content');
 const short=overlay.replace('[210,882][511,995]','[210,720][511,995]')+
  '<node class="android.view.View" clickable="true" bounds="[215,355][498,615]"/>';
 assert.equal(read(recoveryScene({other:short}),{photoIdentity:'0123456789abcdef'}).recoveryDrag,undefined);
});

test('partial native fragments expose only verified wheel geometry and never turn options or promotions into Like targets',()=>{
 const node=(cls,b,attrs='',kids='')=>`<node class="android.${cls}" bounds="${b}" ${attrs}>${kids}</node>`;
 const view=(b,kids='',attrs='')=>node('view.View',b,(attrs.includes('clickable=')?'':'clickable="false" ')+attrs,kids);
 const text=(b,value)=>node('widget.TextView',b,`clickable="false" text="${value}"`);
 const button=(b,attrs='')=>node('widget.Button',b,attrs);
 const row=(b,label)=>{const top=Number(/^\[\d+,(\d+)\]/.exec(b)[1]);return view(b,view(b,'',`content-desc="Option: ${label}"`)+
  view(`[120,${top+49}][496,${top+83}]`)+view(`[544,${top+38}][600,${top+94}]`)+button(b,'clickable="false"'),'clickable="true"')};
 // Anonymous content; wrappers, roles and rectangles match the observed native layout.
 const panel='[40,618][680,1112]',heading=view('[88,758][323,798]','','content-desc="Prompt: A partially visible question" drawing-order="1"');
 const fragments=view(panel,view(panel,view(panel,'','drawing-order="0"')+heading+view('[88,846][632,1112]',
  row('[88,846][632,978]','Books')+row('[88,1002][632,1112]','Music'))));
 const banner='[40,399][680,578]',left='[80,439][408,538]',right='[440,432][640,528]';
 const adjacent=view(banner,view(banner,view(banner,view(left,text(left,'A passive product explanation'))+
  view(right,text('[507,463][573,497]','Try it')+button('[440,439][640,521]','clickable="false"'),'clickable="true"'))));
 const feed=(content=fragments,extra='')=>'<hierarchy>'+node('widget.FrameLayout','[0,0][720,1280]','package="co.hinge.app" clickable="false"',
  view('[0,137][720,1112]',adjacent+content,'scrollable="true"')+view('[0,1112][144,1232]','','content-desc="Discover" selected="true"')+
  button('[40,948][164,1072]','clickable="true" content-desc="Skip Sample"')+extra)+'</hierarchy>';
 const good=read(feed());assert.equal(good.kind,'profile');
 assert.ok(good.reviewWheelPoint);assert.ok(good.reviewScrollFrame);assert.match(good.recoveryChromeKey,/^[a-f0-9]{64}$/);
 assert.equal(good.identity,null);assert.deepEqual(good.photos,[]);assert.deepEqual(good.prompts,[]);
 assert.equal(good.controls.like,null);assert.equal(good.controls.skip,null);assert.equal(good.reviewScrollSurface,null);
 for(const xml of [feed(fragments.replace('Prompt: A partially visible question','Prompt: Another partial question')),
  feed(fragments.replaceAll('Option: ','Fragment: '))]){
  const fragment=read(xml);assert.equal(fragment.kind,'profile');assert.ok(fragment.reviewWheelPoint);assert.ok(fragment.reviewScrollFrame);
  assert.equal(fragment.identity,null);assert.deepEqual(fragment.photos,[]);assert.deepEqual(fragment.prompts,[]);assert.equal(fragment.controls.like,null);
 }
 for(const xml of [feed(fragments,view('[230,470][260,510]','','content-desc="Unknown overlay"')),
  feed(fragments,node('app.Dialog','[0,0][720,1280]')),feed().replace('content-desc="Discover" selected="true"','content-desc="Standouts" selected="true"'),
  feed().replace('scrollable="true"','scrollable="false"'),feed().replace('content-desc="Skip Sample"','content-desc="Unknown button"'),
  feed().replace('A passive product explanation','Try it')]){
  const blocked=read(xml);assert.ok(!blocked.reviewWheelPoint||!blocked.reviewScrollFrame);
 }
 assert.equal(read(feed(),{foreground:'other.app'}).kind,'blocked');
});

test('native option poll exposes only a passive gutter wheel route and private motion landmarks',()=>{
 const {nativeOptionPoll}=require('./fixtures/hinge-native-option-poll.cjs'),s=read(nativeOptionPoll());
 assert.equal(s.kind,'profile');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(Object.values(s.controls).every(value=>value===null));assert.equal(s.reviewScrollSurface,null);
 assert.deepEqual(s.reviewWheelPoint,{x:64,y:553});
 assert.match(s.reviewScrollFrame.ownerKey,/^[a-f0-9]{64}$/);assert.match(s.reviewScrollFrame.chromeKey,/^[a-f0-9]{64}$/);
 assert.deepEqual(s.reviewScrollFrame.landmarks.map(({x,y,width,height})=>[x,y,width,height]),
  [[88,472,544,162],[88,658,544,162],[88,844,544,162]]);
 assert.equal(new Set(s.reviewScrollFrame.landmarks.map(mark=>mark.key)).size,3);
 assert.doesNotMatch(JSON.stringify(s.reviewScrollFrame),/Example|Option|weekend/);
});
test('native poll wheel navigation survives a clipped heading and yields to the next static photo',()=>{
 const {nativeOptionPoll}=require('./fixtures/hinge-native-option-poll.cjs');
 let previous=read(nativeOptionPoll({offset:-128}));
 for(const offset of [0,128,256,384,512]){
  const s=read(nativeOptionPoll({offset}));
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);assert.equal(s.reviewScrollSurface,null);
  assert.ok(s.reviewWheelPoint);assert.ok(s.reviewScrollFrame);
  assert.ok(s.reviewWheelPoint.x+12<88,'wheel margin stays outside every answer row');
  assert.ok(s.reviewWheelPoint.y+12<948,'wheel margin avoids the fixed Skip button');
  const frame=s.reviewScrollFrame,before=previous.reviewScrollFrame;
  assert.equal(frame.ownerKey,before.ownerKey);assert.equal(frame.chromeKey,before.chromeKey);
  const common=frame.landmarks.filter(mark=>before.landmarks.some(old=>old.key===mark.key&&old.width===mark.width&&old.height===mark.height));
  assert.ok(common.length>=2,'two unchanged independent answer labels verify each move');
  for(const mark of common)assert.equal(before.landmarks.find(old=>old.key===mark.key).y-mark.y,128);
  assert.ok(Object.values(s.controls).every(value=>value===null));previous=s;
 }
 const photo=read(nativeOptionPoll({offset:640,nextPhoto:true}),{photoIdentity:'0123456789abcdef'});
 assert.equal(photo.kind,'profile');assert.ok(photo.identity);
 assert.deepEqual(photo.reviewScrollSurface,{x:40,y:454,width:640,height:640});
});
test('native poll gutter navigation rejects changed option ownership, interactive decorations and overlays',()=>{
 const {nativeOptionPoll}=require('./fixtures/hinge-native-option-poll.cjs'),xml=nativeOptionPoll();
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 const overlay='<node package="co.hinge.app" class="android.view.View" enabled="true" clickable="false" bounds="[52,400][76,1006]" content-desc="Unowned overlay"/>';
 const variants=[
  mutate('native-poll-heading','class="android.view.View"','class="android.widget.TextView"'),
  xml.replace('Prompt: Pick an example weekend','Unrelated heading'),
  mutate('native-poll-options','clickable="false"','clickable="true"'),
  mutate('native-option-row-0','clickable="true"','clickable="false"'),
  mutate('native-option-row-1','scrollable="false"','scrollable="true"'),
  mutate('native-option-row-2','checked="false"','checked="true"'),
  mutate('native-option-0','class="android.view.View"','class="android.widget.TextView"'),
  mutate('native-option-button-0','clickable="false"','clickable="true"'),
  mutate('native-option-glyph-1','long-clickable="false"','long-clickable="true"'),
  mutate('native-option-text-0','text=""','text="Unrecognized decoration"'),
  xml.replace('[544,525][600,581]','[544,400][600,456]'),
  mutate('native-option-button-0','bounds="\\[88,472\\]\\[632,634\\]"','bounds="[88,473][632,634]"'),
  xml.replace('Option: Example two','Option: Example one'),
  xml.replaceAll('[88,','[50,'),
  mutate('native-poll-behind','drawing-order="2"','drawing-order="4"'),
  nativeOptionPoll({extra:overlay}),
  nativeOptionPoll({extra:overlay.replace('package="co.hinge.app"','package="other.app"')}),
  mutate('native-poll-viewport','scrollable="true"','scrollable="false"'),
  mutate('native-poll-discover','selected="true"','selected="false"'),
  nativeOptionPoll({offset:640}),
 ];
 for(const sample of variants){
  assert.notEqual(sample,xml);const s=read(sample);
  assert.equal(s.reviewWheelPoint??null,null);assert.equal(s.reviewScrollFrame??null,null);
  assert.equal(s.controls.like,null);assert.equal(s.controls.sendLike,null);
 }
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});

test('captioned native video exposes navigation without identity or voting controls',()=>{
 const {captionedVideo}=require('./fixtures/hinge-captioned-video.cjs'),xml=captionedVideo();
 for(const sample of [xml,xml.replace('class="rol"','class="ycl"')]){
  const s=read(sample,{photoIdentity:'0123456789abcdef'});
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
  assert.ok(Object.values(s.controls).every(value=>value===null));
  assert.deepEqual(s.reviewScrollSurface,{x:40,y:455,width:640,height:640});
  assert.deepEqual(s.scrollSurface,s.reviewScrollSurface);
 }
 const doubled=read(xml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*2},${b*2}][${c*2},${d*2}]`));
 assert.deepEqual(doubled.reviewScrollSurface,{x:80,y:910,width:1280,height:1280});
 assert.equal(doubled.identity,null);assert.ok(Object.values(doubled.controls).every(value=>value===null));
});
test('full-width captioned video keeps its Like inside the media card rather than the scroll viewport',()=>{
 const {captionedVideo}=require('./fixtures/hinge-captioned-video.cjs');
 const xml=captionedVideo().replaceAll('[40,455][680,1095]','[0,455][720,1112]')
  .replaceAll('[40,351][680,1095]','[0,351][720,1112]').replaceAll('[40,207][680,1280]','[0,207][720,1280]');
 const owned=read(xml);
 assert.deepEqual(owned.reviewScrollSurface,{x:0,y:455,width:720,height:657});
 assert.equal(owned.identity,null);assert.ok(Object.values(owned.controls).every(value=>value===null));
 const controls=xml.match(/<node resource-id="caption-controls"[^>]*><node[^>]*><node[^>]*><\/node><\/node><\/node>/)[0];
 const detached=xml.replace(controls,'').replace('</node><node resource-id="caption-discover"',
  controls+'</node><node resource-id="caption-discover"');
 assert.notEqual(detached,xml);
 const s=read(detached);
 assert.equal(s.kind,'profile');assert.equal(s.identity,null);
 assert.equal(s.reviewScrollSurface,null);assert.ok(!s.scrollSurface);
 assert.ok(Object.values(s.controls).every(value=>value===null));
});
test('captioned video navigation requires a tightly bounded owner and its own video button',()=>{
 const {captionedVideo}=require('./fixtures/hinge-captioned-video.cjs'),xml=captionedVideo();
 const button=xml.match(/<node resource-id="caption-like"[^>]*><\/node>/)[0];
 const variants=[
  xml.replaceAll('[40,351][680,1095]','[40,250][680,1095]'),
  xml.replaceAll('[40,351][680,1095]','[0,351][720,1095]'),
  xml.replaceAll('[40,351][680,1095]','[40,351][680,1100]'),
  xml.replace('[564,979][660,1075]','[564,360][660,456]'),
  xml.replace(button,'').replace('</hierarchy>',button+'</hierarchy>'),xml.replace(button,button+button),
  xml.replace('Like video prompt','Like video'),xml.replace('Like video prompt','Like photo prompt'),
  xml.replace('Example&apos;s video','Other&apos;s video'),
 ];
 for(const sample of variants){
  assert.notEqual(sample,xml);const s=read(sample);
  assert.ok(!s.reviewScrollSurface);assert.ok(!s.scrollSurface);assert.equal(s.controls.like,null);
 }
});
test('captioned video navigation rejects interactive players and obstacles in the gesture lane',()=>{
 const {captionedVideo}=require('./fixtures/hinge-captioned-video.cjs'),xml=captionedVideo();
 const mutate=(id,from,to)=>xml.replace(new RegExp('(<node resource-id="'+id+'"[^>]*?)'+from),(_,prefix)=>prefix+to);
 const variants=[
  mutate('caption-player','clickable="false"','clickable="true"'),
  mutate('caption-player','focusable="false"','focusable="true"'),
  mutate('caption-video','clickable="false"','clickable="true"'),
  mutate('caption-frame','class="android.widget.FrameLayout"','class="android.view.View"'),
  mutate('caption-texture','class="android.view.TextureView"','class="android.widget.EditText"'),
  mutate('caption-player','class="rol"','class="UnknownPlayer"'),
  xml.replace('[48,463][144,559]','[300,463][396,559]'),
  xml.replace('[40,948][164,1072]','[300,948][424,1072]'),
  mutate('caption-discover','selected="true"','selected="false"'),
  mutate('caption-viewport','scrollable="true"','scrollable="false"'),
 ];
 for(const sample of variants){
  assert.notEqual(sample,xml);const s=read(sample);
  assert.ok(!s.reviewScrollSurface);assert.ok(!s.scrollSurface);assert.equal(s.controls.like,null);
 }
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});

test('native video with trailing name whitespace permits only the original review surface',()=>{
 const {videoDiscover}=require('./fixtures/hinge-video-discover.cjs');
 const xml=videoDiscover().replace('Example&apos;s video','Example &apos;s video');
 const s=read(xml);
 assert.deepEqual(s.reviewScrollSurface,{x:40,y:488,width:640,height:624});
 assert.equal(s.identity,null);
 assert.ok(Object.values(s.controls).every(c=>c===null));
 assert.ok(!read(xml.replace('Example &apos;s video','Other &apos;s video')).reviewScrollSurface);
});
test('native video review exposes only an inert scroll surface, never identity or a voting target',()=>{
 const {videoDiscover}=require('./fixtures/hinge-video-discover.cjs');
 for(const top of [488,347]){
  const s=read(videoDiscover({top}));assert.equal(s.kind,'profile');assert.equal(s.identity,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(Object.values(s.controls).every(v=>v===null));
  assert.deepEqual(s.reviewScrollSurface,{x:40,y:top,width:640,height:1112-top});
  assert.deepEqual(s.scrollSurface,{x:40,y:top,width:640,height:1112-top});
 }
});
test('the current rol video player supplies navigation evidence without identity or a Like target',()=>{
 const {videoDiscover}=require('./fixtures/hinge-video-discover.cjs');
 for(const top of [488,347]){
  const xml=videoDiscover({top}).replace('class="ycl"','class="rol"'),s=read(xml);
  assert.equal(s.kind,'profile');assert.equal(s.identity,null);assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
  assert.ok(Object.values(s.controls).every(value=>value===null));
  assert.deepEqual(s.reviewScrollSurface,{x:40,y:top,width:640,height:1112-top});
  assert.deepEqual(s.scrollSurface,s.reviewScrollSurface);
  for(const sample of [xml.replace('class="rol"','class="UnknownPlayer"'),
   xml.replace(/<node[^>]*class="rol"[^>]*>/,tag=>tag.replace('clickable="false"','clickable="true"')),
   xml.replace(/<node[^>]*class="rol"[^>]*>/,tag=>tag.replace('focusable="false"','focusable="true"')),
   xml.replace('class="android.view.TextureView"','class="android.widget.EditText"'),
   xml.replace(/(<node[^>]*class="rol"[^>]*bounds=")\[40,240\]\[680,1280\]/,'$1[40,500][680,1280]')]){
   assert.notEqual(sample,xml);const bad=read(sample);assert.ok(!bad.scrollSurface);assert.ok(!bad.reviewScrollSurface);assert.equal(bad.controls.like,null);
  }
 }
});

test('native video review requires the current named inert body and an owned native video control',()=>{
 const {videoDiscover}=require('./fixtures/hinge-video-discover.cjs'),xml=videoDiscover();
 const changeVideo=change=>xml.replace(/<node[^>]*content-desc="Example&apos;s video"[^>]*>/,change);
 const variants=[xml.replace("Example&apos;s video","Other&apos;s video"),xml.replace('Like video','Like photo'),
  xml.replace('content-desc="Skip Example"','content-desc="Skip Other"'),
  xml.replace('content-desc="Discover" enabled="true" clickable="false" long-clickable="false" scrollable="false" focusable="false" focused="false" checkable="false" selected="true"','content-desc="Discover" enabled="true" clickable="false" long-clickable="false" scrollable="false" focusable="false" focused="false" checkable="false" selected="false"'),
  ...['clickable','long-clickable','scrollable','focusable','focused','checkable','password'].map(key=>changeVideo(tag=>tag.replace(key+'="false"',key+'="true"'))),
  changeVideo(tag=>tag.replace('enabled="true"','enabled="false"')),
  changeVideo(tag=>tag.replace('class="android.view.View"','class="android.widget.ImageView"'))];
 for(const sample of variants){const s=read(sample);assert.ok(!s.scrollSurface);assert.ok(!s.reviewScrollSurface);assert.equal(s.controls.like,null);}
});

test('native video review rejects detached controls, duplicate owners and interactive or foreign overlays',()=>{
 const {videoDiscover,node}=require('./fixtures/hinge-video-discover.cjs'),xml=videoDiscover();
 const button=xml.match(/<node[^>]*content-desc="Like video"[^>]*><\/node>/)[0];
 const relocated=xml.replace(button,'').replace('</hierarchy>',button+'</hierarchy>');
 const overlay=node('','[300,520][420,1080]').replace('clickable="false"','clickable="true"');
 const editor=node('','[300,520][420,1080]').replace('class="android.view.View"','class="android.widget.EditText"');
 const variants=[relocated,xml.replace(button,button+button),videoDiscover({extra:overlay}),videoDiscover({extra:editor}),
  videoDiscover({extra:'<node package="other.app" class="android.view.View" bounds="[300,520][420,1080]"/>'}),
  xml.replace(/<node[^>]*class="ycl"[^>]*>/,tag=>tag.replace('clickable="false"','clickable="true"')),
  xml.replace('[0,488][720,1112]','[0,488][700,1112]')];
 for(const sample of variants){const s=read(sample);assert.ok(!s.scrollSurface);assert.ok(!s.reviewScrollSurface);assert.equal(s.controls.like,null);}
 assert.equal(read(xml,{foreground:'other.app'}).kind,'blocked');
});


test('native video review requires the passive player subtree and inert ancestors',()=>{
 const {videoDiscover}=require('./fixtures/hinge-video-discover.cjs'),xml=videoDiscover();
 const variants=[xml.replace('class="ycl"','class="android.webkit.WebView"'),
  xml.replace('class="android.view.TextureView"','class="android.widget.EditText"'),
  xml.replace(/<node[^>]*class="android.widget.FrameLayout"[^>]*bounds="\[40,240\]\[680,1280\]"[^>]*>/,tag=>tag.replace('focusable="false"','focusable="true"')),
  xml.replace(/(<node[^>]*class="ycl"[^>]*bounds=")\[40,240\]\[680,1280\]/,'$1[40,500][680,1280]'),
  xml.replace(/(<node[^>]*bounds="\[40,488\]\[680,1112\]"[^>]*>)(?=<node[^>]*content-desc="Example&apos;s video")/,tag=>tag.replace('clickable="false"','clickable="true"'))];
 for(const sample of variants){assert.notEqual(sample,xml);const s=read(sample);assert.ok(!s.scrollSurface);assert.ok(!s.reviewScrollSurface);}
});
