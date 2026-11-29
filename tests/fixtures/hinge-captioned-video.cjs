'use strict';
// Synthetic Discover geometry: a caption and a native video share one card.
// The right-edge Like belongs to the caption card, outside the video body.
const node=(id,kind,box,children='',attrs='')=>`<node resource-id="${id}" package="co.hinge.app" class="${kind}" text="" enabled="true" clickable="false" scrollable="false" long-clickable="false" focusable="false" focused="false" checkable="false" selected="false" password="false" bounds="${box}" ${attrs}>${children}</node>`;
const view=(id,box,children='',attrs='')=>node(id,'android.view.View',box,children,attrs);
const button=(id,box,label)=>node(id,'android.widget.Button',box,'',`content-desc="${label}"`).replace('clickable="false"','clickable="true"');
function captionedVideo(){
 const image='[40,455][680,1095]',card='[40,351][680,1095]',player='[40,207][680,1280]';
 const media=view('caption-video',image,'','content-desc="Example&apos;s video"');
 const native=node('caption-player','rol',player,
  node('caption-frame','android.widget.FrameLayout',player,node('caption-texture','android.view.TextureView',player)));
 const body=view('caption-body',image,media+native);
 const title=view('caption-backdrop','[40,351][680,455]')+
  view('caption-title','[88,383][605,423]','','content-desc="An example weekend"');
 const unmute=view('caption-audio','[72,463][648,559]',button('caption-unmute','[48,463][144,559]','Unmute video'));
 const like=view('caption-controls','[544,959][680,1095]',
  view('caption-button-wrapper','[544,959][680,1095]',button('caption-like','[564,979][660,1075]','Like video prompt')));
 const content=view('caption-outer',card,view('caption-card',card,title+body+unmute+like));
 const owner=view('caption-viewport','[0,351][720,1112]',content).replace('scrollable="false"','scrollable="true"');
 const discover=view('caption-discover','[0,1112][144,1232]','','content-desc="Discover"').replace('selected="false"','selected="true"');
 const skip=button('caption-skip','[40,948][164,1072]','Skip Example');
 return '<hierarchy>'+node('caption-root','android.widget.FrameLayout','[0,0][720,1280]',owner+discover+skip)+'</hierarchy>';
}
module.exports={captionedVideo};
