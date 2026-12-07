'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
// Exact native layout with a synthetic likes count; no names or image data.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-premium-likes-reminder.xml'),'utf8');
const read=(source,extra={})=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',...extra});
const edit=(index,change,source=xml)=>{let i=0;return source.replace(/<node\b[^>]*>/g,tag=>i++===index?change(tag):tag)};
const attribute=(index,key,value,source=xml)=>edit(index,tag=>tag.includes(` ${key}=`)
 ?tag.replace(new RegExp(` ${key}="[^"]*"`),` ${key}="${value}"`)
 :tag.replace(/\s*\/?>$/,ending=>` ${key}="${value}"${ending}`),source);
function noOtherAuthority(s){
 assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(!s.composerText);assert.ok(!s.bumbleWheelPoint);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumblePhotoViewerKey);
}
function blocked(source){
 assert.notEqual(source,xml);const s=read(source);assert.equal(s.kind,'blocked');
 assert.ok(Object.values(s.controls).every(v=>!v));noOtherAuthority(s);
}

test('the native one-benefit Premium+ reminder exposes only its isolated upper Close at 1x and 2x',()=>{
 // Only the singular was captured natively; plural/count extremes are synthetic variants.
 for(const copy of ['1 person has liked you','2 people have liked you','17 people have liked you','999999 people have liked you'])
 for(const scale of [1,2])for(const photoIdentity of [undefined,'0123456789abcdef']){
  const source=attribute(16,'text',copy).replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`);
  const s=read(source,{photoIdentity});assert.equal(s.kind,'promoOffer');
  assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Close');assert.deepEqual(s.controls.dismiss.bounds,{x:608*scale,y:368*scale,width:96*scale,height:96*scale});
  noOtherAuthority(s);
 }
});

test('one-benefit reminder requires bounded counts, exact grammar and the observed non-scrolling body',()=>{
 for(const copy of ['0 people have liked you','-1 person has liked you','01 person has liked you','02 people have liked you',
  '1 people have liked you','2 person has liked you','1 person have liked you','2 people has liked you',
  '1000000 people have liked you','2.5 people have liked you','+2 people have liked you','2 people have liked you. Tap now',
  'Someone likes you','Don’t forget to use your 2 Spotlights','You have 0 chats expiring soon. Go take a look!',
  'You have 2 new Compliments to use'])blocked(attribute(16,'text',copy));
 for(const [index,key,value]of [
  [13,'text','You’ve got matches waiting'],[13,'text','A new offer'],[18,'text','Subscribe'],[18,'text','See matches'],
  [18,'text','Close'],[7,'content-desc','Continue'],[10,'content-desc','Sample’s main photo'],
  [11,'content-desc','A different badge'],[9,'scrollable','true'],[9,'class','android.view.View'],
 ])blocked(attribute(index,key,value));
 const leaf=xml.match(/<node\b[^>]*>/g)[16];
 blocked(xml.replace(leaf,''));blocked(xml.replace(leaf,leaf+leaf));
 const row=xml.match(/<node\b[^>]*index="3"[^>]*>[\s\S]*?<\/node>/)[0];
 // A second benefit cannot inherit the single-row copy/scrollability exception.
 blocked(xml.replace(leaf,leaf+row+leaf.replace('7 people have liked you','Don’t forget to use your 2 Spotlights')));
});

test('single-like reminder rejects foreign ownership, editors, extra actions and hidden content',()=>{
 for(let i=0;i<20;i++)for(const [key,value]of [
  ['package','other.app'],['enabled','false'],['visible-to-user','false'],['hint','Message'],
  ['focused','true'],['editable','true'],['context-clickable','true'],['long-clickable','true'],
 ])blocked(attribute(i,key,value));
 for(const index of [10,11,13,14,16,18,19]){
  blocked(attribute(index,'class','android.widget.EditText'));
  blocked(attribute(index,'clickable','true'));blocked(attribute(index,'focusable','true'));
 }
 for(const index of [7,17]){
  blocked(attribute(index,'clickable','false'));blocked(attribute(index,'focusable','false'));
 }
 const overlay='<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[608,368][704,464]" clickable="true" />';
 blocked(xml.replace('</hierarchy>',overlay+'</hierarchy>'));
 blocked(xml.replace('</hierarchy>',overlay.replace('com.bumble.app','android')+'</hierarchy>'));
 blocked(attribute(2,'resource-id','com.bumble.app:id/other_root'));
 blocked(attribute(16,'resource-id','com.bumble.app:id/unknown'));
 assert.equal(read(xml,{foreground:'co.hinge.app'}).kind,'blocked');
});

test('single-like reminder requires intact native hierarchy and separate Close, content and CTA geometry',()=>{
 for(const source of [
  attribute(7,'bounds','[608,1088][704,1184]'),attribute(7,'bounds','[600,368][704,464]'),
  attribute(7,'bounds','bad'),attribute(6,'bounds','[0,368][720,1232]'),
  attribute(8,'bounds','[32,450][688,1184]'),attribute(9,'bounds','[32,488][688,1090]'),
  attribute(10,'bounds','[240,488][480,809]'),attribute(11,'bounds','[608,368][668,428]'),
  attribute(12,'bounds','[312,760][408,855]'),attribute(13,'bounds','[79,840][642,898]'),
  attribute(14,'bounds','[64,984][112,1033]'),attribute(15,'bounds','[40,961][136,1057]'),
  attribute(16,'bounds','[120,984][462,1029]'),attribute(16,'bounds','[136,984][462,1056]'),
  xml.replaceAll('[32,1088][688,1184]','[608,368][704,464]'),
  attribute(19,'bounds','[32,1088][689,1184]'),attribute(3,'class','android.app.Dialog'),
  xml.replace('</hierarchy>',''),
 ])blocked(source);
});
