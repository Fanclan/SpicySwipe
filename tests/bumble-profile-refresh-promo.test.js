'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
// Exact native structure and fixed public app copy; no profile/account content.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-profile-refresh-promo.xml'),'utf8');
const read=(source,extra={})=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',...extra});
const edit=(index,change,source=xml)=>{let i=0;return source.replace(/<node\b[^>]*>/g,tag=>i++===index?change(tag):tag)};
const attribute=(index,key,value,source=xml)=>edit(index,tag=>tag.includes(` ${key}=`)
 ?tag.replace(new RegExp(` ${key}="[^"]*"`),` ${key}="${value}"`)
 :tag.replace(/\s*\/?>$/,ending=>` ${key}="${value}"${ending}`),source);
const blocked=source=>{
 assert.notEqual(source,xml);const s=read(source);assert.equal(s.kind,'blocked');
 assert.ok(Object.values(s.controls).every(v=>!v));assert.equal(s.identity,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
};

test('optional Bumble profile-refresh reminder exposes only the separate lower Dismiss at1x and2x',()=>{
 for(const scale of [1,2]){
  const source=xml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`),s=read(source);
  assert.equal(s.kind,'promoOffer');assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Dismiss');assert.deepEqual(s.controls.dismiss.bounds,{x:40*scale,y:1096*scale,width:640*scale,height:96*scale});
  assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumblePhotoViewerKey);
 }
});

test('profile-refresh reminder rejects changed or mixed copy and ambiguous action labels',()=>{
 for(const index of [19,21,23,25])blocked(attribute(index,'text','A different promotion'));
 for(const source of [
  attribute(19,'text','Adding a bio leads to better conversations'),
  attribute(21,'text','It’s time to ID Verify!'),
  attribute(23,'text','Men with bios see 73% better chats and exchange 2x more messages'),
  attribute(28,'content-desc','Verify now'),attribute(28,'content-desc','Continue'),
  attribute(28,'content-desc','Dismiss'),attribute(33,'content-desc','Refresh now'),
  attribute(33,'content-desc',''),attribute(13,'content-desc','Dismiss'),
 ])blocked(source);
});

test('profile-refresh reminder requires exact owned passive content and enabled isolated actions',()=>{
 for(let i=0;i<37;i++){
  for(const [key,value]of [['package','other.app'],['enabled','false'],['editable','true'],['context-clickable','true'],['hint','Compose'],['visible-to-user','false']])
   blocked(attribute(i,key,value));
 }
 for(const index of [19,21,23,25]){
  blocked(attribute(index,'class','android.widget.EditText'));
  blocked(attribute(index,'focusable','true'));blocked(attribute(index,'clickable','true'));
 }
 for(const index of [27,32]){
  blocked(attribute(index,'clickable','false'));blocked(attribute(index,'focusable','false'));
 }
 blocked(attribute(17,'class','android.webkit.WebView'));blocked(attribute(17,'scrollable','true'));
 blocked(attribute(33,'resource-id','com.bumble.app:id/other_action'));
 assert.equal(read(xml,{foreground:'co.hinge.app'}).kind,'blocked');
});

test('profile-refresh reminder rejects missing, duplicated, misplaced or extra hierarchy nodes',()=>{
 const tags=xml.match(/<node\b[^>]*>/g),leaf=tags[25];
 for(const source of [
  xml.replace(leaf,''),xml.replace(leaf,leaf+leaf),xml.replace(leaf,leaf.replace('/>','></node><node class="android.view.View" />')),
  xml.replace('</hierarchy>','<node package="com.bumble.app" class="android.view.View" content-desc="Dismiss" clickable="true" bounds="[40,1096][680,1192]" /></hierarchy>'),
  attribute(9,'class','android.widget.FrameLayout'),attribute(20,'resource-id','com.bumble.app:id/unknown'),
  xml.replace(leaf,'').replace(tags[18],tags[18]+leaf),xml.replace('</hierarchy>',''),
  xml.replace('<hierarchy rotation="0">','<hierarchy rotation="0"><unexpected />'),
 ])blocked(source);
});

test('profile-refresh Dismiss rejects overlap, malformed bounds and content escaping its viewport',()=>{
 for(const source of [
  xml.replaceAll('[40,1096][680,1192]','[40,976][680,1072]'),
  xml.replaceAll('[40,1096][680,1192]','[0,0][720,71]'),
  xml.replaceAll('[40,1096][680,1192]','[40,800][680,896]'),
  attribute(32,'bounds','[40,1096][700,1192]'),attribute(33,'bounds','bad'),
  attribute(35,'bounds','[303,976][417,1072]'),attribute(36,'bounds','[40,1096][680,1193]'),
  attribute(19,'bounds','[40,407][680,700]'),attribute(21,'bounds','[144,540][680,697]'),
  attribute(24,'bounds','[64,840][120,872]'),attribute(25,'bounds','[144,817][680,980]'),
  attribute(23,'bounds','[144,690][680,816]'),attribute(20,'bounds','[64,550][96,582]'),
 ])blocked(source);
});
