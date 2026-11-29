'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-people-wheel-opaque-section.xml'),'utf8');
const read=(source,photoIdentity)=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',photoIdentity});
const edit=(source,box,change)=>source.replace(/<node\b[^>]*>/g,tag=>tag.includes('bounds="'+box+'"')?change(tag):tag);
function tree(source){
 const nodes=[],stack=[];
 for(const match of source.matchAll(/<\/?node\b[^>]*>/g)){
  if(match[0].startsWith('</')){const n=stack.pop();n.end=match.index+match[0].length;n.bodyEnd=match.index;continue;}
  const a=Object.fromEntries([...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
  const n={a,parent:stack.at(-1),start:match.index,bodyStart:match.index+match[0].length,end:match.index+match[0].length};nodes.push(n);
  if(!match[0].endsWith('/>'))stack.push(n);
 }
 return nodes;
}
function foreground(source){
 const nodes=tree(source),lists=nodes.filter(n=>n.a['resource-id']==='com.bumble.app:id/encountersGridProfile_list').map(n=>{
  let layer=n;while(layer.parent&&layer.parent.a['resource-id']!=='com.bumble.app:id/encountersStackContainer')layer=layer.parent;
  assert.equal(layer.parent?.a['resource-id'],'com.bumble.app:id/encountersStackContainer');return {...n,order:Number(layer.a['drawing-order'])};
 });
 const top=Math.max(...lists.map(n=>n.order)),front=lists.filter(n=>n.order===top);assert.equal(front.length,1);return {nodes,list:front[0]};
}
test('unknown passive native sections permit only an independently verified blank gap',()=>{
 const variants=[xml,xml.replace('encountersGridItem_detailsSpotifyContainer','encountersGridItem_futurePassiveSection'),xml.replaceAll('Example detail','Other synthetic detail')];
 let key;
 for(const source of variants)for(const fingerprint of [undefined,'0123456789abcdef']){
  const s=read(source,fingerprint);assert.equal(s.kind,'profile');assert.equal(s.actionStrategy,'footer');
  assert.equal(s.identity,null);assert.equal(s.profileDiscriminator,null);assert.equal(s.name,'');assert.ok(Object.values(s.controls).every(v=>!v));
  assert.match(s.bumbleWheelKey,/^[a-f0-9]{64}$/);assert.deepEqual(s.bumbleWheelPoint,{x:360,y:445});
  if(key)assert.equal(s.bumbleWheelKey,key);key=s.bumbleWheelKey;
 }
});
test('opaque sections reject interactive semantics, unknown roles, IDs, invalid geometry and overlays',()=>{
 const cell='[72,931][353,1009]',label='[156,951][329,990]';
 const mutations=[];
 for(const flag of ['clickable','focusable','scrollable','focused','selected','long-clickable','password','checkable','checked'])
  mutations.push(edit(xml,cell,t=>t.replace(flag+'="false"',flag+'="true"')));
 mutations.push(
  edit(xml,cell,t=>t.replace('enabled="true"','enabled="false"')),
  edit(xml,cell,t=>t.replace(/\s*\/?>$/,end=>' editable="true"'+end)),
  edit(xml,cell,t=>t.replace(/\s*\/?>$/,end=>' context-clickable="true"'+end)),
  edit(xml,cell,t=>t.replace('hint=""','hint="Message"')),
  edit(xml,cell,t=>t.replace('resource-id=""','resource-id="com.bumble.app:id/unrecognized_child"')),
  edit(xml,cell,t=>t.replace('resource-id=""','resource-id="other.app:id/control"')),
  edit(xml,cell,t=>t.replace('package="com.bumble.app"','package="other.app"')),
  edit(xml,cell,t=>t.replace('android.view.View','android.widget.Button')),
  edit(xml,cell,t=>t.replace('android.view.View','android.widget.EditText')),
  edit(xml,cell,t=>t.replace('android.view.View','androidx.recyclerview.widget.RecyclerView')),
  edit(xml,label,t=>t.replace('android.widget.TextView','android.widget.SeekBar')),
  edit(xml,cell,t=>t.replace(cell,'[72,822][353,900]')),
  edit(xml,cell,t=>t.replace(cell,'[0,931][720,1009]')),
  edit(xml,cell,t=>t.replace(cell,'malformed')),
  edit(xml,cell,t=>t.replace('bounds="'+cell+'"','')),
  edit(xml,'[0,0][0,0]',t=>t.replace('[0,0][0,0]','[0,0][0,1]')),
  edit(xml,'[0,0][0,0]',t=>t.replace('[0,0][0,0]','[72,822][353,900]')),
  edit(xml,'[16,854][704,1280]',t=>t.replace('[16,854][704,1280]','[16,822][704,1280]')),
  xml.replace('encountersGridItem_detailsSpotifyContainer','unrelated_control'),
  xml.replace('com.bumble.app:id/encountersGridItem_detailsSpotifyContainer','other.app:id/encountersGridItem_detailsSpotifyContainer'),
  xml.replace('selected="true"','selected="false"'),
  xml.replace('</hierarchy>','<node package="com.bumble.app" class="android.view.View" enabled="true" clickable="true" bounds="[16,429][704,461]" text="Unknown action" /></hierarchy>')
 );
 for(const bad of mutations){assert.notEqual(bad,xml);const s=read(bad);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumbleWheelPoint);}
});
test('opaque row protection cannot borrow queued gaps or sample an arbitrary photo surface',()=>{
 const {nodes,list}=foreground(xml),row=nodes.find(n=>n.a['resource-id']==='com.bumble.app:id/encountersGridItem_detailsSpotifyContainer');
 assert.ok(row.start>=list.bodyStart&&row.end<=list.bodyEnd);
 const original=xml.slice(row.start,row.end),makeBody=height=>original.replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,(tag,x,y,right,bottom)=>{
  if(tag==='bounds="[0,0][0,0]"')return `bounds="[72,${176+height-50}][300,${176+height-10}]"`;
  if(tag==='bounds="[16,854][704,1099]"')return `bounds="[16,176][704,${176+height}]"`;
  const move=v=>176+Math.round((Number(v)-854)*height/426);return `bounds="[${x},${move(y)}][${right},${move(bottom)}]"`;
 });
 const build=body=>xml.slice(0,list.bodyStart)+body+xml.slice(list.bodyEnd);
 const full=read(build(makeBody(923)));assert.equal(full.kind,'profile');assert.ok(!full.bumbleWheelKey);
 const photo='<node package="com.bumble.app" class="androidx.compose.ui.platform.ComposeView" resource-id="com.bumble.app:id/encountersGridItem_photoContainer" bounds="[16,576][704,1099]" enabled="true" clickable="false" scrollable="false"><node package="com.bumble.app" class="android.view.View" bounds="[16,576][704,1099]" enabled="true" clickable="false" /></node>';
 const noGap=read(build(makeBody(400)+photo));assert.equal(noGap.kind,'profile');assert.ok(!noGap.bumbleWheelKey);
 const gap='<node package="com.bumble.app" class="androidx.compose.ui.platform.ComposeView" bounds="[16,576][704,608]" enabled="true" clickable="false" scrollable="false"><node package="com.bumble.app" class="android.view.View" bounds="[16,576][704,608]" enabled="true" clickable="false" scrollable="false" /></node>';
 const withGap=read(build(makeBody(400)+gap+photo.replaceAll('[16,576]','[16,608]')));
 assert.match(withGap.bumbleWheelKey,/^[a-f0-9]{64}$/);assert.deepEqual(withGap.bumbleWheelPoint,{x:360,y:592});
 assert.equal(withGap.identity,null);assert.ok(Object.values(withGap.controls).every(v=>!v));
 // The generated geometry is otherwise supported; its opaque ownership is
 // what forbids generic point sampling without a verified blank spacer.
 const known=read(build(makeBody(923).replace('encountersGridItem_detailsSpotifyContainer','encountersGridItem_photoContainer')));
 assert.match(known.bumbleWheelKey,/^[a-f0-9]{64}$/);
 const missing=read(build(original.replaceAll('resource-id="com.bumble.app:id/encountersGridItem_detailsSpotifyContainer"','resource-id=""')));
 assert.ok(!missing.bumbleWheelKey,'unfamiliar resource-less content gains no opaque native-section permission');
});
