// Compare finishes on the same four observed edges. This story does not change the shipped chart.
import type { Meta, StoryObj } from '@storybook/react-vite';
import {BandTooltip} from '@dipper/charts';
import { useId, useState, type ReactNode } from 'react';

const stages = ['First basket','Second basket','Third basket'];
const xs = [120,354,588] as const;
const nodes = [
  {name:'Blue',stage:0,y:46,n:30,color:1}, {name:'Cream',stage:0,y:154,n:20,color:2},
  {name:'Rust',stage:1,y:68,n:50,color:6},
  {name:'Gold',stage:2,y:46,n:18,color:8}, {name:'Green',stage:2,y:130,n:32,color:3},
] as const;
const edges = [{a:0,b:2,offsetA:0,offsetB:0,n:30},{a:1,b:2,offsetA:0,offsetB:30,n:20},{a:2,b:3,offsetA:0,offsetB:0,n:18},{a:2,b:4,offsetA:18,offsetB:0,n:32}] as const;
const color=(slot:number)=>`var(--chart-${String(slot)})`;
function BasketPaths({gradient}:{gradient:boolean}):ReactNode {
  const id=useId(); const [hover,setHover]=useState<{i:number;path:SVGPathElement}>();const [focus,setFocus]=useState<typeof hover>();const selection=hover??focus;const active=selection?.i;
  const selected=active===undefined?undefined:edges[active];
  return <section className="max-w-3xl rounded-card bg-card p-5 text-fg shadow-card"><h2 className="text-base font-semibold">Blanket colors across baskets</h2><div className="relative mt-3"><svg viewBox="0 0 710 230" className="block w-full" aria-label="Observed color pairs between adjacent baskets">
  {stages.map((s,i)=><text key={s} x={xs[i]} y={17} textAnchor="middle" className="fill-current text-xs font-medium text-fg-2">{s}</text>)}
  {edges.map(({a,b,offsetA,offsetB,n},i)=>{const from=nodes[a],to=nodes[b];const x=xs[from.stage]+4,end=xs[to.stage]-4,mid=(x+end)/2,y=from.y+offsetA*2,ey=to.y+offsetB*2,h=n*2;const gid=`${id}-${String(i)}`;const description=`${stages[from.stage]??''} ${from.name} → ${stages[to.stage]??''} ${to.name}: ${String(n)} color pairs`;return <g key={gid}><defs><linearGradient id={gid}><stop stopColor={color(from.color)}/><stop offset="1" stopColor={color(gradient?to.color:from.color)}/></linearGradient></defs><path role="img" tabIndex={0} aria-label={description} d={`M${String(x)} ${String(y)} C${String(mid)} ${String(y)} ${String(mid)} ${String(ey)} ${String(end)} ${String(ey)} v${String(h)} C${String(mid)} ${String(ey+h)} ${String(mid)} ${String(y+h)} ${String(x)} ${String(y+h)} Z`} fill={`url(#${gid})`} opacity={active===undefined?0.43:active===i?0.78:0.19} className="motion-safe:transition-opacity" onPointerEnter={e=>{setHover({i,path:e.currentTarget});}} onPointerLeave={()=>{setHover(undefined);}} onFocus={e=>{setFocus({i,path:e.currentTarget});}} onBlur={()=>{setFocus(undefined);}}/></g>;})}
  {nodes.map(node=><g key={`${String(node.stage)}${node.name}`} pointerEvents="none"><rect x={xs[node.stage]-4} y={node.y} width={8} height={2*node.n} rx={3} fill={color(node.color)}/><text x={xs[node.stage]+(node.stage===0?-12:12)} y={node.y+node.n} dy="0.35em" textAnchor={node.stage===0?'end':'start'} className="fill-current text-xs font-medium" stroke="var(--color-card)" strokeWidth={3} paintOrder="stroke">{node.name}</text></g>)}
  </svg>{selected&&selection&&<BandTooltip path={selection.path} fromStage={stages[nodes[selected.a].stage]??''} from={nodes[selected.a].name} toStage={stages[nodes[selected.b].stage]??''} to={nodes[selected.b].name} unit="color pairs" count={selected.n}/>}</div></section>;
}
const meta={title:'Prototypes/Sankey finish',component:BasketPaths} satisfies Meta<typeof BasketPaths>;export default meta;
type Story=StoryObj<typeof meta>;export const Blended:Story={args:{gradient:true}};export const SourceColor:Story={args:{gradient:false}};
