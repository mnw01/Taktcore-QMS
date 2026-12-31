let IR=null;             /* the batch currently open */
function iqcSave(){
  const rec=IR; if(!rec) return;
  rec.fields.itemNo=rec.fields.code||"";
  rec.fields.po=rec.fields.supplier||"";
  rec.updatedAt=recStamp(rec);
  return saveSoon(rec, 400, async()=>{
    iqcRelabel(); scheduleSync();
    if(!$("#irec").hidden) await irecRender();
  });
}
function iqcRelabel(){
  /* 工具栏上要一直看得见"现在编辑的是哪一批" —— 进板块默认停在记录表之后，
     录入页可能是从列表点进来的，不标出来就不知道自己在改哪条 */
  const sl=$("#iqacts-sel"); if(sl) sl.textContent=iqcPickLabel(IR);   /* 手机底部操作栏上写「选中的是哪一批」 */
}
/* 外壳只建一次（勾选框 + 空的实测容器 + 增加按钮）；里面几排是变的，
   每次 iqcPaintItems() 重画。 */
function iqcBuildItems(){
  const host=$("#iqitems"); host.innerHTML="";
  IQC_ITEMS.forEach(it=>{
    const row=el("div","iqirow"); row.dataset.k=it.k;
    row.innerHTML=
      '<div class="iqitop"><label class="tg"><input type="checkbox" data-on="'+it.k+'"> '+esc(it.zh)+
        /* it.un 是旧 Excel 的印尼语列名（KETEBALAN…）：英语界面只留单位 */
        ((LANG==="en" ? ({w:"KG",nw:"KG",mo:"%",oi:"%"})[it.k] : it.un) ? ' <small>'+esc(LANG==="en" ? ({w:"KG",nw:"KG",mo:"%",oi:"%"})[it.k] : it.un)+'</small>' : '')+'</label>'+
        /* 这一项在检验依据（大类 / 小类标准）里的技术要求，iqcPaintStdHints 填 */
        '<span class="iqstdh" data-sh="'+it.k+'" hidden></span></div>'+
      '<div class="iqibody">'+
        '<div class="iqms" data-ms="'+it.k+'"></div>'+
        '<button type="button" class="iqadd" data-add="'+it.k+'">＋ 增加一行</button>'+
      '</div>';
    host.appendChild(row);
  });
}
/* 「实际」不能用 number/decimal 键盘：尺寸填的是 28.2*28.4*147.2 这种复合值，
   而且历史数据里小数点常写成逗号（200,5），数字键盘打不出 * 也打不出逗号。
   「标准」同理。只有「数量」是真数字。 */
/* data-iqf，不是 data-f —— 成品检验在 document 上挂了一个全局委托监听
   `if(t.matches("[data-f]")) R.fields[t.dataset.f]=t.value; save();`，
   任何板块只要用了 data-f，打的字就会被写进**成品检验当前那份报告**的
   fields 里，还顺带 bump 它的 updatedAt 同步上服务端。2026-08-12 实测
   复现过：在来料检验的「数量」里打 999，fqc 记录里凭空多出 qty:"999"。
   check-isolation.js 现在会拦这类全局委托属性，别再用回 data-f。 */
function iqcRowHtml(k,i,d,many){
  const f=(name,label,extra,val)=>
    '<label class="iqfield"><span>'+label+'</span><input data-iqf="'+name+'" data-k="'+k+'" data-i="'+i+'"'+
    (extra||'')+' value="'+esc(val!=null?val:(d[name]||""))+'"></label>';
  const fixed=IQC_FIXED_STD[k];
  return '<div class="iqm" data-k="'+k+'" data-i="'+i+'">'+
    '<div class="iqmf">'+
      f("qty","检查数量",' inputmode="decimal"')+     /* 原来叫「数量」，用户 2026-11-20 改 */
      (fixed ? f("std","标准",' class="iqfixed" readonly tabindex="-1" title="标准固定，不可修改"',tr(fixed))
             : f("std","标准"))+
      f("actual","实际")+
      '<label class="iqfield"><span>结论</span><select class="iqres'+(d.result==="reject"?" reject":"")+
        '" data-iqf="result" data-k="'+k+'" data-i="'+i+'">'+
        '<option value="accept"'+(d.result!=="reject"?" selected":"")+'>合格</option>'+
        '<option value="reject"'+(d.result==="reject"?" selected":"")+'>不合格</option></select></label>'+
      f("remark","异常描述")+
      f("action","处理")+
    '</div>'+
    (many?'<button type="button" class="iqdel" data-del="'+k+'" data-i="'+i+'" title="删除该行">✕</button>':'')+
  '</div>';
}
function iqcPaintHead(){
  $("#iq-date").value=toDateInput(IR.fields.date);
  $("#iq-place").value=iqcPlaceOf(IR);
  $("#iq-supplier").value=IR.fields.supplier||"";
  $("#iq-container").value=IR.fields.container||"";
  $("#iq-code").value=IR.fields.code||"";
  $("#iq-cat").value=IR.fields.cat||"";
  $("#iq-name").value=IR.fields.name||"";
  $("#iq-spec").value=IR.fields.spec||"";
  $("#iq-unit").value=IR.fields.unit||"";
  $("#iq-qty").value=IR.fields.qty||"";
  $("#iq-inspector").value=IR.fields.inspector||"";
  $("#iq-no").value=(IR.iqc||{}).no||"";
  $("#iq-fb").value=(IR.iqc||{}).fb||"";
  $("#iq-no").placeholder=tr("打印时自动编号");
  iqcPaintStd();
}
/* 「检验依据」下拉：第一项「自动」写出自动套到的那份；再列全部大类 / 小类；最后「不套标准」 */
function iqcPaintStd(){
  const sel=$("#iq-std"); if(!sel || !IR) return;
  const auto=iqcStdAuto(IR), k=(IR.iqc||{}).stdk||"";
  const seen=new Set();
  /* 标准名称、参考条款**不翻**，印尼语下照样中文（用户 2026-11-21）；只有技术要求翻
     （见 iqcPaintStdHints）。 */
  sel.innerHTML='<option value="">'+esc(auto ? tr("自动：")+"《"+auto.name+"》"+auto.no : tr("自动：没有对应的标准"))+'</option>'+
    IQC_STDS.filter(s=>{ const key=s.no; if(seen.has(key)) return false; seen.add(key); return true; })
      .map(s=>'<option value="'+s.k+'">'+esc(s.no+" "+s.name)+'</option>').join('')+
    '<option value="none">'+esc(tr("不套标准"))+'</option>';
  sel.value = (k==="none" || IQC_STD_BY_K[k]) ? k : "";
  iqcPaintStdHints();
}
/* 每个检查项旁边的小字：「技术要求：±3g/㎡（15~80g）」，这一项标准里没写就不显示 */
function iqcPaintStdHints(){
  const s=IR && iqcStdOf(IR);
  document.querySelectorAll("#iqitems .iqstdh").forEach(h=>{
    const r=s && s.it[h.dataset.sh];
    h.hidden=!r;
    h.textContent = r ? tr("技术要求：")+tr(r[1]) : "";
    h.title = r ? s.no+" "+r[0] : "";   /* 参考条款不翻（用户 2026-11-21） */
  });
}
function iqcPaintItems(){
  IQC_ITEMS.forEach(it=>{
    const row=$('.iqirow[data-k="'+it.k+'"]'); if(!row) return;
    const d=IR.iqc.items[it.k]=iqcNormItem(IR.iqc.items[it.k]);
    iqcFixStd(it.k, d);
    row.classList.toggle("on",!!d.on);
    $('[data-on="'+it.k+'"]',row).checked=!!d.on;
    const many=d.rows.length>1;
    $('[data-ms="'+it.k+'"]',row).innerHTML=
      d.rows.map((r,i)=>iqcRowHtml(it.k,i,r,many)).join('');
  });
  iqcPaintStdHints();
  iqcPaintVerdict();
}
function iqcPaintVerdict(){
  const auto=iqcAutoVerdict(IR), v=iqcVerdict(IR), b=$("#iqverdict");
  b.textContent = v==="accept"?"合格":v==="reject"?"不合格":"待检查";
  b.className="iqbadge "+(v==="accept"?"ok":v==="reject"?"no":"na");
  const ov=(IR.iqc||{}).override||"";
  $("#iqoverride").value=ov;
  /* 理由框只在"改判结果跟自动判定不一样"时出现：选了改判但结果本来就一样，
     没什么好解释的 */
  $("#iqwhywrap").hidden = !(ov && ov!==auto);
  $("#iqwhy").value=(IR.iqc||{}).why||"";
}
$("#iqoverride").addEventListener("change",e=>{
  IR.iqc.override=e.target.value;
  if(!e.target.value) IR.iqc.why="";
  iqcPaintVerdict(); iqcSave();
});
$("#iqwhy").addEventListener("input",e=>{ IR.iqc.why=e.target.value; iqcSave(); });
$("#iq-fb").addEventListener("input",e=>{ IR.iqc.fb=e.target.value; iqcSave(); });
$("#iqprt").addEventListener("click",iqcPrint);
function iqcPaintAll(){
  iqcPaintHead(); iqcPaintItems(); iqcRelabel(); iqBuildPhotoGrid();
  paintLockUI(IR, "#iqcv", "#ilockbtn", "#ilockbar");
}
lockGate("#iqcv", ()=>!!(IR && IR.locked));
/* 提交时列出没填的（允许提交，2026-12-29） */
function iqcMissing(rec){
  const f=rec.fields||{}, on=IQC_ITEMS.some(it=>((rec.iqc.items||{})[it.k]||{}).on);
  return lockMissing([[f.date,"日期","Tanggal","Date"],[f.supplier,"供应商","Supplier","Supplier"],[(f.code||"")+(f.name||""),"品号 / 品名","Kode / nama barang","Item code / name"],
      [f.qty,"进料数量","Jumlah masuk","Incoming qty"],[f.inspector,"检验员","Inspektor","Inspector"]],
    on ? [] : [L3("未勾选任何检查项，结论为「待检查」。","Belum ada item pemeriksaan yang dicentang, hasilnya \"belum diperiksa\".","No check item is ticked, so the result stays \"not inspected\".")]);
}
$("#ilockbtn").addEventListener("click",async()=>{
  if(!(await lockAsk(IR, IR && !IR.locked ? iqcMissing(IR) : "", ()=>IR))) return;
  iqcSave();
  paintLockUI(IR, "#iqcv", "#ilockbtn", "#ilockbar");
  if(IR.locked) await iqcEnsureNo(true);      /* 锁定时编好报告编号，见 iqcEnsureNo */
});
/* 本机一条来料批次都没有：垫一份不入库的空白，停在记录表（见 GHOST） */
function iqcNone(){
  IR=ghost(iqcBlank());
  iqcPaintAll(); iqcShow("rec");
}
async function iqcLoad(id){
  const rec=await recRead(id);
  iqClearURLs();              /* 换记录必须清，跟防火 FT_URLS 同理 */
  IR = rec || iqcBlank();
  if(!IR.iqc) IR.iqc={items:{}};
  IR.photos=IR.photos||{}; IR.photoOps=IR.photoOps||{}; IR.serverPhotos=IR.serverPhotos||{};
  IQC_ITEMS.forEach(it=>{ if(!IR.iqc.items[it.k]) IR.iqc.items[it.k]=iqcBlankItem(); });
  iqcPaintAll();
  /* 录入页开着才下照片；记录表点一行只是在挑，切到录入页时 iqcShow 再补（同装柜 / 防火的 skipPhotos） */
  if(!$("#iqcv").hidden) iqHydrate();
}

/* ── 照片（用户 2026-12-03）：照抄防火「测试照片」────────────────────
   槽位：固定两格 iq_p1 / iq_p2（用户 2026-12-03 定默认 2 格），加出来的 iq_x<n>_<时间戳>。
   2026-12-07 起有照片就印进来料检验报告（iqcBuildSheet 的「四、检验照片」，结论顺延成五）。 */
const IQ_URLS = {};
function iqSetURL(k, url){
  if(IQ_URLS[k]) URL.revokeObjectURL(IQ_URLS[k]);
  if(url) IQ_URLS[k]=url; else delete IQ_URLS[k];
}
function iqClearURLs(){ Object.keys(IQ_URLS).forEach(k=>iqSetURL(k,null)); }
const IQ_PHOTO_FIXED=["p1","p2"];
/* 加出来的格子按建格时间排（键里 _ 后面那段）—— 计数器每次开页面从 1 重来，按字面排会乱序 */
const iqXAt = k => +(String(k).split("_")[1]||0);
function iqPhotoKeys(){
  if(!IR) return [];
  const keys=new Set(Object.keys(IR.photos||{}).filter(k=>k.startsWith("iq_")).map(k=>k.slice(3)));
  IQ_PHOTO_FIXED.forEach(k=>keys.add(k));
  return [...keys].sort((a,b)=>{
    const ia=IQ_PHOTO_FIXED.indexOf(a), ib=IQ_PHOTO_FIXED.indexOf(b);
    if(ia>=0 || ib>=0) return (ia<0?9:ia)-(ib<0?9:ib);
    return (iqXAt(a)-iqXAt(b)) || (a<b?-1:a>b?1:0);
  });
}
const iqCanEdit = () => !!IR && !IR.locked && !isViewer() && !isGhost(IR);
/* 这一格有没有照片：本机有，或者服务器上有、还没下下来（加载中 / 没下载下来也算有） */
const iqSlotFilled = k => !!(IR && (IR.photos["iq_"+k] || (IR.serverPhotos||{})["iq_"+k]));
let iqPhotoCounter=0, iqPendingSlot=null;
function iqMakePhotoBox(k){
  const box=document.createElement("div");
  const extra=!IQ_PHOTO_FIXED.includes(k);    /* 加出来的格子：空着也有 ✕，空格再点 ✕ 连格子去掉 */
  box.className="iqpbox"+(extra?" xslot":""); box.title=iqCanEdit()?tr("点击上传或拖入照片"):tr("点击查看");
  box.dataset.iqslot=k;
  box.innerHTML='<img alt=""><span class="iqplabel">'+UI_ICO.cam+'<span>'+esc(tr("添加照片"))+'</span></span><button type="button" class="iqpdel" title="'+esc(tr(extra && !iqSlotFilled(k)?"移除该格":"删除照片"))+'">✕</button>';
  iqBindPhotoBox(box,k);
  return box;
}
function iqLbOpen(k){
  const cells=[...document.querySelectorAll("#iq-photo-wrap .iqpbox.has")];
  const keys=iqPhotoKeys();
  lbShow(cells.map(b=>({ src:b.querySelector("img").getAttribute("src"),
    cap:tr("照片")+" "+(keys.indexOf(b.dataset.iqslot)+1) })), cells.findIndex(b=>b.dataset.iqslot===k));
}
async function iqPutFile(k, f){
  const id=IR.id;
  try{
    const blob=await ftPrepFile(f), sk="iq_"+k;   /* 压到 1400px，超 8MB 当场拒收（同防火） */
    if(!IR || IR.id!==id || IR.locked) return photoGone();      /* 压图的工夫换了批次 / 锁上了 */
    IR.photos[sk]=blob; IR.photoOps[sk]="put";
    iqSetURL(k, URL.createObjectURL(blob));
    iqBuildPhotoGrid(); iqcSave();
  }catch(err){ toast(ftFileErr(err), 7000); }
}
function iqBindPhotoBox(box,k){
  box.addEventListener("click",e=>{
    if(e.target.closest(".iqpdel")) return;
    if(box.classList.contains("has")) return iqLbOpen(k);     /* 锁定 / 观察者也能看 */
    if(!iqCanEdit()) return;
    if(box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    iqPendingSlot=k; $("#iqpick").value=""; $("#iqpick").click();
  });
  $(".iqpdel",box).addEventListener("click",e=>{
    e.stopPropagation();
    if(!iqCanEdit()) return;
    const sk="iq_"+k;
    /* 点两次（用户 2026-12-04）：有照片先只删照片；加出来的格子空了再点一次 ✕ 才连格子去掉。
       留 null 占位，iqPhotoKeys 才认得这一格；固定格删了键也会被补回来 */
    if(!IQ_PHOTO_FIXED.includes(k) && iqSlotFilled(k)) IR.photos[sk]=null; else delete IR.photos[sk];
    IR.photoOps[sk]="del"; delete IR.serverPhotos[sk];
    iqSetURL(k,null);
    iqBuildPhotoGrid(); iqcSave();
  });
  box.addEventListener("dragover",e=>{ e.preventDefault(); if(!iqCanEdit()) return; box.classList.add("dragover"); });
  box.addEventListener("dragleave",()=>{ box.classList.remove("dragover"); });
  box.addEventListener("drop",e=>{
    e.preventDefault(); box.classList.remove("dragover");
    if(!iqCanEdit()||DRAG_INSIDE) return;
    if(box.classList.contains("has") || box.classList.contains("ploading") || box.classList.contains("pmissing")) return;
    const f=e.dataTransfer.files[0];
    if(f && f.type.startsWith("image/")) iqPutFile(k, f);
  });
}
function iqBuildPhotoGrid(){
  const wrap=$("#iq-photo-wrap"), addBtn=$("#iq-photo-add");
  if(!wrap || !IR) return;
  wrap.querySelectorAll(".iqpbox:not(.iqpbox-add)").forEach(el=>el.remove());
  const keys=iqPhotoKeys();
  keys.forEach(k=>{
    const box=iqMakePhotoBox(k), blob=IR.photos["iq_"+k];
    paintPhotoWait(box, IR, "iq_"+k);
    if(blob){
      const url=IQ_URLS[k]||(IQ_URLS[k]=URL.createObjectURL(blob));
      $("img",box).src=url; box.classList.add("has");
    }
    wrap.insertBefore(box,addBtn);
  });
  addBtn.hidden = keys.some(k=>!iqSlotFilled(k));   /* 还有空格子就不再多给一格 */
}
/* hydratePhotos 一张到就补一格（同 ftPaintSlot）；格子还不存在（别的设备加的）就整块重建 */
function iqPaintSlot(slot){
  if(!IR || !String(slot).startsWith("iq_")) return;
  const k=slot.slice(3);
  const box=$('#iq-photo-wrap .iqpbox[data-iqslot="'+CSS.escape(k)+'"]');
  if(!box) return iqBuildPhotoGrid();
  const blob=IR.photos[slot];
  paintPhotoWait(box, IR, slot);
  if(!blob){ $("img",box).src=""; box.classList.remove("has"); return; }
  iqSetURL(k, URL.createObjectURL(blob));
  $("img",box).src=IQ_URLS[k]; box.classList.add("has");
  /* 补下载填满了最后一个空格：末尾那格要露出来（原来只在整格重建时算，2026-12-18 审查） */
  $("#iq-photo-add").hidden = iqPhotoKeys().some(x=>!iqSlotFilled(x));
}
function iqHydrate(){
  if(!SYNC.enabled || !IR || !IR.id || isGhost(IR)) return;
  hydratePhotos(IR.id);       /* 逐张回来时 hydratePhotos 自己调 iqPaintSlot */
}
/* 末尾这一格（用户 2026-12-18：「最后一张照片能不能都按测试这种这样做，这样就不需要单独做一个增加按钮了」）：
   长得跟空照片格一样，点它或往里拖照片，就多出一格放这张；**选了文件才建格**，取消不留空格子。
   还有空着的格子（固定格没拍、或删了照片的加出来的格）时不显示，免得一排两个空格。
   锁定时仍由 CSS（.locked .xxx-add）藏起来。 */
$("#iq-photo-add").addEventListener("click",()=>{
  if(!iqCanEdit()) return;
  iqPendingSlot="x"+(++iqPhotoCounter)+"_"+Date.now();
  $("#iqpick").value=""; $("#iqpick").click();
});
$("#iq-photo-add").addEventListener("dragover",e=>{ e.preventDefault(); if(iqCanEdit()) e.currentTarget.classList.add("dragover"); });
$("#iq-photo-add").addEventListener("dragleave",e=>{ e.currentTarget.classList.remove("dragover"); });
$("#iq-photo-add").addEventListener("drop",e=>{
  e.preventDefault(); e.currentTarget.classList.remove("dragover");
  if(!iqCanEdit()||DRAG_INSIDE) return;
  const f=e.dataTransfer.files[0];
  if(f && f.type.startsWith("image/")) iqPutFile("x"+(++iqPhotoCounter)+"_"+Date.now(), f);
});
$("#iqpick").addEventListener("change",e=>{
  const f=e.target.files[0], k=iqPendingSlot; iqPendingSlot=null;
  if(f && k && iqCanEdit()) iqPutFile(k, f);
});
async function enterIqc(recordId){
  CURRENT="iqc";
  showBox("#iqc");
  /* 落在哪一屏必须在**第一个 await 之前**就定下来（见 enterModule 的注释）：
     先显示录入页、等数据读完再切到记录表，用户会看见录入页闪一下。 */
  if(recordId) unghost(IR);
  irecShow(!recordId);
  document.title=tr("荣升家居 · 来料检验");
  iqcBuildItems();
  await loadIqcMat();
  imatCount();
  await iqcFillCatFilter();
  try{
    if(recordId){ await iqcLoad(recordId); }
    else{
      const mine=(await metaAll()).filter(m=>m.type==="iqc")
        .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(mine.length) await iqcLoad(rowNext("iqc",mine));
      else iqcNone();
    }
  }catch(e){ iqcNone(); }
  paintSync(); scheduleSync(300);
}

/* ── wiring ───────────────────────────────────────────────────────── */
$("#iback").addEventListener("click",()=>{
  if($("#irec").hidden) iqcShow("rec");          /* 先退回记录表 */
  else location.hash="#/";                 /* 已经在记录表了，才回首页 */
});
$("#isync").addEventListener("click",syncTap);
$("#inew").addEventListener("click",async()=>{
  /* 新批次**只带今天的进料日期**（iqcBlank() 给的），别的一格都不带
     （2026-08-31 改，五个板块统一成这个规矩）。

     原来照抄供应商/柜号/检验员，理由是"同一批柜连着录好几个品号更省事"。
     省下的那几秒不值：抄过来的值看着像已经填好了，人扫一眼就往下走 ——
     换了柜还顶着上一柜的柜号、换了供应商还顶着上一家，错了也不容易发现。
     留空则一眼就知道还没填。

     另一半好处在 isBlankReport()：这几格现在有值就一定是人填的，空批次
     清理才判得准。 */
  IR=iqcBlank();
  iqcPaintAll(); await recNew(IR);
  irecShow(false);        /* 新建就是要填它，直接进录入页 */
  toast(tr("新批次已创建"));
});
$("#idel").addEventListener("click",async()=>{
  if(!IR) return;
  if(!(await uiConfirm(tr("确定删除该批记录？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(IR);
  const mine=(await metaAll()).filter(m=>m.type==="iqc")
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await iqcLoad(rowNext("iqc",mine));
  else iqcNone();   /* 删的是最后一条：不再补一条空白 */
  if(!$("#irec").hidden) await irecRender();
  toast(tr("已删除"));
});
/* meta 行用 itemNo/po（iqcSave 把 品号/供应商 镜像过去的），整条记录用
   fields.code/supplier —— 两边都兜住（手机底部操作栏上「选中的是哪一批」用它） */
function iqcPickLabel(m){
  const f=m.fields||m;
  const a=(f.itemNo||f.code||"").trim()||tr("未填品号");
  const b=(f.po||f.supplier||"").trim();
  return a+(b?" · "+b:"");
}

$("#iq-date").addEventListener("change",e=>{ IR.fields.date=fromDateInput(e.target.value); iqcSave(); });
$("#iq-place").addEventListener("change",e=>{ IR.fields.place=e.target.value; iqcSave(); });
[["iq-supplier","supplier"],["iq-container","container"],["iq-cat","cat"],["iq-name","name"],
 ["iq-spec","spec"],["iq-unit","unit"],["iq-qty","qty"],["iq-inspector","inspector"]].forEach(([id,k])=>{
  $("#"+id).addEventListener("input",e=>{
    IR.fields[k]=e.target.value; iqcSave();
    if(k==="cat"||k==="name") iqcPaintStd();      /* 类别 / 名称一改，自动套的标准跟着变 */
  });
});
$("#iq-no").addEventListener("input",e=>{ IR.iqc.no=e.target.value.trim(); iqcSave(); });
$("#iq-std").addEventListener("change",e=>{ IR.iqc.stdk=e.target.value; iqcPaintStdHints(); iqcSave(); });
$("#iq-code").addEventListener("input",e=>{
  iqcCodeSwap(e.target.value); iqcSave();
  iqcSuggShow(iqcMatSearch(e.target.value));
});
/* 手动改品号：原品号自动带出来的类别 / 名称 / 规格 / 单位没人改过的清掉，新品号在资料里的重新带（2026-12-29）。
   人自己改过、跟资料不一样的不动 */
function iqcCodeSwap(code){
  const f=IR.fields, was=IQC_MAT_BY_CODE[String(f.code||"").trim()], now=IQC_MAT_BY_CODE[String(code||"").trim()];
  f.code=code; if(was===now) return;
  ["cat","name","spec","unit"].forEach((k,i)=>{
    if(was && was[i+1] && f[k]===was[i+1]) f[k]="";
    if(now && !String(f[k]||"").trim()) f[k]=now[i+1]||"";
  });
  iqcPaintHead(); iqcPaintStd();
}
$("#iq-code").addEventListener("focus",e=>{ if(e.target.value.trim()) iqcSuggShow(iqcMatSearch(e.target.value)); });
$("#iq-sugg").addEventListener("mousedown",e=>{     /* mousedown beats the input's blur */
  const row=e.target.closest("[data-code]"); if(!row) return;
  const m=IQC_MAT_BY_CODE[row.dataset.code]; if(!m) return;
  IR.fields.code=m[0]; IR.fields.cat=m[1]; IR.fields.name=m[2]; IR.fields.spec=m[3]||""; IR.fields.unit=m[4]||"";
  iqcPaintHead(); iqcSuggClose(); iqcSave();
});
document.addEventListener("click",e=>{
  if(!e.target.closest("#iq-code") && !e.target.closest("#iq-sugg")) iqcSuggClose();
});
$("#iqitems").addEventListener("change",e=>{
  const t=e.target;
  if(t.matches("[data-on]")){
    IR.iqc.items[t.dataset.on].on=t.checked;
    iqcFixStd(t.dataset.on, IR.iqc.items[t.dataset.on]);
    t.closest(".iqirow").classList.toggle("on",t.checked);
    iqcPaintVerdict(); iqcSave();
  }else if(t.matches("select.iqres")){
    IR.iqc.items[t.dataset.k].rows[+t.dataset.i].result=t.value;
    t.classList.toggle("reject",t.value==="reject");
    iqcPaintVerdict(); iqcSave();
  }
});
$("#iqitems").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("input[data-iqf]")) return;
  IR.iqc.items[t.dataset.k].rows[+t.dataset.i][t.dataset.iqf]=t.value;
  iqcSave();
});
$("#iqitems").addEventListener("click",e=>{
  const add=e.target.closest("[data-add]");
  if(add){
    const rows=IR.iqc.items[add.dataset.add].rows, prev=rows[rows.length-1]||{};
    /* 标准和数量整批不变（历史数据里同一检查项的标准从来没变过），带过来省得
       每一排重敲；实际/结论/异常/处理是每包各自的，留空 */
    const r=iqcBlankRow(); r.std=prev.std||""; r.qty=prev.qty||"";
    rows.push(r);
    iqcPaintItems(); iqcSave();
    /* 光标直接落到新那排的「实际」上——加一排就是要马上填它 */
    const f=$('[data-iqf="actual"][data-k="'+add.dataset.add+'"][data-i="'+(rows.length-1)+'"]');
    if(f) f.focus();
    return;
  }
  const del=e.target.closest("[data-del]");
  if(del){
    const rows=IR.iqc.items[del.dataset.del].rows;
    if(rows.length<=1) return;              /* 最后一排不给删，删光了没法填 */
    rows.splice(+del.dataset.i,1);
    iqcPaintItems(); iqcSave();
  }
});

