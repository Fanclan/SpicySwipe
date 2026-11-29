'use strict';
// Anonymous native poll: each answer is an interactive row. Only the card's
// passive side gutter can receive a wheel event; answer labels measure motion.
const node=(id,kind,box,children='',attrs='')=>`<node resource-id="${id}" package="co.hinge.app" class="${kind}" text="" enabled="true" clickable="false" scrollable="false" long-clickable="false" focusable="false" focused="false" checkable="false" checked="false" selected="false" password="false" bounds="${box}" ${attrs}>${children}</node>`;
const view=(id,box,children='',attrs='')=>node(id,'android.view.View',box,children,attrs);
function nativeOptionPoll({offset=0,nextPhoto=false,extra=''}={}){
 const rect=(x,y,right,bottom)=>`[${x},${Math.max(137,y-offset)}][${right},${Math.min(1112,bottom-offset)}]`;
 const outer=`[40,${Math.max(89,244-offset)}][680,${Math.min(1112,1054-offset)}]`;
 const body=rect(40,244,680,1054),group=rect(88,472,632,1006);
 const title=424-offset>137?view('native-poll-heading',rect(88,384,530,424),'','content-desc="Prompt: Pick an example weekend" drawing-order="1"'):'';
 const option=(index,text)=>{
  const y=472+index*186,bottom=y+162,box=rect(88,y,632,bottom);
  if(bottom-offset<=137||y-offset>=1112)return '';
  const label=view('native-option-'+index,box,'',`content-desc="Option: ${text}" drawing-order="0"`);
  const textTop=y+(index?32:64),textBottom=textTop+(index?98:34);
  const decoration=textBottom-offset>137&&textTop-offset<1112?view('native-option-text-'+index,rect(120,textTop,496,textBottom),'','drawing-order="1"'):'';
  const glyph=y+109-offset>137&&y+53-offset<1112?view('native-option-glyph-'+index,rect(544,y+53,600,y+109),'','drawing-order="2"'):'';
  const button=node('native-option-button-'+index,'android.widget.Button',box,'','drawing-order="3"');
  return view('native-option-row-'+index,box,label+decoration+glyph+button,`drawing-order="${index}"`)
   .replace('clickable="false"','clickable="true"').replace('focusable="false"','focusable="true"');
 };
 const choices=option(0,'Example one')+option(1,'Example two')+option(2,'Example three');
 const content=view('native-poll-card',outer,view('native-poll-body',body,
  view('native-poll-backdrop',outer,'','drawing-order="0"')+title+
  view('native-poll-options',group,choices,'drawing-order="2"')));
 const photo=nextPhoto?view('native-next-photo-card',rect(40,1094,680,1734),
  node('native-next-photo','android.widget.ImageView',rect(40,1094,680,1734),'','content-desc="Example&apos;s photo"')):'';
 const owner=view('native-poll-viewport','[0,137][720,1112]',content+photo).replace('scrollable="false"','scrollable="true"');
 const discover=view('native-poll-discover','[0,1112][144,1232]','','content-desc="Discover"').replace('selected="false"','selected="true"');
 const skip=node('native-poll-skip','android.widget.Button','[40,948][164,1072]','','content-desc="Skip Example"').replace('clickable="false"','clickable="true"');
 const front=node('native-poll-front','android.widget.FrameLayout','[0,0][720,1280]',owner+discover+skip+extra,'drawing-order="3"');
 const behind=node('native-poll-behind','android.view.ViewGroup','[0,0][720,1280]',view('native-poll-background','[0,0][720,1280]'),'drawing-order="2"');
 return '<hierarchy>'+node('native-poll-root','android.view.ViewGroup','[0,0][720,1280]',front+behind)+'</hierarchy>';
}
module.exports={nativeOptionPoll};
