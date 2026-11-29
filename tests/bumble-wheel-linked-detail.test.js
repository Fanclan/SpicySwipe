'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-people-wheel-linked-detail.xml'),'utf8');
const read=source=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app'});
const edit=(source,box,change)=>source.replace(/<node\b[^>]*>/g,tag=>tag.includes('bounds="'+box+'"')?change(tag):tag);
function frontRows(source){
 const stack=[],lists=[];
 for(const match of source.matchAll(/<\/?node\b[^>]*>/g)){
  if(match[0].startsWith('</')){const node=stack.pop();if(node.list){node.end=match.index;lists.push(node);}continue;}
  const a=Object.fromEntries([...match[0].matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
  const parent=stack.at(-1),node={a,parent,start:match.index+match[0].length};
  if(a['resource-id']==='com.bumble.app:id/encountersGridProfile_list'){
   let layer=node;while(layer.parent&&layer.parent.a['resource-id']!=='com.bumble.app:id/encountersStackContainer')layer=layer.parent;
   assert.equal(layer.parent?.a['resource-id'],'com.bumble.app:id/encountersStackContainer');
   node.order=Number(layer.a['drawing-order']);node.list=true;
  }
  if(!match[0].endsWith('/>'))stack.push(node);
 }
 const top=Math.max(...lists.map(n=>n.order)),found=lists.filter(n=>n.order===top);assert.equal(found.length,1);
 const {start,end}=found[0];return {start,end,body:source.slice(start,end)};
}
function detailRow(source){
 const {body}=frontRows(source);let depth=0,start=0;const rows=[];
 for(const match of body.matchAll(/<\/?node\b[^>]*>/g)){
  if(match[0].startsWith('</'))depth--;else if(!match[0].endsWith('/>'))depth++;
  if(!depth){rows.push(body.slice(start,match.index+match[0].length));start=match.index+match[0].length;}
 }
 assert.equal(rows.length,3);return rows.at(-1);
}
test('Bumble linked detail body grants only a wheel in an independently verified blank gap',()=>{
 const s=read(xml);
 assert.equal(s.kind,'profile');assert.equal(s.actionStrategy,'footer');
 assert.equal(s.identity,null);assert.equal(s.profileDiscriminator,null);assert.equal(s.name,'');
 assert.ok(Object.values(s.controls).every(v=>!v));assert.match(s.bumbleWheelKey,/^[a-f0-9]{64}$/);
 assert.deepEqual(s.bumbleWheelPoint,{x:360,y:957});
 assert.ok(s.bumbleWheelPoint.y>941&&s.bumbleWheelPoint.y<973,'wheel stays in the front blank spacer, outside linked detail rows');
 const renamed=read(xml.replaceAll('Example detail','Other detail'));
 assert.equal(renamed.bumbleWheelKey,s.bumbleWheelKey);assert.deepEqual(renamed.bumbleWheelPoint,s.bumbleWheelPoint);
 const clipped=read(edit(xml,'[72,1129][390,1225]',t=>t.replace('[72,1129][390,1225]','[0,0][0,0]')));
 assert.equal(clipped.bumbleWheelKey,s.bumbleWheelKey);assert.deepEqual(clipped.bumbleWheelPoint,s.bumbleWheelPoint,'exact zero bounds on an offscreen field never make its row a wheel target');
});
test('Bumble linked detail ownership rejects malformed links, wrappers, editors and overlays',()=>{
 const link='[72,1129][390,1225]',heading='[72,989][246,1034]';
 for(const bad of [
  edit(xml,link,t=>t.replace('focusable="true"','focusable="false"')),
  edit(xml,link,t=>t.replace('clickable="true"','clickable="false"')),
  edit(xml,link,t=>t.replace('scrollable="false"','scrollable="true"')),
  edit(xml,link,t=>t.replace('enabled="true"','enabled="false"')),
  edit(xml,link,t=>t.replace('focused="false"','focused="true"')),
  edit(xml,link,t=>t.replace('selected="false"','selected="true"')),
  edit(xml,link,t=>t.replace('hint=""','hint="Message"')),
  edit(xml,link,t=>t.replace('content-desc="Example detail"','content-desc=""')),
  edit(xml,link,t=>t.replace('text=""','text="Example detail"')),
  edit(xml,link,t=>t.replace('android.view.View','android.widget.Button')),
  edit(xml,link,t=>t.replace('android.view.View','android.widget.EditText')),
  edit(xml,link,t=>t.replace(/\/>$/, '><node package="com.bumble.app" class="android.widget.Button" enabled="true" clickable="true" bounds="[72,1129][390,1225]" content-desc="Like" /></node>')),
  edit(xml,link,t=>t.replace('resource-id=""','resource-id="com.bumble.app:id/unknown_action"')),
  edit(xml,link,t=>t.replace(link,'[0,1129][720,1225]')),
  edit(xml,link,t=>t.replace(link,'[0,0][0,1]')),
  edit(xml,link,t=>t.replace(link,'malformed')),
  edit(xml,heading,t=>t.replace('focusable="false"','focusable="true"')),
  edit(xml,'[16,973][704,1099]',t=>t.replace('clickable="false"','clickable="true"')),
  edit(xml,'[16,973][704,1280]',t=>t.replace('clickable="false"','clickable="true"').replace('focusable="false"','focusable="true"')),
  edit(xml,'[40,973][680,1280]',t=>t.replace('[40,973][680,1280]','[0,973][720,1280]')),
  xml.replace('selected="true"','selected="false"'),
  xml.replace('</hierarchy>','<node package="com.bumble.app" class="android.view.View" enabled="true" clickable="true" bounds="[16,176][704,1099]" text="Unknown action" /></hierarchy>')
 ]){assert.notEqual(bad,xml);const s=read(bad);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumbleWheelPoint);}
});
test('Bumble full linked detail retains its protected row and requires an actual passive gap',()=>{
 const rows=frontRows(xml),body=detailRow(xml).replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,(match,x,y,right,bottom)=>
  `bounds="[${x},${Number(y)-797}][${right},${match==='bounds="[16,973][704,1099]"'?483:Number(bottom)-797}]"`);
 const node=(type,bounds,attrs='',children='')=>`<node package="com.bumble.app" class="${type}" bounds="${bounds}" enabled="true" clickable="false" focusable="false" scrollable="false" ${attrs}>${children}</node>`;
 const view='android.view.View',compose='androidx.compose.ui.platform.ComposeView';
 const gap=node(compose,'[16,483][704,515]','',node(view,'[16,483][704,515]'));
 const photo=top=>node(compose,`[16,${top}][704,1099]`,'resource-id="com.bumble.app:id/encountersGridItem_photoContainer"',node(view,`[16,${top}][704,1099]`));
 const build=content=>xml.slice(0,rows.start)+content+xml.slice(rows.end);
 for(const detail of [body,body.replace('resource-id=""','resource-id="com.bumble.app:id/encountersGridItem_optionalDetails"')]){
  const s=read(build(detail+gap+photo(515)));
  assert.equal(s.kind,'profile');assert.match(s.bumbleWheelKey,/^[a-f0-9]{64}$/);assert.deepEqual(s.bumbleWheelPoint,{x:360,y:499});
  assert.equal(s.identity,null);assert.ok(Object.values(s.controls).every(v=>!v));
  const noGap=read(build(detail+photo(483)));
  assert.equal(noGap.kind,'profile');assert.ok(!noGap.bumbleWheelKey);assert.ok(!noGap.bumbleWheelPoint,'no fallback into the detail or an arbitrary photo point');
  const invalid=read(build(edit(detail,'[72,332][390,428]',t=>t.replace('[72,332][390,428]','[0,0][0,0]'))+gap+photo(515)));
  assert.ok(!invalid.bumbleWheelKey,'an uncut linked field needs actual bounds');
 }
 for(const resource of ['other.app:id/encountersGridItem_details','com.bumble.app:id/unrelated_control']){
  const s=read(build(body.replace('resource-id=""',`resource-id="${resource}"`)+gap+photo(515)));
  assert.ok(!s.bumbleWheelKey);
 }
});
test('Bumble linked detail never supplies a wheel when it covers the viewport',()=>{
 const rows=frontRows(xml),body=detailRow(xml).replace(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,(match,x,y,right,bottom)=>{
  if(match==='bounds="[16,973][704,1099]"')return 'bounds="[16,176][704,1099]"';
  const move=v=>176+Math.round((Number(v)-973)*923/307);
  return `bounds="[${x},${move(y)}][${right},${move(bottom)}]"`;
 });
 const s=read(xml.slice(0,rows.start)+body+xml.slice(rows.end));
 assert.equal(s.kind,'profile');assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumbleWheelPoint);
 assert.ok(Object.values(s.controls).every(v=>!v));
});
