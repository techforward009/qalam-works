"use client";
import {useLayoutEffect,useRef} from 'react';
import type {Editor} from '@tiptap/react';
import {Plugin,Selection,TextSelection} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {renderedLineBoxTop} from "../utils/textLineBoxes";
import {firstLineKey} from '../extensions/FirstLineLayout';
import {runAroundKey} from '../extensions/RunAroundLayout';
import {facingKey,facingArrowKey,createFacingArrowTracking,facingTextRect,facingTextLineTop,facingSlot,keepFacingInputPaint,adjacentVisualPosition,projectPoint,unprojectPoint,requestCanonicalFrame,cancelCanonicalFrame,pageProjection,setPageProjection,withCanonicalPages,withCanonicalHit,type PageProjection} from '../utils/facingPages';
const FACING_WIDGET_SELECTOR='[data-studio-empty-line-strut], [data-run-around-gap], [data-run-around-skip], [data-run-around-space]';
const nodePaint=(from:number,to:number,attrs:Record<string,string>)=>Decoration.node(from,to,attrs,{paint:JSON.stringify(attrs)});
const inlinePaint=(from:number,to:number,attrs:Record<string,string>)=>Decoration.inline(from,to,attrs,{paint:JSON.stringify(attrs),inclusiveStart:true,inclusiveEnd:true});
const paintSignature=(set:DecorationSet)=>JSON.stringify(set.find().map(d=>[d.from,d.to,d.spec.paint??d.spec.key]).sort((a,b)=>Number(a[0])-Number(b[0])||Number(a[1])-Number(b[1])||String(a[2]).localeCompare(String(b[2]))));
/** Real editor DOM is painted in rows; no second editor, cloned text, or saved
 * page nodes. Offset measurements and the original pagination remain linear. */
export function StudioFacingLayout({editor,geometry,zoom}:{editor:Editor|null;geometry:PageProjection|null;zoom:number}){
 const scheduleRef=useRef<()=>void>(()=>{});
 useLayoutEffect(()=>{
  if(!editor||!geometry)return;const root=editor.view.dom;
  editor.registerPlugin(createFacingArrowTracking());
  setPageProjection(root,geometry);root.setAttribute('data-studio-facing-editor','true');
  const original=editor.view.posAtCoords.bind(editor.view);
  editor.view.posAtCoords=point=>{
   const canonical=root.hasAttribute("data-studio-canonical-measure"),target=canonical?point:canonicalClientPointFor(point);
   return withCanonicalPages(root,()=>withCanonicalHit(root,()=>original(target)));
  };
  const canonicalClientPointFor=(point:{left:number;top:number})=>{
   // Calculate before entering the measurement scope.
   const rect=root.getBoundingClientRect(),scale=rect.width/geometry.width;
   const g=pageProjection(root)??geometry,p=unprojectPoint((point.left-rect.left)/scale,(point.top-rect.top)/scale,g);
   return {left:rect.left+p.x*scale,top:rect.top+p.y*scale};
  };
  editor.registerPlugin(new Plugin<DecorationSet>({
   key:facingKey,state:{
    init:(_,state)=>{const slot=facingSlot(0,geometry);return keepFacingInputPaint(DecorationSet.empty,DecorationSet.empty,state,state,{'data-facing-projected':'true',style:`position:relative;left:${slot.x}px;top:${slot.y}px`});},
    apply:(tr,old,previous,state)=>{
     const mapped=tr.getMeta(facingKey)??old.map(tr.mapping,tr.doc);
     const slot=facingSlot(0,pageProjection(root)??geometry);
     return keepFacingInputPaint(old,mapped,state,previous,{'data-facing-projected':'true',style:`position:relative;left:${slot.x}px;top:${slot.y}px`});
    }
   },
   props:{decorations:state=>facingKey.getState(state),handleKeyDown(view,event){
    if(!['ArrowUp','ArrowDown'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey)return false;
    const direction:1|-1=event.key==='ArrowDown'?1:-1,head=view.state.selection.$head;
    const target=withCanonicalPages(root,()=>{
     const rect=root.getBoundingClientRect(),scale=rect.width/geometry.width;
     const canvas=document.createElement('canvas').getContext('2d');
     const sample=(pos:number)=>{
      const c=view.coordsAtPos(pos),dom=view.domAtPos(pos).node,owner=(dom.nodeType===Node.TEXT_NODE?dom.parentElement:dom) as HTMLElement;
      const block=owner.closest<HTMLElement>('p,h1,h2,h3,h4,h5,h6')??root,style=getComputedStyle(block),leading=parseFloat(style.lineHeight)*scale;
      const step=Number.isFinite(leading)&&leading>0?leading:Math.max(12,c.bottom-c.top),text=facingTextRect(view,pos),bounds=block.getBoundingClientRect();
      const split=Math.floor((bounds.top-rect.top)/scale/(geometry.height+geometry.gap))!==Math.floor((bounds.bottom-rect.top)/scale/(geometry.height+geometry.gap));
      // Compare actual baselines inside a block split by floats. Anchoring every
      // line to the block top loses the space consumed by pagination gaps.
      let line=renderedLineBoxTop(owner,{top:c.top,height:c.bottom-c.top},step,scale);
      if(split&&text&&canvas){const leaf=view.nodeDOM(view.state.doc.resolve(pos).nodeAfter?.isText?pos:Math.max(0,pos-1)),fontOwner=leaf?.nodeType===Node.TEXT_NODE?leaf.parentElement:owner;canvas.font=getComputedStyle(fontOwner??owner).font;line=text.top+canvas.measureText('اM').fontBoundingBoxAscent*scale;}
      return {c,block,style,step,line,text,split};
     };
     const current=sample(head.pos),samples=new Map<number,ReturnType<typeof sample>>([[head.pos,current]]);
     const at=(pos:number)=>{let value=samples.get(pos);if(!value){value=sample(pos);samples.set(pos,value);}return value;};
     let depth=head.depth;while(depth>0&&!head.node(depth).isTextblock)depth--;
     let boundary=false;
     let fallback=depth?adjacentVisualPosition(head.start(depth),head.end(depth),head.pos,direction,pos=>at(pos).line,current.step/2):null;
     if(fallback===null){
      const edge=depth?(direction>0?head.after(depth):head.before(depth)):head.pos;
      const adjacent=Selection.findFrom(view.state.doc.resolve(edge),direction,true);
      boundary=!adjacent;fallback=adjacent?.head??(direction<0?Selection.atStart(view.state.doc):Selection.atEnd(view.state.doc)).head;
     }
     const next=at(fallback),bounds=next.block.getBoundingClientRect();
     const left=bounds.left+((parseFloat(next.style.paddingLeft)||0)+(parseFloat(next.style.borderLeftWidth)||0))*scale;
     const right=bounds.right-((parseFloat(next.style.paddingRight)||0)+(parseFloat(next.style.borderRightWidth)||0))*scale;
     // The raw bidi caret can lie beyond the text edge. Hit-test safely inside
     // the target content box, never on a guide or the adjacent paragraph.
     const inset=Math.max(2,2*scale),x=Math.max(left+inset,Math.min(right-inset,current.c.left));
     const g=pageProjection(root)??geometry,anchor=next.text??next.c,page=Math.max(0,Math.floor(((anchor.top+anchor.bottom)/2-rect.top)/scale/(g.height+g.gap))),y=next.split&&next.text?(next.text.top+next.text.bottom)/2:next.line+next.step/2,p=projectPoint((x-rect.left)/scale,(y-rect.top)/scale,g);
     const lineTop=(next.split&&next.text?facingTextLineTop(view,fallback,next.text,next.step/scale,scale):next.line)-rect.top;
     return {point:{left:rect.left+p.x*scale,top:rect.top+p.y*scale},lineTop:lineTop/scale,boundary,fallback,page,line:next.line,step:next.step,block:view.state.doc.resolve(fallback).start(),sample};
    });
    const hit=target.boundary?null:view.posAtCoords(target.point);
    let pos=hit?Selection.near(view.state.doc.resolve(hit.pos),direction).head:target.fallback;
    // A successful browser hit is not necessarily the adjacent line. Accept it
    // only in that exact block/line; otherwise use the measured document order.
    const valid=target.boundary||withCanonicalPages(root,()=>{
     const resolved=view.state.doc.resolve(pos);
     return resolved.parent.isTextblock&&resolved.start()===target.block&&Math.abs(target.sample(pos).line-target.line)<target.step/2;
    });
    if(!valid)pos=target.fallback;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,event.shiftKey?view.state.selection.anchor:pos,pos)).setMeta(facingArrowKey,{head:pos,page:target.page,lineTop:target.lineTop}));

    return true;
   }},
   view(view){let frame=0,strutFrame=0,dead=false,last='';
    type Bounds={top:number;bottom:number};
    let index:{pos:number;size:number;bounds:Bounds;node:typeof view.state.doc}[]=[],indexedDoc:typeof view.state.doc|null=null,layout='';
    let boundsByNode=new WeakMap<typeof view.state.doc,Bounds>();
    const schedule=()=>{if(!frame)frame=requestCanonicalFrame(root,()=>{frame=0;if(dead||root.closest("[data-studio-layout-suspended='true']"))return;
     const geometry=pageProjection(root);if(!geometry)return;
     const measuredDoc=view.state.doc;
     const decorations:Decoration[]=[],signature:string[]=[],visible=new Set<number>(),strutBlocks:HTMLElement[]=[];
     withCanonicalPages(root,()=>{
      const rect=root.getBoundingClientRect(),scale=rect.width/geometry.width,stride=geometry.height+geometry.gap,runs=firstLineKey.getState(view.state)?.runs??[];
      const pageAt=(pos:number)=>{const c=view.coordsAtPos(pos);return Math.max(0,Math.min(geometry.count-1,Math.floor(((c.top+c.bottom)/2-rect.top)/scale/stride)));};
      const clip=root.closest('[data-studio-scroller]')!.getBoundingClientRect();
      for(let page=0;page<geometry.count;page++){const slot=facingSlot(page,geometry),top=rect.top+slot.y*scale;if(top+geometry.height*scale>=clip.top-100&&top<=clip.bottom+100)visible.add(page);}
      if(view.hasFocus())visible.add(pageAt(view.state.selection.head));
      const runAroundSig=runAroundKey.getState(view.state)?.signature??'';
      const layoutKey=`${geometry.width}:${geometry.height}:${geometry.count}:${runAroundSig}`;
      const rebuild=indexedDoc!==view.state.doc || layout!==layoutKey;
      if(rebuild){
       const previous=new Map(index.map(item=>[item.pos,item.bounds]));
       const all:typeof index=[];let flowChanged=false;
       view.state.doc.descendants((node,pos)=>{
        if(!node.isTextblock && !(node.isAtom&&!node.isInline))return;
        let bounds=layout===layoutKey&&!flowChanged?boundsByNode.get(node):undefined;
        if(!bounds){const element=view.nodeDOM(pos) as HTMLElement|null;if(!element)return false;
         const box=element.getBoundingClientRect();bounds={top:(box.top-rect.top)/scale,bottom:(box.bottom-rect.top)/scale};
         // A wrap/structural edit invalidates downstream cached offsets once.
         const old=previous.get(pos);if(old&&(Math.abs(old.top-bounds.top)>.5||Math.abs(old.bottom-bounds.bottom)>.5))flowChanged=true;
         boundsByNode.set(node,bounds);
        }
        all.push({pos,size:node.nodeSize,bounds,node});return false;
       });
       index=all;indexedDoc=view.state.doc;layout=layoutKey;
      }
      const near=new Set<number>();for(const page of visible)for(let p=Math.max(0,page-1);p<=Math.min(geometry.count-1,page+1);p++)near.add(p);
      const nearby=index.filter(item=>[...near].some(page=>item.bounds.bottom>=page*stride&&item.bounds.top<=(page+1)*stride));
      const ranges:{from:number;to:number}[]=[];for(const item of nearby){const previous=ranges[ranges.length-1];if(previous&&item.pos<=previous.to)previous.to=item.pos+item.size;else ranges.push({from:item.pos,to:item.pos+item.size});}
      const visited=new Set<number>();
      for(const range of ranges)view.state.doc.nodesBetween(range.from,range.to,(node,pos)=>{
       // Disjoint viewport ranges may revisit a containing quote/list. Skip its
       // own paint, but still descend to the later range's text blocks.
       if(visited.has(pos))return node.isTextblock||node.isAtom?false:undefined;visited.add(pos);
       if(node.type.name==='blockquote'){
        const element=view.nodeDOM(pos) as HTMLElement|null;
        if(element){const bounds=element.getBoundingClientRect(),style=getComputedStyle(element),border=parseFloat(style.borderInlineStartWidth)||3;
         for(const page of visible){const slot=facingSlot(page,geometry),start=Math.max((bounds.top-rect.top)/scale,page*stride),end=Math.min((bounds.bottom-rect.top)/scale,page*stride+geometry.height);if(end<=start)continue;
          const left=(bounds.left-rect.left)/scale+slot.x,top=start+slot.y-page*stride;
          decorations.push(Decoration.widget(pos+1,()=>{const bar=document.createElement('span');bar.setAttribute('data-facing-quote','');bar.setAttribute('aria-hidden','true');bar.style.cssText=`position:absolute;pointer-events:none;left:${left}px;top:${top}px;width:${border}px;height:${end-start}px;background:${style.getPropertyValue('--qalam-quote-border')||'#d97706'}`;return bar;},{ignoreSelection:true,key:`quote-${pos}-${page}-${top}-${end-start}`}));signature.push(`quote:${pos}:${page}:${top}:${end-start}`);
         }
        }
       }
       if(node.isAtom&&!node.isInline){
        const element=view.nodeDOM(pos) as HTMLElement|null;if(!element)return false;
        const box=element.getBoundingClientRect(),page=Math.max(0,Math.min(geometry.count-1,Math.floor((box.top-rect.top)/scale/stride)));
        if(visible.has(page)){const slot=facingSlot(page,geometry);decorations.push(nodePaint(pos,pos+node.nodeSize,{'data-facing-projected':'true',style:`position:relative;left:${slot.x}px;top:${slot.y-page*stride}px`}));signature.push(`atom:${pos}:${page}`);}return false;
       }
       if(!node.isTextblock)return;
       const block=view.nodeDOM(pos) as HTMLElement|null;if(!block)return false;
       const box=block.getBoundingClientRect();const cachedBounds=boundsByNode.get(node);if(cachedBounds){cachedBounds.top=(box.top-rect.top)/scale;cachedBounds.bottom=(box.bottom-rect.top)/scale;}const first=Math.floor((box.top-rect.top)/scale/stride),lastPage=Math.floor((box.bottom-rect.top)/scale/stride);
       const pages=[...visible].filter(page=>page>=first&&page<=lastPage).sort((a,b)=>a-b);
       if(!pages.length)return false;
       strutBlocks.push(block);
       const from=pos+1,end=from+node.content.size;
       // Move whole blocks whenever possible, retaining paragraph backgrounds,
       // borders and native hit boxes. Only a block spanning sheets needs runs.
       if(first===lastPage&&visible.has(first)){
        const slot=facingSlot(first,geometry);
        decorations.push(nodePaint(pos,pos+node.nodeSize,{'data-facing-projected':'true','data-facing-block':'true',style:`position:relative;left:${slot.x}px;top:${slot.y-first*stride}px`}));signature.push(`${pos}:block:${first}:${node.nodeSize}`);
        for(const run of runs)if(run.block===pos&&!run.empty&&run.to>run.from){
         decorations.push(inlinePaint(run.from,run.to,{'data-facing-projected':'true','data-studio-line-box-top':String(run.lineBoxTop??''),'data-studio-line-selection-offset':String(run.selectionOffset??0),style:`position:relative;left:0;top:${run.offset}px;--qalam-facing-ink-offset:${run.offset}px`}));signature.push(`ink:${run.from}:${run.to}:${run.offset}:${run.lineBoxTop}`);
        }
        return false;
       }
       if(from===end){const page=pageAt(from);if(!visible.has(page))return false;const slot=facingSlot(page,geometry);decorations.push(nodePaint(pos,pos+node.nodeSize,{'data-facing-projected':'true',style:`position:relative;left:${slot.x}px;top:${slot.y-page*stride}px`}));signature.push(`${pos}:empty:${page}`);return false;}
       for(const page of pages){
        let lo=from,hi=end;
        while(lo<hi){const mid=(lo+hi)>>>1;if(pageAt(mid)<page)lo=mid+1;else hi=mid;}
        const start=lo;if(start===end||pageAt(start)!==page)continue;
        lo=start+1;hi=end;
        while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(pageAt(mid-1)===page)lo=mid;else hi=mid-1;}
        const stop=Math.max(start+1,lo),slot=facingSlot(page,geometry),cuts=new Set([start,stop]);
        for(const run of runs)if(run.from<stop&&run.to>start){cuts.add(Math.max(start,run.from));cuts.add(Math.min(stop,run.to));}
        const points=[...cuts].sort((a,b)=>a-b);
        for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1],run=runs.find(r=>a>=r.from&&b<=r.to),offset=run?.offset??0;
         const attrs:Record<string,string>={'data-facing-projected':'true',style:`position:relative;left:${slot.x}px;top:${slot.y-page*stride+offset}px;--qalam-facing-ink-offset:${offset}px`};
         if(run){attrs['data-studio-line-box-top']=String(run.lineBoxTop??'');attrs['data-studio-line-selection-offset']=String(run.selectionOffset??0);}
         decorations.push(inlinePaint(a,b,attrs));signature.push(`${a}:${b}:${page}:${offset}:${run?.lineBoxTop}:${run?.selectionOffset}`);
        }
       }
       return false;
      });

     });
     if(view.state.doc!==measuredDoc){schedule();return;}
     const next=signature.join('|');if(next!==last){last=next;const painted=DecorationSet.create(view.state.doc,decorations);if(paintSignature(painted)!==paintSignature(facingKey.getState(view.state)??DecorationSet.empty))view.dispatch(view.state.tr.setMeta(facingKey,painted).setMeta('addToHistory',false));}
     // Ordinary paragraphs have no strut/run-around widgets: avoid a second measuring pass.
     if(!strutBlocks.some(block=>block.querySelector(FACING_WIDGET_SELECTOR)))return;
     cancelCanonicalFrame(strutFrame);strutFrame=requestCanonicalFrame(root,()=>{
      if(dead)return;if(view.state.doc!==measuredDoc){schedule();return;}const g=pageProjection(root);if(!g)return;
      const changes:{strut:HTMLElement;x:number;y:number;project:boolean}[]=[];
      withCanonicalPages(root,()=>{
       const rect=root.getBoundingClientRect(),scale=rect.width/g.width,stride=g.height+g.gap,blocks=new Map<HTMLElement,{first:number;last:number}>();
       for(const strut of strutBlocks.flatMap(block=>[...block.querySelectorAll<HTMLElement>(FACING_WIDGET_SELECTOR)])){
        const block=strut.closest<HTMLElement>('p,h1,h2,h3,h4,h5,h6');if(!block)continue;
        let bounds=blocks.get(block);if(!bounds){const b=block.getBoundingClientRect();bounds={first:Math.floor((b.top-rect.top)/scale/stride),last:Math.floor((b.bottom-rect.top)/scale/stride)};blocks.set(block,bounds);}
        if(bounds.first===bounds.last){if(strut.hasAttribute('data-facing-projected'))changes.push({strut,x:0,y:0,project:false});continue;}
        const at=strut.getBoundingClientRect(),page=Math.max(0,Math.min(g.count-1,Math.floor((at.top-rect.top)/scale/stride)));if(!visible.has(page))continue;
        const slot=facingSlot(page,g);let x=slot.x,y=slot.y-page*stride;
        for(let parent=strut.parentElement;parent&&parent!==root;parent=parent.parentElement)if(parent.hasAttribute('data-facing-projected')){x-=parseFloat(parent.style.left)||0;y-=parseFloat(parent.style.top)||0;}
        if(Math.abs(x)<=.5&&Math.abs(y)<=.5){if(strut.hasAttribute('data-facing-projected'))changes.push({strut,x:0,y:0,project:false});}
        else changes.push({strut,x,y,project:true});
       }
      });
      // Widgets are view-owned and ignore DOM mutations. Read all geometry
      // before writing, avoiding a layout read/write loop on long hard-break runs.
      for(const {strut,x,y,project} of changes){if(project){strut.setAttribute('data-facing-projected','true');strut.style.position='relative';strut.style.left=`${x}px`;strut.style.top=`${y}px`;}else{strut.removeAttribute('data-facing-projected');strut.style.removeProperty('left');strut.style.removeProperty('top');strut.style.removeProperty('position');}}
     });
    });};
    scheduleRef.current=schedule;
    const scroller=root.closest('[data-studio-scroller]');scroller?.addEventListener('scroll',schedule,{passive:true});
    const invalidateLayout=()=>{indexedDoc=null;boundsByNode=new WeakMap();schedule();};
    const observer=new ResizeObserver(invalidateLayout);observer.observe(root);if(scroller)observer.observe(scroller);document.fonts.addEventListener('loadingdone',invalidateLayout);schedule();
    return {update:(view,previous)=>{if(view.state.doc!==previous.doc){schedule();}else if(view.state.selection.head!==previous.selection.head||firstLineKey.getState(view.state)?.runs!==firstLineKey.getState(previous)?.runs||runAroundKey.getState(view.state)?.signature!==runAroundKey.getState(previous)?.signature)schedule();},destroy(){dead=true;scheduleRef.current=()=>{};scroller?.removeEventListener('scroll',schedule);cancelCanonicalFrame(frame);cancelCanonicalFrame(strutFrame);observer.disconnect();document.fonts.removeEventListener('loadingdone',invalidateLayout);}};
   }
  }));
  return()=>{for(const strut of root.querySelectorAll<HTMLElement>(FACING_WIDGET_SELECTOR)){strut.removeAttribute('data-facing-projected');strut.style.removeProperty('left');strut.style.removeProperty('top');strut.style.removeProperty('position');}setPageProjection(root,null);root.removeAttribute('data-studio-facing-editor');if(!editor.isDestroyed){editor.view.posAtCoords=original;editor.unregisterPlugin(facingKey);editor.unregisterPlugin(facingArrowKey);}};
 },[editor,geometry?.width,geometry?.height,geometry?.gap]);
 useLayoutEffect(()=>{if(editor&&geometry){setPageProjection(editor.view.dom,geometry);scheduleRef.current();}},[editor,geometry?.width,geometry?.height,geometry?.gap,geometry?.count,zoom]);
 return null;
}
