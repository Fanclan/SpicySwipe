'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
// Observed native structure; only the match description and suggested topics
// are replaced with synthetic text. No account data or images are included.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-match-layout.xml'),'utf8');
const read=(source,extra={})=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',...extra});
const edit=(index,change,source=xml)=>{let i=0;return source.replace(/<node\b[^>]*>/g,tag=>i++===index?change(tag):tag)};
const attribute=(index,key,value,source=xml)=>edit(index,tag=>tag.includes(` ${key}=`)
 ?tag.replace(new RegExp(` ${key}="[^"]*"`),` ${key}="${value}"`)
 :tag.replace(/\s*\/?>$/,ending=>` ${key}="${value}"${ending}`),source);
function noProfileAuthority(s){
 assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
 assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);
 assert.ok(!s.composerText);assert.ok(!s.bumbleWheelPoint);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumblePhotoViewerKey);
}
function blocked(source){
 assert.notEqual(source,xml);const s=read(source);assert.equal(s.kind,'blocked');
 assert.ok(Object.values(s.controls).every(v=>!v));noProfileAuthority(s);
}

test('observed native match wrappers expose only Close at 1x/2x with no profile or messaging authority',()=>{
 for(const scale of [1,2])for(const photoIdentity of [undefined,'0123456789abcdef']){
  const source=xml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`);
  const s=read(source,{photoIdentity});assert.equal(s.kind,'matchNotice');
  assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Close');assert.deepEqual(s.controls.dismiss.bounds,{x:0,y:48*scale,width:112*scale,height:112*scale});
  noProfileAuthority(s);
 }
});

test('known wrapper aliases are confined to the existing native menu and passive suggestion branches',()=>{
 for(const menuClass of ['b.gjf','b.fwf'])for(const suggestionClass of ['b.gjf','b.fwf']){
  const source=attribute(26,'class',suggestionClass,attribute(9,'class',menuClass));
  assert.equal(read(source).kind,'matchNotice');
 }
 for(const index of [9,26])for(const type of ['b.unknown','b.fwf.extra','android.webkit.WebView','android.widget.EditText'])blocked(attribute(index,'class',type));
 // The observed alias does not replace required native roles, the Options
 // owner, labels, or the editor even when the other branch is recognized.
 for(const index of [5,7,8,11,12,15,17,23,25,31,38,39,40])blocked(attribute(index,'class','b.fwf'));
 for(const index of [9,26]){
  blocked(attribute(index,'resource-id','com.bumble.app:id/unrecognized'));
  blocked(attribute(index,'content-desc','Example action'));
  blocked(attribute(index,'clickable','true'));
 }
});

test('native match requires the unchanged empty unfocused placeholder and disabled Send',()=>{
 for(const [index,key,value]of [
  [39,'text','Example unsent draft'],[39,'text',''],[39,'hint','Message'],[39,'hint',''],
  [39,'content-desc','Example draft'],[39,'focusable','false'],[39,'focused','true'],
  [39,'class','android.widget.TextView'],[39,'resource-id','com.bumble.app:id/other_editor'],
  [40,'enabled','true'],[40,'content-desc','Continue'],[40,'text','Send'],
  [7,'content-desc','Back'],[7,'clickable','false'],[12,'content-desc','Close'],
 ])blocked(attribute(index,key,value));
});

test('native match rejects foreign ownership, overlays, extra nodes and changed capabilities',()=>{
 for(let i=0;i<41;i++){
  blocked(attribute(i,'package','other.app'));
  blocked(attribute(i,'focused','true'));blocked(attribute(i,'password','true'));
  if(i!==40)blocked(attribute(i,'enabled','false'));
 }
 for(const index of [5,7,8,9,11,12,15,17,23,24,25,26,38,39,40])blocked(attribute(index,'visible-to-user','false'));
 for(const index of [9,26,31,33,35,37]){
  blocked(attribute(index,'clickable','true'));blocked(attribute(index,'scrollable','true'));
  blocked(attribute(index,'long-clickable','true'));
 }
 const overlay='<node package="com.bumble.app" enabled="true" class="android.view.View" bounds="[0,48][112,160]" clickable="true" />';
 blocked(xml.replace('</hierarchy>',overlay+'</hierarchy>'));
 blocked(xml.replace('</hierarchy>',overlay.replace('com.bumble.app','android')+'</hierarchy>'));
 const leaf=xml.match(/<node\b[^>]*>/g)[7];
 blocked(xml.replace(leaf,''));blocked(xml.replace(leaf,leaf+leaf));
 blocked(attribute(25,'resource-id','com.bumble.app:id/unknown_suggestions'));
 assert.equal(read(xml,{foreground:'co.hinge.app'}).kind,'blocked');
});

test('native match Close remains isolated from the menu, photos, suggestions and composer',()=>{
 for(const source of [
  attribute(7,'bounds','[0,48][113,160]'),attribute(7,'bounds','[32,1104][144,1216]'),
  attribute(7,'bounds','[0,48][224,272]'),attribute(7,'bounds','bad'),
  attribute(8,'bounds','[80,68][152,140]'),attribute(15,'bounds','[0,100][720,822]'),
  attribute(25,'bounds','[32,800][688,1072]'),attribute(38,'bounds','[32,1000][688,1200]'),
 ])blocked(source);
});
