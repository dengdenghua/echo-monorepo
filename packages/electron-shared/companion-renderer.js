"use strict";
const root=document.getElementById("companion"),button=document.getElementById("droplet"),status=document.getElementById("status"),detail=document.getElementById("detail"),meta=document.getElementById("meta"),quickAction=document.getElementById("quickAction");
const animation=createCompanionPlayer(root,document.getElementById("motion"),document.getElementById("fallback"));
let pressed=false,start=null,opening=false,dragged=false;
function render(state){
 const name=state.assistantName||"Echo";
 root.dataset.mood=state.mood||"offline";
 const isAttention=Boolean(state.attention)||["waiting","success","error"].includes(state.mood);
 root.dataset.attention=String(isAttention);
 root.dataset.status=state.status||"offline";
 status.textContent=state.label||("正在连接 "+name);
 detail.textContent=state.title||state.detail||"";
 if(meta)meta.textContent=state.meta||"";
 document.getElementById("count").textContent=state.activeCount>1?"· "+state.activeCount:"";
 if(quickAction){
  const showQuick=Boolean(state.title&&(state.mood==="waiting"||state.mood==="success"||state.mood==="error"));
  quickAction.hidden=!showQuick;
  if(showQuick){quickAction.textContent=state.mood==="waiting"?"立即审批 →":state.mood==="error"?"排查问题 →":"查看改动 →";}
 }
 const summary=[status.textContent,state.meta].filter(Boolean).join(" · ");
 button.setAttribute("aria-label","和 Echo 聊聊，"+summary+"；可拖动移动");
 button.title=(state.meta?state.meta+" · ":"")+"点击对话 · 拖动移动 · 拖入文本/链接 · 右键菜单";
 animation.state(state);
}
async function chat(){if(opening)return;opening=true;animation.greet();try{await window.companion.openChat()}finally{opening=false}}
button.addEventListener("pointerdown",event=>{if(event.button!==0)return;pressed=true;dragged=false;start={x:event.screenX,y:event.screenY};button.setPointerCapture(event.pointerId);void window.companion.beginDrag(start);});
button.addEventListener("pointermove",event=>{if(!pressed)return;if(!dragged&&Math.hypot(event.screenX-start.x,event.screenY-start.y)>=5){dragged=true;root.dataset.dragging="true";animation.drag();}void window.companion.moveDrag({x:event.screenX,y:event.screenY})});
button.addEventListener("pointerup",async event=>{
 if(!pressed)return;pressed=false;root.dataset.dragging="false";
 const travelled=start?Math.hypot(event.screenX-start.x,event.screenY-start.y):0;start=null;
 const result=await window.companion.endDrag({x:event.screenX,y:event.screenY});
 if(dragged||result?.moved){animation.drop();dragged=false;}
 if(!result?.moved&&travelled<5)await chat();
});
async function cancel(){if(!pressed)return;pressed=false;start=null;root.dataset.dragging="false";if(dragged)animation.drop();dragged=false;await window.companion.endDrag();}
button.addEventListener("pointercancel",cancel);button.addEventListener("lostpointercapture",cancel);window.addEventListener("blur",cancel);
button.addEventListener("click",event=>{if(event.detail===0)void chat()});
if(quickAction){quickAction.addEventListener("click",event=>{event.stopPropagation();void window.companion.quickAction?.("open-task-space");});}
root.addEventListener("dragenter",event=>{event.preventDefault();root.dataset.drop="true";});
root.addEventListener("dragover",event=>{event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect="copy";root.dataset.drop="true";});
root.addEventListener("dragleave",event=>{if(event.target===root)delete root.dataset.drop;});
root.addEventListener("drop",event=>{
 event.preventDefault();delete root.dataset.drop;
 const getData=typeof event.dataTransfer?.getData==="function"?type=>event.dataTransfer.getData(type):()=>"";
 const text=(getData("text/uri-list")||getData("text/plain")||"").trim();
 if(text)void window.companion.dropPayload?.({text});
});
document.addEventListener("contextmenu",event=>{event.preventDefault();void window.companion.menu()});
let hit=null;function updateHit(event){const next=pressed||Boolean(event.target.closest?.("[data-hit]"));if(next!==hit){hit=next;window.companion.hit(next)}}
document.addEventListener("pointermove",updateHit);
// Electron forwards mousemove (not pointermove) while click-through is active.
document.addEventListener("mousemove",updateHit);
document.addEventListener("pointerleave",()=>{if(!pressed){hit=false;window.companion.hit(false)}});
window.companion.onState(render);void window.companion.ready().then(render);
window.addEventListener("pagehide",()=>animation.dispose(),{once:true});
