"use strict";
/* 図と断片の一覧を描く。何を選んでいるかは拡張側が決め、ここでは押されたものを知らせるだけ */
const vscode=acquireVsCodeApi();
const TYPES="型",TOP_MARGIN=30,ROW=46,LABEL_UP=9,LOOP=30,BAR=10,WIDE=13.5,NARROW=7.6;
let shown;

const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const inline=s=>esc(s).replace(/`([^`\n]+)`/g,"<code>$1</code>");

/* ---- 図 ---- */
const sizeOf=scene=>scene["登場"].length>4?{gap:150,edge:76,actor:136}:{gap:200,edge:90,actor:156};
const lengthOf=text=>[...text].reduce((sum,c)=>sum+(c.charCodeAt(0)>255?WIDE:NARROW),0);
/* 呼び出しの順から、だれが処理の途中かを求める。から に戻るまで、呼ばれた側を外していく。自分の中の呼び出しは、その場で終わるとみなす */
function runsOf(scene){
  const calls=scene["手順"],stack=[{name:calls[0]?.["から"],start:0,depth:0}],runs=[];
  const levels=calls.map((call,i)=>{
    while(stack.length>1&&(stack.at(-1).depth||stack.at(-1).name!==call["から"]))runs.push({...stack.pop(),end:i-1});
    const from=stack.at(-1),depth=stack.filter(x=>x.name===call["へ"]).length;
    stack.push({name:call["へ"],start:i,depth});
    return {from:from.depth,to:depth};
  });
  while(stack.length)runs.push({...stack.pop(),end:calls.length-1});
  return {runs,levels};
}
const rowY=i=>ROW*i+TOP_MARGIN;
function callSvg(call,i,xs,width,level){
  const y=rowY(i),a=xs.get(call["から"]),b=xs.get(call["へ"]),self=a===b,right=b>a;
  const edgeOf=(x,depth,side)=>x+depth*BAR/2+side*BAR/2;
  const start=edgeOf(a,level.from,self||right?1:-1),end=edgeOf(b,level.to,self||!right?1:-1);
  const line=self?`<path class="arrow" d="M${start} ${y-8}H${end+LOOP}V${y+6}H${end+2}" marker-end="url(#head)"/>`:`<path class="arrow" d="M${start} ${y}H${end+(right?-2:2)}" marker-end="url(#head)"/>`;
  const x=self?end+LOOP+8:Math.min(start,end)+8,textY=self?y+4:y-LABEL_UP;
  const classes=["call",call["関係する手順"].length?"touched":"",i===shown.placeIndex?"now":""].join(" ");
  return `<g class="${classes}" data-place="${i}" tabindex="0" role="button" aria-label="${esc(`${call["へ"]} ${call["すること"]}`)}">${line}<text class="label" x="${x}" y="${textY}">${esc(call["すること"])}</text><rect class="hit" x="0" y="${y-28}" width="${width}" height="${ROW}"/></g>`;
}
function widthOf(scene,{gap,edge}){
  const place=name=>edge+gap*scene["登場"].indexOf(name);
  const ends=scene["手順"].map(call=>{
    const self=call["から"]===call["へ"],left=Math.min(place(call["から"]),place(call["へ"]));
    return left+(self?LOOP+BAR*2:BAR)+8+lengthOf(call["すること"])+12;
  });
  return Math.max(gap*(scene["登場"].length-1)+edge*2,...ends);
}
function sceneSvg(scene){
  const size=sizeOf(scene),xs=new Map(scene["登場"].map((name,i)=>[name,size.edge+size.gap*i]));
  const {runs,levels}=runsOf(scene),width=widthOf(scene,size),height=rowY(scene["手順"].length)-10;
  const frame=h=>`viewBox="0 0 ${width} ${h}" style="max-width:${width*1.15}px"`;
  const actors=[...xs].map(([name,x])=>`<rect class="actor" x="${x-size.actor/2}" y="2" width="${size.actor}" height="30" rx="5"/><text x="${x}" y="22" text-anchor="middle">${esc(name)}</text>`).join("");
  const band=scene["手順"][shown.placeIndex]?`<rect class="band" x="0" y="${rowY(shown.placeIndex)-28}" width="${width}" height="${ROW}" rx="5"/>`:"";
  const lives=[...xs.values()].map(x=>`<line class="life" x1="${x}" x2="${x}" y1="0" y2="${height}"/>`).join("");
  const bars=runs.filter(run=>xs.has(run.name)).sort((a,b)=>a.depth-b.depth).map(run=>`<rect class="busy" x="${xs.get(run.name)+run.depth*BAR/2-BAR/2}" y="${rowY(run.start)-(run.start?2:4)}" width="${BAR}" height="${rowY(run.end)-rowY(run.start)+16}"/>`).join("");
  const calls=scene["手順"].map((call,i)=>callSvg(call,i,xs,width,levels[i])).join("");
  return `<div class="actors"><svg ${frame(34)}>${actors}</svg></div><svg ${frame(height)}><defs><marker id="head" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke"/></marker></defs>${band}${lives}${bars}${calls}</svg>`;
}

/* ---- 型 ---- */
const typeHtml=(item,i)=>`<div class="type ${i===shown.placeIndex?"now":""}" data-place="${i}" tabindex="0" role="button"><b class="mono">${esc(item["名前"])}</b> ${inline(item["説明"])}<div class="code">${esc(item["コード"].join("\n"))}</div></div>`;

/* ---- 断片の一覧 ---- */
const currentIf=condition=>condition?'aria-current="true"':"";
const fileHtml=step=>file=>`<button class="file mono" data-step="${step["印"]}" data-file="${esc(file["ファイル"])}" ${currentIf(step["印"]===shown.now&&file["ファイル"]===shown.file)}>${esc(file["ファイル"])}</button>`;
function stepHtml(step){
  const files=step["ファイル"].length>1?step["ファイル"].map(fileHtml(step)).join(""):"";
  return `<button class="step" data-step="${step["印"]}" ${currentIf(step["印"]===shown.now)}><span class="no">${step["番号"]}</span><span>${inline(step["変更内容"])}</span></button>${files}`;
}

/* ---- 描く ---- */
const tabHtml=name=>`<button data-tab="${esc(name)}" ${currentIf(name===shown.tab)}>${esc(name)}</button>`;
function canvasHtml(){
  if(shown.tab===TYPES)return shown.view["型"].map(typeHtml).join("");
  const scene=shown.view["場面"].find(x=>x["場面"]===shown.tab);
  return scene?sceneSvg(scene):"";
}
function stepsHtml(){
  const steps=shown.view["手順"].filter(step=>shown.listed.includes(step["印"]));
  return steps.map(stepHtml).join("")||'<p class="note">この呼び出しは、計画で変わりません</p>';
}
function draw(){
  const canvas=$("canvas"),scroll=canvas.scrollTop;
  const hasDiagram=shown.view["場面"].length>0||shown.view["型"].length>0;
  $("tabs").innerHTML=hasDiagram?shown.tabs.map(tabHtml).join(""):"";
  canvas.innerHTML=canvasHtml();
  $("steps").innerHTML=stepsHtml();
  canvas.scrollTop=scroll;
  document.querySelectorAll(".call.now,.type.now,.step[aria-current]").forEach(x=>x.scrollIntoView({block:"nearest"}));
}

/* ---- 操作 ---- */
function select(target){
  const {tab,place,step,file}=target.dataset;
  if(tab)vscode.postMessage({tab});
  else if(place)vscode.postMessage({place:Number(place)});
  else if(step)vscode.postMessage({step,file});
}
document.addEventListener("click",event=>{
  const target=event.target.closest("[data-tab],[data-place],[data-step]");
  if(target)select(target);
});
document.addEventListener("keydown",event=>{
  const target=event.target.closest?.("[data-place]");
  if(!target||!["Enter"," "].includes(event.key))return;
  event.preventDefault();
  select(target);
});
window.addEventListener("message",event=>{
  if(!event.data.view)return;
  shown=event.data;
  draw();
});
vscode.postMessage("ready");
