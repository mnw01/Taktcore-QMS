/* ── 知识库资料（用户 2026-11-26：问答只依据系统数据 + 这里上传的资料，资料直接在问答面板里传）
   一份文件 = 一条 kdoc 记录 + 它 "src" 槽位里的文件本身（30MB 上限，跟工艺单同一个）。上传完问答服务
   会下载、抽字，把结果写回 kdoc.st（ok / empty / error），这一页据此显示状态；有还没处理完的就每 4 秒刷新。 */
const ASK_DOC_EXT=/\.(pdf|docx|xlsx|xlsm|xls|txt|md|csv)$/i, ASK_DOC_MAX=30*1024*1024;
const askSize = n => n>=1048576 ? (n/1048576).toFixed(1)+" MB" : Math.max(1,Math.round(n/1024))+" KB";
const askDocFile = r => ((r&&r.photos)||[]).find(p=>p.slot==="src" && !p.deleted);
/* 资料有多大（用户 2026-11-27：「1 段 2 段」看不懂）：问答服务抽字时报回的页数 / 表数 / 字数；
   老记录（升级前抽的）没有 kind，按扩展名猜：PDF 那时也是一页一块，Excel 一张表一块 */
function askDocSize(k){
  const ext=(/\.([a-z0-9]+)$/i.exec(k.name||"")||[])[1]||"";
  const kind=k.kind || (/^pdf$/i.test(ext) ? "pdf" : /^xls/i.test(ext) ? "excel" : "word");
  if(kind==="pdf") return (k.pages||k.parts||0)+" "+tr("页");
  if(kind==="excel") return (k.sheets||k.parts||0)+" "+tr("张表");
  return tr("约")+" "+Number(k.chars||0).toLocaleString()+" "+tr("字");
}
function askDocState(r){
  const k=(r.payload||{}).kdoc||{};
  if(!askDocFile(r)) return { t:tr("文件上传不完整，请删除后重新上传"), cls:"ak-bad" };
  if(k.st==="ok") return { t:tr("已就绪")+" · "+askDocSize(k), cls:"ak-ok" };
  if(k.st==="empty") return { t:tr("未识别到可检索的文字（可能为扫描件）"), cls:"ak-bad" };
  if(k.st==="error") return { t:tr("读取失败"), cls:"ak-bad", tip:k.err||"" };
  return { t:askOnline() ? tr("等待问答服务处理…") : tr("问答服务离线，恢复后处理"), cls:"", wait:true };
}
/* 后台刷新资料列表：不先清空（清空再画就是那一下闪），读回来内容变了才重画 */
const askDocSig = list => JSON.stringify((list||[]).map(r=>{ const k=(r.payload||{}).kdoc||{}, f=askDocFile(r);
  return [r.id, k.name, k.st, k.kind, k.pages, k.sheets, k.chars, k.err, f ? f.size : 0]; }));
async function askRefreshDocs(){
  const before=askDocSig(ASK.docs);
  try{ await askLoadDocs(); }catch(e){ return; }
  if(ASK.view==="kb" && askDocSig(ASK.docs)!==before) askRender();
  else if(ASK.view==="kb") askKbPollNext();
}
async function askLoadDocs(){
  const idx=await (await api("/api/index?types=kdoc&v=2")).json();
  const ids=(idx.reports||[]).filter(r=>!r.deleted).map(r=>r.id), out=[];
  for(let i=0;i<ids.length;i+=50){
    const b=await (await api("/api/reports?ids="+ids.slice(i,i+50).map(encodeURIComponent).join(","))).json();
    out.push(...(b.reports||[]).filter(r=>!r.deleted && r.type==="kdoc"));
  }
  const at=r=>(((r.payload||{}).kdoc||{}).at)||r.updatedAt||0;
  ASK.docs=out.sort((a,b)=>at(b)-at(a));
}
function askRenderKb(body){
  /* 上传 / 删除只给管理员（服务端也只认管理员），别人只看列表、打开原文件 */
  const adm=isAdmin();
  const top='<div class="ak-kbtop"><p class="ak-note">'+esc(adm ? tr("AI 智能问答仅依据系统内的检验数据和此处的资料。支持 PDF、Word（.docx）、Excel、文本文件，单个不超过 30MB。扫描件不含文字层，无法检索。")
                                                                  : tr("AI 智能问答仅依据系统内的检验数据和此处的资料。资料由管理员上传，点击可打开原文件。"))+'</p>'+
    (adm ? '<button type="button" class="ak-up" data-up>'+sideSvg("up")+esc(tr("上传资料"))+'</button>' : '')+'</div>';
  if(!ASK.docs){
    body.innerHTML=top+'<p class="ak-note">'+esc(tr("正在读取…"))+'</p>';
    if(!ASK.docsLoading){
      ASK.docsLoading=true;
      askLoadDocs().catch(e=>{ ASK.docs=null; if(ASK.view==="kb") body.innerHTML=top+'<p class="ak-note">'+esc(netFail(L3("读取失败。","Gagal membaca.","Could not load."),e))+'</p>'; })
        .finally(()=>{ ASK.docsLoading=false; if(ASK.docs && ASK.view==="kb") askRender(); });
    }
    return;
  }
  const ups=ASK.uploading.map(u=>'<div class="ak-hrow"><span class="ak-hopen"><b>'+esc(u.name)+'</b><small>'+esc(tr("正在上传…"))+'</small></span></div>').join("");
  const rows=ASK.docs.map(r=>{
    const k=(r.payload||{}).kdoc||{}, s=askDocState(r), f=askDocFile(r);
    return '<div class="ak-hrow"><button type="button" class="ak-hopen" data-docopen="'+esc(r.id)+'" title="'+esc(s.tip||tr("打开原文件"))+'"><b>'+esc(k.name||r.id)+'</b>'+
      '<small>'+esc((f?askSize(f.size)+" · ":"")+askHM(k.at||r.updatedAt))+' · <span class="'+s.cls+'">'+esc(s.t)+'</span></small></button>'+
      (adm ? '<button type="button" class="ak-ib" data-docdel="'+esc(r.id)+'" title="'+esc(tr("删除"))+'" aria-label="'+esc(tr("删除"))+'">'+sideSvg("trash")+'</button>' : '')+'</div>';
  }).join("");
  body.innerHTML=top+((ups||rows) ? '<div class="ak-hist">'+ups+rows+'</div>' : '<p class="ak-note">'+esc(tr("暂无资料。"))+'</p>');
  askKbPollNext();
}
/* 有还没处理完的：过一会儿在后台再读一次，状态真的变了才重画（通知通道连着时通常用不上，处理完会推过来） */
function askKbPollNext(){
  clearTimeout(ASK.kbPoll);
  if(!(ASK.docs||[]).some(r=>askDocState(r).wait)) return;
  ASK.kbPoll=setTimeout(()=>{ if(ASK.view==="kb" && !$("#askwrap").hidden) askRefreshDocs(); }, HUB.open ? 15000 : 4000);
}
async function askUpload(f){
  if(!ASK_DOC_EXT.test(f.name)){ toast(tr("不支持该文件格式：")+f.name, 4000); return; }
  if(f.size>ASK_DOC_MAX){ toast(tr("文件超过 30MB：")+f.name, 4000); return; }
  if(!f.size) return;
  const id="kd-"+uid(), now=Date.now(), up={ name:f.name };
  ASK.uploading.push(up); askRender();
  try{
    const r=await (await api("/api/report/"+id,{ method:"PUT", headers:{"content-type":"application/json"},
      body:JSON.stringify({ type:"kdoc", updatedAt:now, payload:{ fields:{ itemNo:f.name.slice(0,120), po:"" },
        kdoc:{ name:f.name, size:f.size, mime:f.type||"", at:now } } }) })).json();
    if(r.status!=="saved") throw new Error(r.status||"save");
    const p=await (await api("/api/photo/"+id+"/src",{ method:"PUT", body:f,
      headers:{ "content-type":f.type||"application/octet-stream", "x-updated-at":String(now) } })).json();
    if(p.status!=="saved") throw new Error(p.status||"upload");
  }catch(err){
    /* 传一半失败：把那条空记录删掉，免得列表里留一份打不开的 */
    try{ await api("/api/report/"+id,{ method:"DELETE" }); }catch(e2){}
    toast(f.name+P_COLON+netFail(L3("上传失败。","Gagal diunggah.","Upload failed."),err), 5000);
  }
  ASK.uploading=ASK.uploading.filter(x=>x!==up);
  if(ASK.docs){ askRender(); askRefreshDocs(); } else askRender();
}
/* 打开原文件：PDF 在新标签页打开（引用里带了页码就翻到那页），别的格式直接下载。
   新标签页要在点击当下就开（等文件下完再开会被浏览器当成弹窗拦掉），下完再把地址填进去。 */
async function askOpenDoc(id, page){
  let r=(ASK.docs||[]).find(d=>d.id===id);
  /* 读不到跟删掉了是两回事：原来读取失败也说「已删除」（2026-12-29） */
  if(!r){ try{ r=await askGet(id); }catch(e){ toast(netFail(L3("读取失败。","Gagal membaca.","Could not load."),e), 4000); return; } }
  if(!r || r.deleted){ toast(tr("该资料已删除。")); return; }
  const name=((r.payload||{}).kdoc||{}).name||"file", pdf=/\.pdf$/i.test(name);
  const w = pdf ? window.open("","_blank") : null;
  try{
    const blob=await (await api("/api/photo/"+encodeURIComponent(id)+"/src",{ bigReply:true })).blob();
    const url=URL.createObjectURL(pdf ? new Blob([blob],{ type:"application/pdf" }) : blob);
    if(w) w.location.href=url+(page ? "#page="+page : "");
    else { const a=document.createElement("a"); a.href=url; a.download=name; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(()=>URL.revokeObjectURL(url), 120000);
  }catch(e){ if(w) w.close(); toast(netFail(L3("读取失败。","Gagal membaca.","Could not load."),e), 4000); }
}
function askRenderChat(body){
  const turns=askTurns(ASK.cur);
  ASK.sig=JSON.stringify(turns);
  if(!turns.length){
    body.innerHTML='<div class="ak-empty"><div class="ak-hero"><span class="ak-hero-ic" aria-hidden="true">'+sideSvgRainbow("spark")+'</span>'+
      '<h3>'+esc(tr("需要查询什么？"))+'</h3>'+
      '<p>'+esc(tr("依据系统里的检验记录和知识库资料回答，每次提问前数据会更新到最新。"))+'</p></div>'+
      '<div class="ak-exs">'+ASK_EX.map(x=>'<button type="button" class="ak-ex" data-ex="'+esc(tr(x.q))+'">'+
        '<span class="ak-ex-k">'+x.ic()+esc(tr(x.k))+'</span><span class="ak-ex-q">'+esc(tr(x.q))+'</span></button>').join("")+'</div></div>';
    return;
  }
  const atBottom = body.scrollHeight-body.scrollTop-body.clientHeight < 60;
  const av='<span class="ak-av" aria-hidden="true">'+sideSvgRainbow("spark")+'</span>';
  body.innerHTML=turns.map((t,i)=>{
    let a;
    if(t.st==="done") a='<div class="ak-a">'+askMd(t.a)+'</div>'+
      '<div class="ak-acts"><button type="button" class="ak-act" data-copy title="'+esc(tr("复制回答"))+'">'+sideSvg("copy")+esc(tr("复制"))+'</button>'+
      (askMeta(t)?'<span class="ak-meta">'+esc(askMeta(t))+'</span>':'')+'</div>';
    else if(t.st==="failed") a='<div class="ak-err">'+esc(t.err||tr("回答失败。"))+
      (i===turns.length-1?'<button type="button" class="ak-lnk" data-retry>'+esc(tr("重试"))+'</button>':'')+'</div>';
    /* 还在答：问答服务经通知通道推来的半截回答放在上面，下面是「正在查询…」那一行。只有最后一问会是这样 */
    else { const p=askProg(t);
      a='<div id="aklive"><div class="ak-a" id="aklivea"'+(p && p.text ? '>'+askMd(askLiveMd(p.text)) : ' hidden>')+'</div>'+
        '<div class="ak-wait"><span class="ak-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="ak-wt">'+esc(askWaitText(t))+'</span></div></div>'; }
    /* 这一问附的图片（存在这条问答记录的照片槽位里），点开用全屏看图 */
    const im=Array.isArray(t.imgs) ? t.imgs : [];
    const qi=im.length ? '<div class="ak-qimgs'+(im.length===1?' one':'')+'">'+im.map((sl,k)=>'<img src="'+esc(photoUrl(ASK.cur.id,sl))+'" alt="'+
      esc(tr("附图")+" "+(k+1))+'" data-qimg="'+i+'" data-k="'+k+'" loading="lazy">').join("")+'</div>' : "";
    const fl=Array.isArray(t.files) ? t.files : [];
    const qf=fl.length ? '<div class="ak-qimgs">'+fl.map((f,k)=>'<button type="button" class="ak-fc" data-qfile="'+i+'" data-k="'+k+'" title="'+esc(tr("打开原文件"))+'">'+
      sideSvg("doc")+'<span><b>'+esc(f.name||"file")+'</b><small>'+esc(f.size ? askSize(f.size) : "")+'</small></span></button>').join("")+'</div>' : "";
    return qi+qf+'<div class="ak-q">'+esc(t.q)+'</div><div class="ak-turn">'+av+'<div class="ak-ans">'+a+'</div></div>';
  }).join("");
  if(atBottom || ASK.jump){ body.scrollTop=body.scrollHeight; ASK.jump=false; }
}
function askRenderHist(body){
  if(!ASK.list){
    body.innerHTML='<p class="ak-note">'+esc(tr("正在读取…"))+'</p>';
    if(!ASK.listing){
      ASK.listing=true;
      api("/api/index?types=ask&v=2").then(r=>r.json()).then(idx=>{
        ASK.list=(idx.reports||[]).filter(r=>!r.deleted).sort((a,b)=>(b.updated_at||0)-(a.updated_at||0));
      }).catch(e=>{ ASK.list=null; body.innerHTML='<p class="ak-note">'+esc(netFail(L3("读取失败。","Gagal membaca.","Could not load."),e))+'</p>'; })
        .finally(()=>{ ASK.listing=false; if(ASK.list && ASK.view==="hist") askRender(); });
    }
    return;
  }
  if(!ASK.list.length){ body.innerHTML='<p class="ak-note">'+esc(tr("暂无历史对话。"))+'</p>'; return; }
  /* 按今天 / 昨天 / 近 7 天 / 更早分组（列表本来就是新的在前） */
  const day0=new Date(); day0.setHours(0,0,0,0); const t0=day0.getTime();
  const grp=ms => ms>=t0 ? "今天" : ms>=t0-864e5 ? "昨天" : ms>=t0-6*864e5 ? "近 7 天" : "更早";
  let last="";
  /* 管理员看得到所有人的对话（服务端只给管理员带 created_by）：别人问的在时间后面标上是谁 */
  const me=WHO ? WHO.username : "";
  const byOf=r => !r.created_by || r.created_by===me ? "" : r.created_by==="@viewer" ? tr("观察者") : r.created_by;
  body.innerHTML='<div class="ak-hist">'+ASK.list.map(r=>{
    const g=grp(r.updated_at||0), head = g!==last ? '<div class="ak-hgrp">'+esc(tr(g))+'</div>' : ""; last=g;
    return head+'<div class="ak-hrow'+(ASK.cur && ASK.cur.id===r.id?' cur':'')+'">'+
      '<button type="button" class="ak-hopen" data-open="'+esc(r.id)+'"><b>'+esc(r.item_no||tr("（无标题）"))+'</b><small>'+esc(askHM(r.updated_at)+(byOf(r) ? " · "+byOf(r) : ""))+'</small></button>'+
      '<button type="button" class="ak-ib" data-del="'+esc(r.id)+'" title="'+esc(tr("删除"))+'" aria-label="'+esc(tr("删除"))+'">'+sideSvg("trash")+'</button>'+
    '</div>'; }).join("")+'</div>';
}
function askPaintFoot(){
  const inp=$("#akin"), hist=ASK.view==="hist";
  const block=ASK.busy || askPending(ASK.cur) || !navigator.onLine;
  $("#aksend").disabled = hist || block || !inp.value.trim();
  inp.placeholder = askPending(ASK.cur) ? tr("等这一条回答完再继续提问")
    : ASK.imgs.length ? tr("请说明需要查询的内容，例如：该工艺是否符合要求")
    : ASK.files.length ? tr("请说明需要查询的内容，例如：该文件与系统标准是否一致") : tr("输入问题，按 Enter 发送");
}
