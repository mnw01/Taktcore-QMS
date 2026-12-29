/* ── 提问附图（用户 2026-12-03）：选的图先压到长边 1568（Claude 看图的建议尺寸，再大也会被缩），存在 ASK.imgs，
   发送时传进这条问答记录的照片槽位（i<问题编号前 12 位>-<序号>），问题里记下槽位名，问答服务按名下载给模型看。
   一问最多 4 张；图片必须配文字说明要问什么。 */
const ASK_IMG_MAX=4;
const ASK_IMG_EXT=/\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i;
const ASK_X='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';
function askPaintThumbs(){
  const box=$("#akthumbs"), up=ASK.busy;
  box.hidden=!ASK.imgs.length && !ASK.files.length;
  box.innerHTML=ASK.imgs.map((x,k)=>'<div class="ak-th'+(up?' up':'')+'"><img src="'+esc(x.url)+'" alt="'+esc(tr("附图")+" "+(k+1))+'" data-thv="'+k+'">'+
    '<button type="button" class="ak-thx" data-thx="'+k+'" title="'+esc(tr("移除图片"))+'" aria-label="'+esc(tr("移除图片"))+'">'+ASK_X+'</button></div>').join("")+
    ASK.files.map((x,k)=>'<div class="ak-fc'+(up?' up':'')+'">'+sideSvg("doc")+'<span><b>'+esc(x.name)+'</b><small>'+esc(askSize(x.size))+'</small></span>'+
    '<button type="button" class="ak-thx" data-fx="'+k+'" title="'+esc(tr("移除文件"))+'" aria-label="'+esc(tr("移除文件"))+'">'+ASK_X+'</button></div>').join("");
  askPaintFoot();
}
/* 附文件（用户 2026-12-03：「+」里的「文件」）：跟知识库同样的格式，问答服务抽出文字放进提问。
   传在问答记录的照片槽位里，所以跟照片同一个上限 8MB；一问最多 3 份。选到的是图片就当图片附 */
const ASK_FILE_MAX=3, ASK_FILE_BYTES=8*1024*1024;
async function askAddDocs(files){
  const imgs=[];
  for(const f of files){
    if(/^image\//.test(f.type||"") || ASK_IMG_EXT.test(f.name||"")){ imgs.push(f); continue; }
    if(!ASK_DOC_EXT.test(f.name||"")){ toast(tr("不支持该文件格式：")+f.name, 4000); continue; }
    if(f.size>ASK_FILE_BYTES){ toast(tr("文件超过 8MB：")+f.name, 4000); continue; }
    if(!f.size) continue;
    if(ASK.files.length>=ASK_FILE_MAX){ toast(tr("每次提问最多附 3 个文件。"), 3500); break; }
    ASK.files.push({ file:f, name:f.name, size:f.size });
  }
  if(imgs.length){
    if($('#akamenu [data-att="img"]').hidden) toast(tr("当前没有能识别图片的模型。"), 3500);
    else await askAddImgs(imgs);
  }
  askPaintThumbs();
}
function askAttMenu(open){
  const m=$("#akamenu"), b=$("#akatt");
  m.hidden=!open; b.setAttribute("aria-expanded", String(!!open));
  if(open){ const c=[...m.querySelectorAll(".ak-ai")].find(x=>!x.hidden); if(c) c.focus(); }
}
async function askAddImgs(files){
  let over=false;
  for(const f of files){
    if(!/^image\//.test(f.type||"") && !ASK_IMG_EXT.test(f.name||"")){ toast(tr("不支持该文件格式：")+f.name, 4000); continue; }
    if(ASK.imgs.length>=ASK_IMG_MAX){ over=true; break; }
    let blob=null;
    try{ blob=await shrink(f, 1568, 0.85); }catch(e){}
    if(!blob || !/^image\/(jpeg|png|webp|gif)$/.test(blob.type||"")){ toast(tr("无法读取这张图片：")+f.name, 4000); continue; }
    ASK.imgs.push({ blob, url:URL.createObjectURL(blob) });
  }
  if(over) toast(tr("每次提问最多附 4 张图片。"), 3500);
  askPaintThumbs();
}
function askClearImgs(){ ASK.imgs.forEach(x=>URL.revokeObjectURL(x.url)); ASK.imgs=[]; ASK.files=[]; askPaintThumbs(); }
/* 把待发的图片 / 文件传进问答记录 id 的照片槽位（图片 i…-序号，文件 f…-序号），返回 { imgs:[槽位], files:[{slot,name,size}] }；
   传到一半失败就把已经传上去的删掉再报错 */
async function askUpAtts(id, tid, imgs, files){
  const tag=String(tid).replace(/[^A-Za-z0-9]/g,"").slice(0,12), done=[];
  const put=async(slot, body, type)=>{
    const r=await (await api(photoUrl(id,slot),{ method:"PUT", body, headers:{ "content-type":type, "x-updated-at":String(Date.now()) } })).json();
    if(r.status!=="saved") throw new Error(r.status||"upload");
    done.push(slot); return slot;
  };
  const out={ imgs:[], files:[] };
  try{
    for(let k=0;k<imgs.length;k++) out.imgs.push(await put("i"+tag+"-"+k, imgs[k].blob, imgs[k].blob.type||"image/jpeg"));
    for(let k=0;k<files.length;k++){ const f=files[k];
      out.files.push({ slot:await put("f"+tag+"-"+k, f.file, f.file.type||"application/octet-stream"), name:f.name.slice(0,120), size:f.size }); }
  }catch(e){
    for(const sl of done){ try{ await api(photoUrl(id,sl),{ method:"DELETE" }); }catch(e2){} }
    throw e;
  }
  return out;
}
/* 点开提问里附的文件：PDF 在新标签页打开，别的直接下载（跟知识库资料一样，新标签页要在点击当下就开） */
async function askOpenAtt(id, slot, name){
  const pdf=/\.pdf$/i.test(name||""), w=pdf ? window.open("","_blank") : null;
  try{
    const blob=await (await api(photoUrl(id,slot),{ bigReply:true })).blob();
    const url=URL.createObjectURL(pdf ? new Blob([blob],{ type:"application/pdf" }) : blob);
    if(w) w.location.href=url;
    else { const a=document.createElement("a"); a.href=url; a.download=name||"file"; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(()=>URL.revokeObjectURL(url), 120000);
  }catch(e){ if(w) w.close(); toast(netFail(L3("读取失败。","Gagal membaca.","Could not load."),e), 4000); }
}
function askGrow(){ const t=$("#akin"); t.style.height="auto"; t.style.height=Math.min(t.scrollHeight,140)+"px"; }

async function askGet(id){
  try{ return await (await api("/api/report/"+encodeURIComponent(id))).json(); }
  catch(e){ if(e && e.status===404) return null; throw e; }
}
/* 整条写回。服务端那份更新（问答服务刚写过回答，或者本机时钟慢）会回 stale：拿最新那份，把这一问并进去再写 */
async function askPut(rec, turn){
  for(let i=0;i<3;i++){
    const at=Math.max(Date.now(), (rec.updatedAt||0)+1);
    const r=await (await api("/api/report/"+encodeURIComponent(rec.id),{ method:"PUT", headers:{"content-type":"application/json"},
      body:JSON.stringify({ type:"ask", updatedAt:at, payload:rec.payload }) })).json();
    if(r.status==="saved"){ rec.updatedAt=at; return; }
    if(r.status==="clock_skew") throw new Error("clock_skew");
    const cur=await askGet(rec.id);
    if(!cur || cur.deleted) throw new Error("gone");
    const ts=askTurns(cur), k=turn ? ts.findIndex(t=>t.id===turn.id) : -1;
    if(turn){ if(k>=0) ts[k]=turn; else ts.push(turn); }
    cur.payload.ask=Object.assign(cur.payload.ask||{}, { turns:ts });
    rec.payload=cur.payload; rec.updatedAt=cur.updatedAt;
  }
  throw new Error("stale");
}
async function askSend(q, retry){
  q=String(q||"").trim();
  if(!q || ASK.busy || askPending(ASK.cur)) return;
  /* 附了图（这次的，或者重试的那一问原来就带图）而选的模型看不了图：先拦下，不发 */
  const imgs=retry ? [] : ASK.imgs.slice(), files=retry ? [] : ASK.files.slice();
  const lt=retry ? askLast(ASK.cur) : null;
  const mi=askModelInfo();
  if((imgs.length || (lt && Array.isArray(lt.imgs) && lt.imgs.length)) && mi && mi.vision===false){
    toast(tr("所选模型不能识别图片，请换用 Claude 模型。"), 4000); return;
  }
  const att=imgs.length+files.length;
  ASK.busy=true; askPaintFoot(); if(att) askPaintThumbs();
  try{
    let rec=ASK.cur && ASK.cur.id ? await askGet(ASK.cur.id) : null;
    if(rec && rec.deleted) rec=null;
    let turn;
    if(retry && rec && askLast(rec) && askLast(rec).st==="failed"){
      /* 重试：同一问重新排队，不另起一问；模型用现在选的（额度用完时可以换一个再试）。原来附的图还在，照旧带着 */
      turn=Object.assign(askLast(rec), { st:"queued", at:Date.now(), err:"", t0:0, t1:0, model:askModel() });
    }else{
      const made=!rec;
      if(!rec) rec={ id:"ask-"+uid(), type:"ask", updatedAt:0, payload:{ fields:{ itemNo:q.replace(/\s+/g," ").slice(0,60), po:"" }, ask:{ turns:[] } } };
      turn={ id:uid(), q, at:Date.now(), st:"queued", model:askModel() };
      if(att){
        /* 图片 / 文件要传进一条已经存在的问答记录（服务器按记录核对是不是提问人自己的）：新对话先建一条空的。
           全部传完才把这一问排进队列，问答服务领到时附件一定都在。传失败了新建的那条空记录删掉 */
        if(made) await askPut(rec, null);
        try{ const up=await askUpAtts(rec.id, turn.id, imgs, files);
             if(up.imgs.length) turn.imgs=up.imgs;
             if(up.files.length) turn.files=up.files; }
        catch(e){ if(made){ try{ await api("/api/report/"+encodeURIComponent(rec.id),{ method:"DELETE" }); }catch(e2){} } throw Object.assign(new Error("img"),{ from:e }); }
        turn.at=Date.now();
      }
      rec.payload.ask=rec.payload.ask||{}; rec.payload.ask.turns=askTurns(rec).concat([turn]);
    }
    await askPut(rec, turn);
    ASK.cur=rec; ASK.list=null; ASK.jump=true;
    if(!retry){ $("#akin").value=""; askGrow(); if(att){ ASK.busy=false; askClearImgs(); } }
  }catch(e){
    toast(e && e.message==="clock_skew" ? tr("本设备时间不准确，提问未发送。请将日期和时间设为自动后重试。")
        : e && e.message==="img" ? netFail(L3("图片或文件上传失败。","Gambar atau file gagal diunggah.","The image or file could not be uploaded."), e.from)
        : netFail(L3("提问发送失败。","Pertanyaan gagal dikirim.","The question could not be sent."), e), 5000);
  }
  ASK.busy=false;
  if(att) askPaintThumbs();
  askRender(); askPollStart();
}
/* 半截回答 / 等待那一行就地更新，不整个重画（整个重画滚动位置会跳、动画会重来） */
function askLiveUpdate(){
  const t=askLast(ASK.cur), live=$("#aklive");
  if(!t || !live || ASK.view!=="chat" || !askPending(ASK.cur)) return;
  const body=$("#akbody"), atBottom=body.scrollHeight-body.scrollTop-body.clientHeight<60;
  const p=askProg(t), a=$("#aklivea"), w=live.querySelector(".ak-wt");
  if(p && p.text && a.dataset.len!==String(p.text.length)){ a.dataset.len=String(p.text.length); a.innerHTML=askMd(askLiveMd(p.text)); a.hidden=false; }
  if(w) w.textContent=askWaitText(t);
  /* 等着等着服务没响应了（askStuck）：顶上的「在线」也跟着改成「离线」，不用等下一次读心跳 */
  const on=askOnline(); if(on!==ASK.lastOn){ ASK.lastOn=on; askPaintStatus(); }
  if(atBottom) body.scrollTop=body.scrollHeight;
}
/* 等回答：通知通道连着时回答写回来会被推过来（hubOn 叫 askPollStart(true)），这里 10 秒一次只是兜底；
   没连上就照旧 2.5 秒读一次。有变化才重画。等的秒数 / 半截回答另起一个每秒走的钟 */
function askPollStart(now){
  clearTimeout(ASK.poll); clearInterval(ASK.tick);
  if($("#askwrap").hidden || !askPending(ASK.cur)) return;
  ASK.tick=setInterval(askLiveUpdate, 1000);
  ASK.poll=setTimeout(async()=>{
    const id=ASK.cur && ASK.cur.id;
    try{
      const r=await askGet(id);
      if(ASK.cur && r && r.id===ASK.cur.id){
        if(r.deleted){ ASK.cur=null; ASK.list=null; askRender(); return; }
        ASK.cur=r;
        if(!askPending(r)) ASK.prog=null;
        if(ASK.view==="chat" && JSON.stringify(askTurns(r))!==ASK.sig) askRender();
      }
    }catch(e){}
    if(Date.now()-ASK.beatAt>30e3) askBeat();
    askPollStart();
  }, now ? 0 : (HUB.open ? 10000 : 2500));
}
/* 点回答里的记录链接：在后面打开那条记录。窄屏面板是全屏的，先收起来 */
async function askOpenRec(id){
  const find=async()=>(await metaAll()).find(x=>x.id===id);
  const m=await find() || (await liveFetch(id) ? await find() : null);      /* 本机没有就按编号从服务器取 */
  if(!m){ toast(tr("本设备尚未加载该记录，请联网后稍候再打开。"), 3500); return; }
  const t=m.type||"fqc";
  const own=typeRule(t).openRec;
  if(!own && !moduleById(t)){ toast(tr("该记录无法在此处打开。")); return; }
  if(innerWidth<=720) askClose();
  if(own) return own(id,t);
  snapView();      /* 不走 route()，离开的那条要自己记，不然回去打开的是更早那条 */
  history.replaceState(null,"","#/"+t);
  await enterModule(t,id);
}
/* 面板顶边放在当前这一屏的顶栏下面（首页是 .hd-top，板块是各自的 .bar），高度变了（换屏、窗口缩放）跟着挪 */
function askPlace(){
  const w=$("#askwrap"); if(!w || w.hidden) return;
  const bars=[...document.querySelectorAll("#home .hd-top, .bar")].filter(b=>b.offsetParent && b.getBoundingClientRect().height>0);
  const bottom=bars.reduce((m,b)=>Math.max(m, b.getBoundingClientRect().bottom), 0);
  w.style.setProperty("--ak-top", Math.round(Math.max(12, Math.min(bottom, 160))+8)+"px");
}
window.addEventListener("resize",()=>askPlace());
window.addEventListener("hashchange",()=>setTimeout(askPlace, 60));
async function askOpen(){
  const w=$("#askwrap");
  if(!$("#akx").firstChild){
    $("#akhist").innerHTML=sideSvg("hist"); $("#aknew").innerHTML=sideSvg("pen"); $("#akkb").innerHTML=sideSvg("book");
    $("#aklogo").innerHTML=sideSvgRainbow("spark");
    $("#akx").innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';
    $("#aksend").innerHTML=sideSvg("send");
    $("#akatt").innerHTML=sideSvg("plus");
    document.querySelectorAll("#akamenu [data-ic]").forEach(x=>{ x.innerHTML=sideSvg(x.dataset.ic); });
  }
  w.classList.remove("ak-out"); w.hidden=false; askPlace();
  askRender(); askPaintStatus(); askBeat(); askPollStart(); hubEnsure();
  if(matchMedia("(hover:hover)").matches) $("#akin").focus();
}
function askClose(){
  /* 滑出去、淡出（ak-out 的动画），放完再藏；系统开了减少动态效果就直接藏 */
  const w=$("#askwrap");
  if(!w.hidden && !matchMedia("(prefers-reduced-motion:reduce)").matches){
    w.classList.add("ak-out");
    setTimeout(()=>{ if(w.classList.contains("ak-out")){ w.classList.remove("ak-out"); w.hidden=true; } }, 190);
  }else w.hidden=true;
  clearTimeout(ASK.poll); clearInterval(ASK.tick); clearTimeout(ASK.kbPoll);
  if(!hubWanted()) hubClose();
}
$("#akx").addEventListener("click",askClose);
$("#aknew").addEventListener("click",()=>{ ASK.cur=null; ASK.view="chat"; askRender(); $("#akin").focus(); });
$("#akhist").addEventListener("click",()=>{ ASK.view = ASK.view==="hist" ? "chat" : "hist"; if(ASK.view==="hist") ASK.list=null; askRender(); });
$("#akkb").addEventListener("click",()=>{ ASK.view = ASK.view==="kb" ? "chat" : "kb"; if(ASK.view==="kb") ASK.docs=null; askRender(); });
$("#akfile").addEventListener("change",async e=>{
  const files=[...e.target.files]; e.target.value="";
  for(const f of files) await askUpload(f);   /* 一份一份传：厂里网慢，并排传容易一起超时 */
});
$("#aksend").addEventListener("click",()=>askSend($("#akin").value));
$("#akatt").addEventListener("click",()=>askAttMenu($("#akamenu").hidden));
$("#akamenu").addEventListener("click",e=>{
  const it=e.target.closest("[data-att]"); if(!it) return;
  askAttMenu(false);
  const k=it.dataset.att;
  if(k!=="doc" && ASK.imgs.length>=ASK_IMG_MAX){ toast(tr("每次提问最多附 4 张图片。"), 3500); return; }
  if(k==="doc" && ASK.files.length>=ASK_FILE_MAX){ toast(tr("每次提问最多附 3 个文件。"), 3500); return; }
  $(k==="cam" ? "#akcam" : k==="img" ? "#akimg" : "#akdoc").click();
});
$("#akamenu").addEventListener("keydown",e=>{
  const items=[...$("#akamenu").querySelectorAll(".ak-ai")].filter(x=>!x.hidden), i=items.indexOf(document.activeElement);
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){ e.preventDefault(); const n=items[(i+(e.key==="ArrowDown"?1:items.length-1))%items.length]; if(n) n.focus(); }
  if(e.key==="Escape"){ e.preventDefault(); e.stopPropagation(); askAttMenu(false); $("#akatt").focus(); }
});
document.addEventListener("click",e=>{ if(!$("#akamenu").hidden && !e.target.closest("#akattw")) askAttMenu(false); });
for(const sel of ["#akimg","#akcam"])
  $(sel).addEventListener("change",async e=>{ const files=[...e.target.files]; e.target.value=""; await askAddImgs(files); $("#akin").focus(); });
$("#akdoc").addEventListener("change",async e=>{ const files=[...e.target.files]; e.target.value=""; await askAddDocs(files); $("#akin").focus(); });
$("#akthumbs").addEventListener("click",e=>{
  const x=e.target.closest("[data-thx]");
  if(x){ if(ASK.busy) return; const k=+x.dataset.thx, it=ASK.imgs[k]; if(it){ URL.revokeObjectURL(it.url); ASK.imgs.splice(k,1); } askPaintThumbs(); return; }
  const fx=e.target.closest("[data-fx]");
  if(fx){ if(ASK.busy) return; ASK.files.splice(+fx.dataset.fx,1); askPaintThumbs(); return; }
  const v=e.target.closest("[data-thv]");
  if(v) lbShow(ASK.imgs.map((it,k)=>({ src:it.url, cap:tr("附图")+" "+(k+1) })), +v.dataset.thv);
});
$("#akmbtn").addEventListener("click",()=>askModelMenu($("#akmenu").hidden));
$("#akmenu").addEventListener("click",e=>{
  const it=e.target.closest("[data-model]"); if(!it) return;
  try{ localStorage.setItem(ASK_MODEL_KEY, it.dataset.model); }catch(err){}
  askPaintModels(); askModelMenu(false); $("#akin").focus();
});
/* 菜单里上下键换项、Esc 收起（只收菜单，不关面板） */
$("#akmenu").addEventListener("keydown",e=>{
  const items=[...$("#akmenu").querySelectorAll(".ak-mi")], i=items.indexOf(document.activeElement);
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){ e.preventDefault(); const n=items[(i+(e.key==="ArrowDown"?1:items.length-1))%items.length]; if(n) n.focus(); }
  if(e.key==="Escape"){ e.preventDefault(); e.stopPropagation(); askModelMenu(false); $("#akmbtn").focus(); }
});
document.addEventListener("click",e=>{ if(!$("#akmenu").hidden && !e.target.closest("#akopts")) askModelMenu(false); });
$("#akin").addEventListener("input",()=>{ askGrow(); askPaintFoot(); });
/* 粘贴图片 / 文件（用户 2026-12-03：「粘贴图片或文件也可以吗？」）：剪贴板里有文件（截图、复制的图片、资源管理器里复制的文件）
   就当附件，规则跟「+」里选的一样（askAddDocs 会把图片分给 askAddImgs）；只有文字就照常粘贴。「+」没显示（老版本服务）时不接 */
$("#akin").addEventListener("paste",e=>{
  const files=[...((e.clipboardData||{}).files||[])];
  if(!files.length || $("#akattw").hidden || ASK.busy) return;
  e.preventDefault();
  askAddDocs(files.map(f=>f.name ? f : new File([f], tr("粘贴的图片")+".png", { type:f.type||"image/png" })));
});
$("#akin").addEventListener("keydown",e=>{
  if(e.key==="Enter" && !e.shiftKey && !e.isComposing){ e.preventDefault(); askSend($("#akin").value); }
});
$("#akbody").addEventListener("click",async e=>{
  const ex=e.target.closest("[data-ex]");
  if(ex){ $("#akin").value=ex.dataset.ex; askGrow(); askPaintFoot(); $("#akin").focus(); return; }
  const qim=e.target.closest("[data-qimg]");
  if(qim){ const t=askTurns(ASK.cur)[+qim.dataset.qimg]; if(t && Array.isArray(t.imgs))
    lbShow(t.imgs.map((sl,k)=>({ src:photoUrl(ASK.cur.id,sl), cap:tr("附图")+" "+(k+1) })), +qim.dataset.k); return; }
  const qf=e.target.closest("[data-qfile]");
  if(qf){ const t=askTurns(ASK.cur)[+qf.dataset.qfile], f=t && Array.isArray(t.files) && t.files[+qf.dataset.k];
    if(f) askOpenAtt(ASK.cur.id, f.slot, f.name); return; }
  if(e.target.closest("[data-retry]")){ const t=askLast(ASK.cur); if(t) askSend(t.q, true); return; }
  const a=e.target.closest("a[data-rec]");
  if(a){ askOpenRec(a.dataset.rec); return; }
  const cp=e.target.closest("[data-copy]");
  if(cp){
    /* 复制的是显示出来的文字（表格按行、链接只留文字），粘到飞书 / 微信里就是能读的样子 */
    const ans=cp.closest(".ak-ans"), el=ans && ans.querySelector(".ak-a");
    const txt=el ? el.innerText.trim() : "";
    try{ await navigator.clipboard.writeText(txt); }
    catch(err){ const ta=document.createElement("textarea"); ta.value=txt; document.body.appendChild(ta); ta.select();
                try{ document.execCommand("copy"); }catch(e2){} ta.remove(); }
    toast(tr("已复制")); return;
  }
  const dl=e.target.closest("a[data-doc]");
  if(dl){ askOpenDoc(dl.dataset.doc, dl.dataset.page); return; }
  if(e.target.closest("[data-up]")){ $("#akfile").click(); return; }
  const dop=e.target.closest("[data-docopen]");
  if(dop){ askOpenDoc(dop.dataset.docopen); return; }
  const ddel=e.target.closest("[data-docdel]");
  if(ddel){
    if(!(await uiConfirm(tr("确定删除这份资料？删除后 AI 智能问答不再依据它，且不可恢复。"),{ok:tr("删除"),danger:true}))) return;
    try{ await api("/api/report/"+encodeURIComponent(ddel.dataset.docdel),{ method:"DELETE" }); }
    catch(err){ if(!(err && err.status===404)){ toast(netFail(L3("删除失败。","Gagal menghapus.","Could not delete."),err), 4000); return; } }
    ASK.docs=(ASK.docs||[]).filter(r=>r.id!==ddel.dataset.docdel);
    askRender(); return;
  }
  const op=e.target.closest("[data-open]");
  if(op){
    try{ const r=await askGet(op.dataset.open); if(!r || r.deleted){ ASK.list=null; askRender(); return; }
         ASK.cur=r; ASK.view="chat"; ASK.jump=true; askRender(); askPollStart(); }
    catch(err){ toast(netFail(L3("读取失败。","Gagal membaca.","Could not load."),err), 4000); }
    return;
  }
  const del=e.target.closest("[data-del]");
  if(del){
    if(!(await uiConfirm(tr("确定删除这段对话？删除后不可恢复。"),{ok:tr("删除"),danger:true}))) return;
    try{ await api("/api/report/"+encodeURIComponent(del.dataset.del),{ method:"DELETE" }); }
    catch(err){ if(!(err && err.status===404)){ toast(netFail(L3("删除失败。","Gagal menghapus.","Could not delete."),err), 4000); return; } }
    if(ASK.cur && ASK.cur.id===del.dataset.del) ASK.cur=null;
    ASK.list=(ASK.list||[]).filter(r=>r.id!==del.dataset.del);
    askRender();
  }
});
$("#akbody").addEventListener("keydown",e=>{
  const a=e.target.closest && e.target.closest("a[data-rec],a[data-doc]");
  if(a && (e.key==="Enter" || e.key===" ")){ e.preventDefault(); a.dataset.rec ? askOpenRec(a.dataset.rec) : askOpenDoc(a.dataset.doc, a.dataset.page); }
});
document.addEventListener("keydown",e=>{
  /* 全屏看附图时按 Esc：看图那边先收到、关掉看图并 preventDefault，这里就不再关面板 */
  if(e.key==="Escape" && !e.defaultPrevented && !$("#askwrap").hidden && $("#acctwrap").hidden && $("#ntcwrap").hidden && $("#lightbox").hidden){
    if(!$("#akmenu").hidden){ askModelMenu(false); return; }
    if(!$("#akamenu").hidden){ askAttMenu(false); return; }
    askClose();
  }
});
window.addEventListener("online",()=>{ if(!$("#askwrap").hidden){ askPaintStatus(); askPaintFoot(); } });
window.addEventListener("offline",()=>{ if(!$("#askwrap").hidden){ askPaintStatus(); askPaintFoot(); } });
/* ── 数据问答：界面结束 */
