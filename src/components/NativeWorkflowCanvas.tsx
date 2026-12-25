import { useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { Minus, Plus, RotateCcw, Trash2, Undo2, Redo2 } from 'lucide-react';

type WorkflowNode={id:string;type:string;label?:string;inputs:Record<string,unknown>;metadata?:Record<string,unknown>;status?:string;executable?:boolean};
type WorkflowEdge={id:string;from:{node:string;port:string};to:{node:string;port:string}};
type CatalogNode={type:string;category:string;title:string;inputs?:Record<string,{type?:string;required?:boolean}>;outputs?:string[];outputTypes?:Record<string,string>};
type Position={x:number;y:number};
type DragState={kind:'node';nodeIds:string[];startX:number;startY:number;origins:Record<string,Position>}|{kind:'pan';startX:number;startY:number;origin:Position}|{kind:'select';start:Position;current:Position;additive:boolean}|null;
const width=248;
const nodeHeight=(spec?:CatalogNode)=>92+Math.max(Object.keys(spec?.inputs||{}).length,spec?.outputs?.length||1)*20;
const positionOf=(node:WorkflowNode,index:number):Position=>{
 const value=node.metadata?.position as Partial<Position>|undefined;
 return {x:Number.isFinite(value?.x)?Number(value?.x):72+(index%3)*330,y:Number.isFinite(value?.y)?Number(value?.y):72+Math.floor(index/3)*230};
};
export default function NativeWorkflowCanvas({nodes,edges,catalog,selectedNodeId,selectedNodeIds,onSelectNode,onMoveNodes,onConnect,onDeleteNode,onDeleteNodes,onRemoveEdge,onAutoLayout,onSelectNodes,onUndo,onRedo,canUndo,canRedo}:{nodes:WorkflowNode[];edges:WorkflowEdge[];catalog:CatalogNode[];selectedNodeId:string;selectedNodeIds:string[];onSelectNode:(id:string,additive?:boolean)=>void;onSelectNodes:(ids:string[],additive:boolean)=>void;onMoveNodes:(positions:Record<string,Position>)=>void;onConnect:(from:WorkflowEdge['from'],to:WorkflowEdge['to'])=>void;onDeleteNode:(id:string)=>void;onDeleteNodes:(ids:string[])=>void;onRemoveEdge:(id:string)=>void;onAutoLayout:()=>void;onUndo:()=>void;onRedo:()=>void;canUndo:boolean;canRedo:boolean}){
 const [zoom,setZoom]=useState(1),[pan,setPan]=useState<Position>({x:0,y:0}),[pending,setPending]=useState<{node:string;port:string}|null>(null),[wireDrag,setWireDrag]=useState<{from:{node:string;port:string};cursor:Position}|null>(null),[marquee,setMarquee]=useState<{start:Position;current:Position}|null>(null);
 const drag=useRef<DragState>(null),root=useRef<HTMLDivElement>(null);
 const specs=new Map<string,CatalogNode>(catalog.map(item=>[item.type,item] as const));
 const nodeIndex=new Map<string,number>(nodes.map((node,index)=>[node.id,index] as const));
 const nodeById=new Map<string,WorkflowNode>(nodes.map(node=>[node.id,node] as const));
 const ports=(node:WorkflowNode,direction:'input'|'output')=>{
  const spec=specs.get(node.type);
  if(direction==='input'){
   const names=Object.keys(spec?.inputs||{});
   if(node.type==='core.output'&&!names.length)return ['value'];
   return names;
  }
  return spec?.outputs?.length?spec.outputs:['value'];
 };
 const portPoint=(node:WorkflowNode,port:string,direction:'input'|'output')=>{
  const index=nodeIndex.get(node.id)||0,pos=positionOf(node,index),names=ports(node,direction),portIndex=Math.max(0,names.indexOf(port));
  return {x:direction==='output'?pos.x+width:pos.x,y:pos.y+72+portIndex*20};
 };
 const beginNodeDrag=(event:ReactPointerEvent<HTMLElement>,node:WorkflowNode)=>{
  if((event.target as HTMLElement).closest('button'))return;
  event.stopPropagation();event.preventDefault();
  const additive=event.shiftKey||event.ctrlKey||event.metaKey;
  onSelectNode(node.id,additive);
  const movingIds=additive?(selectedNodeIds.includes(node.id)?[node.id]:[...selectedNodeIds,node.id]):(selectedNodeIds.includes(node.id)?selectedNodeIds:[node.id]);
  const origins=Object.fromEntries(movingIds.map(id=>{const item=nodeById.get(id)!;return [id,positionOf(item,nodeIndex.get(id)||0)];}));
  drag.current={kind:'node',nodeIds:movingIds,startX:event.clientX,startY:event.clientY,origins};
  root.current?.setPointerCapture(event.pointerId);
 };
 const worldPoint=(event:ReactPointerEvent<HTMLDivElement>)=>{const rect=root.current?.getBoundingClientRect();return rect?{x:(event.clientX-rect.left-pan.x)/zoom,y:(event.clientY-rect.top-pan.y)/zoom}:{x:0,y:0};};
 const beginPan=(event:ReactPointerEvent<HTMLDivElement>)=>{
  const target=event.target as HTMLElement;
  if(target.closest('button')||target.closest('.native-graph-node'))return;
  if(event.shiftKey){const point=worldPoint(event);drag.current={kind:'select',start:point,current:point,additive:true};setMarquee({start:point,current:point});}
  else drag.current={kind:'pan',startX:event.clientX,startY:event.clientY,origin:pan};
  root.current?.setPointerCapture(event.pointerId);
 };
 const movePointer=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(wireDrag&&root.current){const point=worldPoint(event);setWireDrag(old=>old?{...old,cursor:point}:null);return;}
  const state=drag.current;if(!state)return;
  if(state.kind==='select'){const current=worldPoint(event);drag.current={...state,current};setMarquee({start:state.start,current});return;}
  const dx=event.clientX-state.startX,dy=event.clientY-state.startY;
  if(state.kind==='pan')setPan({x:state.origin.x+dx,y:state.origin.y+dy});
  else if(state.kind==='node')onMoveNodes(Object.fromEntries(state.nodeIds.map(id=>{const origin=state.origins[id];return [id,{x:Math.max(12,origin.x+dx/zoom),y:Math.max(12,origin.y+dy/zoom)}];})));
 };
 const endPointer=(event:ReactPointerEvent<HTMLDivElement>)=>{
  if(wireDrag){const target=(document.elementFromPoint(event.clientX,event.clientY) as HTMLElement|null)?.closest('.native-graph-port.input') as HTMLElement|null;const node=target?.dataset.nodeId,port=target?.dataset.portName;if(node&&port&&node!==wireDrag.from.node)onConnect(wireDrag.from,{node,port});setWireDrag(null);setPending(null);}
  const state=drag.current;
  if(state?.kind==='select'){const left=Math.min(state.start.x,state.current.x),top=Math.min(state.start.y,state.current.y),right=Math.max(state.start.x,state.current.x),bottom=Math.max(state.start.y,state.current.y);const ids=nodes.filter((node,index)=>{const pos=positionOf(node,index),height=nodeHeight(specs.get(node.type));return pos.x<=right&&pos.x+width>=left&&pos.y<=bottom&&pos.y+height>=top;}).map(node=>node.id);onSelectNodes(ids,state.additive);setMarquee(null);}
  drag.current=null;
  if(root.current?.hasPointerCapture(event.pointerId))root.current.releasePointerCapture(event.pointerId);
 };
 const wheel=(event:ReactWheelEvent<HTMLDivElement>)=>{
  event.preventDefault();setZoom(value=>Math.max(.45,Math.min(1.7,Number((value+(event.deltaY<0?.08:-.08)).toFixed(2)))));
 };
 const beginWireDrag=(event:ReactPointerEvent<HTMLButtonElement>,node:WorkflowNode,port:string)=>{event.stopPropagation();event.preventDefault();onSelectNode(node.id);const rect=root.current?.getBoundingClientRect();if(!rect)return;setPending({node:node.id,port});setWireDrag({from:{node:node.id,port},cursor:{x:(event.clientX-rect.left-pan.x)/zoom,y:(event.clientY-rect.top-pan.y)/zoom}});root.current?.setPointerCapture(event.pointerId);};
 const connectPort=(node:WorkflowNode,port:string,direction:'input'|'output')=>{
  onSelectNode(node.id);
  if(direction==='output'){setPending({node:node.id,port});return;}
  if(pending&&pending.node!==node.id){onConnect({node:pending.node,port:pending.port},{node:node.id,port});setPending(null);}
 };
 return <div ref={root} className="native-graph-canvas" onPointerDown={beginPan} onPointerMove={movePointer} onPointerUp={endPointer} onPointerCancel={endPointer} onWheel={wheel}>
  <div className="native-graph-toolbar">
   <button type="button" aria-label="Diminuir zoom" onClick={()=>setZoom(value=>Math.max(.45,Number((value-.1).toFixed(2))))}><Minus size={14}/></button>
   <span>{Math.round(zoom*100)}%</span>
   <button type="button" aria-label="Aumentar zoom" onClick={()=>setZoom(value=>Math.min(1.7,Number((value+.1).toFixed(2))))}><Plus size={14}/></button>
   <button type="button" aria-label="Desfazer" title="Desfazer (Ctrl/Cmd+Z)" disabled={!canUndo} onClick={onUndo}><Undo2 size={14}/></button><button type="button" aria-label="Refazer" title="Refazer (Ctrl/Cmd+Shift+Z)" disabled={!canRedo} onClick={onRedo}><Redo2 size={14}/></button><button type="button" aria-label="Redefinir visualização" onClick={()=>{setZoom(1);setPan({x:0,y:0});}}><RotateCcw size={14}/></button><button type="button" aria-label="Organizar nós automaticamente" onClick={()=>{onAutoLayout();setPan({x:0,y:0});setZoom(1);}}>Organizar</button><button type="button" aria-label="Excluir nós selecionados" disabled={!selectedNodeIds.length} onClick={()=>onDeleteNodes(selectedNodeIds)}><Trash2 size={14}/></button>
  </div>
  <div className="native-graph-viewport" style={{transform:'translate('+pan.x+'px,'+pan.y+'px) scale('+zoom+')'}}>
   {marquee&&<div className="native-graph-marquee" style={{position:'absolute',left:Math.min(marquee.start.x,marquee.current.x),top:Math.min(marquee.start.y,marquee.current.y),width:Math.abs(marquee.current.x-marquee.start.x),height:Math.abs(marquee.current.y-marquee.start.y),border:'1px solid var(--accent-color, #6b8afd)',background:'rgba(107,138,253,.14)',pointerEvents:'none',zIndex:100}}/>}
   <svg className="native-graph-wires" width="1800" height="1200" viewBox="0 0 1800 1200" aria-label="Conexões do grafo">
    <defs><marker id="native-graph-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="currentColor"/></marker></defs>
    {wireDrag&&(()=>{const source=nodeById.get(wireDrag.from.node);if(!source)return null;const a=portPoint(source,wireDrag.from.port,'output'),b=wireDrag.cursor,curve=Math.max(70,Math.abs(b.x-a.x)*.45);return <path d={'M '+a.x+' '+a.y+' C '+(a.x+curve)+' '+a.y+', '+(b.x-curve)+' '+b.y+', '+b.x+' '+b.y} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="7 5" opacity=".85" pointerEvents="none"/>;})()}
    {edges.map(edge=>{
     const from=nodeById.get(edge.from.node),to=nodeById.get(edge.to.node);if(!from||!to)return null;
     const a=portPoint(from,edge.from.port,'output'),b=portPoint(to,edge.to.port,'input'),curve=Math.max(70,Math.abs(b.x-a.x)*.45);
     return <g key={edge.id}><path d={'M '+a.x+' '+a.y+' C '+(a.x+curve)+' '+a.y+', '+(b.x-curve)+' '+b.y+', '+b.x+' '+b.y} fill="none" stroke="currentColor" strokeWidth="2.4" opacity=".62" markerEnd="url(#native-graph-arrow)" pointerEvents="stroke" onDoubleClick={()=>onRemoveEdge(edge.id)}><title>Duplo clique para remover esta conexão</title></path><circle cx={(a.x+b.x)/2} cy={(a.y+b.y)/2} r="4" fill="currentColor" opacity=".45"/></g>;
    })}
   </svg>
   {nodes.map((node,index)=>{
    const spec=specs.get(node.type),pos=positionOf(node,index),inputs=ports(node,'input'),outputs=ports(node,'output'),height=nodeHeight(spec);
    return <article key={node.id} className={'native-graph-node '+(selectedNodeIds.includes(node.id)||selectedNodeId===node.id?'selected':'')+(node.executable===false?' unsupported':'')} style={{left:pos.x,top:pos.y,width,height}} onPointerDown={event=>beginNodeDrag(event,node)} onClick={event=>event.stopPropagation()}>
     <header><span className="native-graph-node-index">{index+1}</span><strong>{node.label||spec?.title||node.type}</strong><button type="button" aria-label="Remover nó" onClick={event=>{event.stopPropagation();onDeleteNode(node.id);}}><Trash2 size={13}/></button></header>
     <small className="native-graph-node-type">{node.type}</small>
     <small className="native-graph-node-status">{node.executable===false?'Importado · adaptador pendente':node.status==='running'?'Executando':'Nó nativo'}</small>
     {inputs.map((port,i)=><button type="button" key={'in-'+port} className="native-graph-port input" data-node-id={node.id} data-port-name={port} style={{top:70+i*20}} title={'Entrada '+port} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();connectPort(node,port,'input');}}><i/>{port}</button>)}
     {outputs.map((port,i)=><button type="button" key={'out-'+port} className={'native-graph-port output '+(pending?.node===node.id&&pending.port===port?'pending':'')} style={{top:70+i*20}} title={'Arraste até uma entrada para conectar'} onPointerDown={event=>{event.stopPropagation();beginWireDrag(event,node,port);}} onClick={event=>{event.stopPropagation();connectPort(node,port,'output');}}>{port}<i/></button>)}
    </article>;
   })}
  </div>
  <div className="native-graph-help">{pending?'Saída selecionada: '+pending.node.slice(0,8)+'.'+pending.port+' — clique em uma entrada para conectar.':'Shift/Ctrl/Cmd + clique seleciona vários nós; Shift + arraste o fundo cria uma seleção retangular; Ctrl/Cmd+Z desfaz e Ctrl/Cmd+Shift+Z refaz; arraste qualquer nó selecionado para mover o grupo. Arraste o fundo para mover o grafo; use a roda para zoom. Arraste uma saída até uma entrada. Use Organizar para distribuir os nós.'}</div>
 </div>;
}
