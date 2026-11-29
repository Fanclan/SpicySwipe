'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
// Captured native structure and fixed public app copy; no profile/account content.
const xml=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-add-bio-promo.xml'),'utf8');
const read=(source,extra={})=>readScreen(source,{platform:'bumble',foreground:'com.bumble.app',...extra});
const edit=(index,change)=>{let i=0;return xml.replace(/<node\b[^>]*>/g,tag=>i++===index?change(tag):tag)};
const blocked=source=>{assert.notEqual(source,xml);const s=read(source);assert.equal(s.kind,'blocked');assert.ok(Object.values(s.controls).every(v=>!v));};

test('optional Bumble Add-a-bio promotion exposes only the separate lower Dismiss',()=>{
 for(const scale of [1,2]){
  const source=xml.replace(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/g,(_,a,b,c,d)=>`[${a*scale},${b*scale}][${c*scale},${d*scale}]`),s=read(source);
  assert.equal(s.kind,'promoOffer');assert.deepEqual(Object.keys(s.controls).filter(k=>s.controls[k]),['dismiss']);
  assert.equal(s.controls.dismiss.label,'Dismiss');assert.deepEqual(s.controls.dismiss.bounds,{x:40*scale,y:1096*scale,width:640*scale,height:96*scale});
  assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(!s.bumbleWheelKey);assert.ok(!s.bumblePhotoViewerKey);
 }
});
test('Bumble bio promotion rejects changed copy, mixed promotions and ambiguous dismissal choices',()=>{
 for(const source of [
  xml.replace('Adding a bio leads to better conversations','Complete your profile to continue'),
  xml.replace('Add a few lines about who you are right now.','It’s time to ID Verify!'),
  xml.replace('For example: what you’re into, where you are in life, and what you’re looking for','Enter private information to continue'),
  xml.replace('Men with bios see 73% better chats and exchange 2x more messages','Men with bios see more messages'),
  xml.replace('content-desc="Add a bio"','content-desc="Verify now"'),
  xml.replace('content-desc="Dismiss"','content-desc="Add a bio"'),
  xml.replace('content-desc="Dismiss"','content-desc=""'),
  xml.replace('content-desc="Close"','content-desc="Dismiss"'),
  xml.replace('content-desc="Add a bio"','content-desc="Dismiss"'),
 ])blocked(source);
});
test('Bumble bio promotion rejects editors, foreign overlays and changed control capabilities',()=>{
 for(const source of [
  xml.replace('package="com.bumble.app"','package="other.app"'),
  edit(20,tag=>tag.replace('android.widget.TextView','android.widget.EditText')),
  edit(17,tag=>tag.replace('android.widget.ScrollView','android.webkit.WebView')),
  edit(19,tag=>tag.replace('hint=""','hint="Message"')),
  edit(20,tag=>tag.replace('focused="false"','focused="true"')),
  edit(31,tag=>tag.replace('clickable="true"','clickable="false"')),
  edit(31,tag=>tag.replace('focusable="true"','focusable="false"')),
  edit(31,tag=>tag.replace('enabled="true"','enabled="false"')),
  edit(32,tag=>tag.replace('hint=""','hint="" editable="true"')),
  edit(32,tag=>tag.replace('hint=""','hint="" visible-to-user="false"')),
  edit(32,tag=>tag.replace('resource-id=""','resource-id="com.bumble.app:id/other_action"')),
  xml.replace('</hierarchy>','<node package="com.bumble.app" class="android.view.View" content-desc="Dismiss" clickable="true" bounds="[0,0][720,125]" /></hierarchy>'),
 ])blocked(source);
 assert.equal(read(xml,{foreground:'co.hinge.app'}).kind,'blocked');
});
test('Bumble bio dismissal remains isolated from the primary CTA, backdrop and content',()=>{
 for(const source of [
  xml.replaceAll('[40,1096][680,1192]','[40,976][680,1072]'),
  xml.replaceAll('[40,1096][680,1192]','[0,0][720,125]'),
  xml.replaceAll('[40,1096][680,1192]','[40,737][680,833]'),
  xml.replace('[40,1096][680,1192]','[40,1096][700,1192]'),
  xml.replace('[303,1096][417,1192]','[303,976][417,1072]'),
  xml.replace('[40,461][680,600]','[40,461][680,1072]'),
 ])blocked(source);
});
