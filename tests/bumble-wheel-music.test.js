'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {readScreen}=require('../desktop/mobile-screen.cjs');
const frame=fs.readFileSync(path.join(__dirname,'fixtures/mobile/bumble-people-wheel-opaque-section.xml'),'utf8');
const music='com.bumble.app:id/encountersGridItem_detailsSpotifyContainer';
const view='android.view.View',text='android.widget.TextView',compose='androidx.compose.ui.platform.ComposeView';
const viewport='[16,176][704,1099]',outer='[16,166][704,1105]',inner='[40,166][680,1105]';
// Only replace the front list. The queued profile and its spacers must remain inaccessible.
function replaceMusicList(){
 const stack=[];
 for(const match of frame.matchAll(/<\/?node\b[^>]*>/g)){
  const tag=match[0];
  if(tag.startsWith('</')){
   const node=stack.pop();
   if(node.music)return body=>frame.slice(0,node.start)+body+frame.slice(match.index);
  }else{
   if(tag.includes('resource-id="'+music+'"')){
    assert.match(stack.at(-1).tag,/id\/encountersGridProfile_list"/);
    stack.at(-1).music=true;
   }
   if(!tag.endsWith('/>'))stack.push({tag,start:match.index+tag.length});
  }
 }
 assert.fail('Expected the front list to contain the music section');
}
const build=replaceMusicList();
const node=(type,bounds,{id='',label='',description='',body=''}={})=>
 `<node package="com.bumble.app" class="${type}" resource-id="${id}" bounds="${bounds}" text="${label}" content-desc="${description}" hint="" enabled="true" clickable="false" focusable="false" focused="false" selected="false" scrollable="false" long-clickable="false" checkable="false" checked="false" password="false"${body?'>'+body+'</node>':'/>'}`;
const box=(x,y,w,h)=>`[${x},${y}][${x+w},${y+h}]`;
const tile=(x,y)=>node(view,box(x,y,260,78),{body:
 node(view,box(x+2,y+2,74,74))+node(text,box(x+84,y+20,152,39),{label:'Example artist'})});
const tiles=Array.from({length:9},(_,j)=>[tile(72,243+94*j),...(j===7?[tile(340,243+94*j)]:[])]).flat();
const icon=node(view,'[72,189][104,221]'),heading=node(text,'[120,182][490,227]',{label:'Example heading'});
const decoration=node(view,inner,{description:'Example decoration'});
const panel=node(compose,viewport,{id:music,body:node(view,outer,{body:node(view,inner,{body:
 decoration+node(view,inner,{body:icon+heading+tiles.join('')})})})});
const read=(xml,options={})=>readScreen(xml,{platform:'bumble',foreground:'com.bumble.app',...options});
function noWheel(xml,variant){
 const result=read(xml);
 assert.ok(!result.bumbleWheelPoint,variant);assert.ok(!result.bumbleWheelKey,variant);
}
test('a full, doubly clipped music panel exposes only the blank left gutter for wheel navigation',()=>{
 const xml=build(panel),key=read(frame).bumbleWheelKey;
 for(const content of [xml,xml.replaceAll('Example','Other')])for(const photoIdentity of [undefined,'0123456789abcdef']){
  const s=read(content,{photoIdentity});
  assert.equal(s.kind,'profile');assert.equal(s.actionStrategy,'footer');
  assert.equal(s.identity,null);assert.equal(s.name,'');assert.equal(s.profileDiscriminator,null);
  assert.deepEqual(s.photos,[]);assert.deepEqual(s.prompts,[]);assert.ok(Object.values(s.controls).every(v=>!v));
  assert.deepEqual(s.bumbleWheelPoint,{x:28,y:638});assert.equal(s.bumbleWheelKey,key);
  assert.match(s.bumbleWheelKey,/^[a-f0-9]{64}$/);
 }
});
test('music navigation requires the owned People list and passive noninteractive children',()=>{
 const xml=build(panel),cell=tiles[0];
 for(const flag of ['clickable','focusable','focused','selected','long-clickable','scrollable','password','checked','checkable']){
  const mutated=cell.replace(flag+'="false"',flag+'="true"');
  assert.notEqual(mutated,cell);noWheel(build(panel.replace(cell,mutated)),flag);
 }
 for(const [from,to] of [
  ['enabled="true"','enabled="false"'],['hint=""','hint="Message"'],['hint=""','editable="true"'],
  ['resource-id=""','resource-id="com.bumble.app:id/other"'],['com.bumble.app','other.app'],
  [view,'android.widget.Button'],[text,'android.widget.EditText'],[text,view],
  ['text="Example artist"','text=""'],['content-desc=""','content-desc="Open"']
 ]){
  const mutated=cell.replace(from,to);assert.notEqual(mutated,cell);noWheel(build(panel.replace(cell,mutated)),to);
 }
 for(const [label,bad] of [
  ['unselected People tab',xml.replace('selected="true"','selected="false"')],
  ['unverified front card',xml.replace('bounds="[0,160][720,1115]" drawing-order="2"','bounds="[0,160][720,1115]" drawing-order="1"')],
  ['disabled list scrolling',xml.replace(/encountersGridProfile_list[^>]+/,tag=>tag.replace('scrollable="true"','scrollable="false"'))],
  ['overlay',xml.replace('</hierarchy>',node(view,'[16,610][40,665]',{description:'Overlay'})+'</hierarchy>')]
 ]){
  assert.notEqual(bad,xml,label);noWheel(bad,label);
 }
 const wrongApp=read(xml,{foreground:'co.hinge.app'});
 assert.ok(!wrongApp.bumbleWheelPoint);assert.ok(!wrongApp.bumbleWheelKey);
});
test('the gutter is unavailable with unverified clipping, inset geometry, tile structure or overlaps',()=>{
 for(const [i,bad] of [
  panel.replace(music,'com.bumble.app:id/encountersGridItem_otherSection'),
  panel.replace(viewport,'[16,177][704,1099]'),panel.replace(viewport,'[16,176][704,1098]'),
  ...['[16,176][704,1105]','[16,166][704,1099]',viewport].map(b=>panel.replace(outer,b).replaceAll(inner,b.replace('[16,','[40,').replace('[704,','[680,'))),
  ...['[35,166][685,1105]','[40,166][671,1105]','[40,167][680,1105]'].map(b=>panel.replaceAll(inner,b)),
  panel.replace(decoration,''),panel.replace(decoration,decoration.replace('Example decoration','')),
  panel.replace(icon,''),panel.replace(icon+heading,heading+icon),panel.replace(heading,heading.replace(text,view)),
  panel.replace(tiles[0],''),panel.replace(tiles[0],tiles[0]+tiles[0]),
  panel.replace(tiles[0],tile(72,260)),panel.replace(tiles[8],tile(330,901)),
  panel.replace(tiles[0],tile(30,243)),panel.replace(tiles[9],tile(72,1026)),
  panel.replace('[74,245][148,319]','[74,245][160,319]'),
  panel.replace('[156,263][308,302]','[156,263][337,302]'),
  panel.replace('[156,263][308,302]','[0,0][0,0]'),
  panel.replace('[74,245][148,319]','malformed')
 ].entries()){
  assert.notEqual(bad,panel);noWheel(build(bad),'invalid music geometry or structure '+i);
 }
});
