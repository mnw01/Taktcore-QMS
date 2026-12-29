/* ── 装柜检验：常量 ───────────────────────────────────────────────────
   照抄「装柜清单模板.xlsx」上那 10 项，文字一字不改（打印件要跟纸质版对得上）。
   照片按用户要求收成三组，不是原表那 8 个固定节点——原表 8 项本来也只是打勾
   说"拍了"，照片在表外；三组各留若干格、可以继续加，更贴近现场。 */
const OQC_CHECKS=[
  ["c1","对货柜进行喷淋测试，检查是否漏水。"],
  ["c2","外箱标签无漏贴、错贴、贴错位。"],
  ["c3","外箱标签应与纸箱及产品型号一致。"],
  ["c4","纸箱应无破损、严重变形。"],
  ["c5","装柜需按照装柜图要求摆放。"],
  ["c6","柜内需要放置干燥剂。"],
  ["c7","货物的型号、数量应与出货单一致。"],
  ["c8","装柜后如有较大缝隙需用填充物塞满。"],
  ["c9","柜号、封号要与PMC提供的信息一致"],
  ["c10","在装完货后，柜门处加装防护网"]
];
/* 数据分析「不合格项分析」用的说法（用户 2026-10-30：直接用上面的要求原文，放在「不合格项」
   下面读着像反话）。照成品 FQC_ITEM_SHORT 的做法：写成不合格时的样子，悬停看原文要求。 */
const OQC_ITEM_SHORT={
  c1:"喷淋测试漏水",
  c2:"外箱标签漏贴/错贴/贴错位",
  c3:"外箱标签与纸箱/型号不符",
  c4:"纸箱破损/严重变形",
  c5:"未按装柜图摆放",
  c6:"柜内未放干燥剂",
  c7:"型号/数量与出货单不符",
  c8:"缝隙未用填充物塞满",
  c9:"柜号/封号与PMC信息不符",
  c10:"柜门处未加防护网",
};
const OQC_PGROUPS=[
  {k:"empty", zh:"空柜检查", n:4, tip:"装货前的空柜状态"},
  {k:"during",zh:"装柜过程", n:6, tip:"装到一半 / 2/3 / 装满"},
  {k:"seal",  zh:"封柜检查", n:4, tip:"关一半门 / 门全关 / 封条条码 / 整体"}
];
const OQ_SLOT=(g,i)=>"oq-"+g+"-"+i;
function oqcBlankGoods(){ return {po:"",inv:"",kecil:"",sku:"",plan:"",actual:"",dept:"",order:"",remark:""}; }
function oqcBlank(){
  const checks={}; OQC_CHECKS.forEach(([k])=>{ checks[k]={r:"",note:""}; });
  const pn={};    OQC_PGROUPS.forEach(g=>{ pn[g.k]=g.n; });
  return {
    id:uid(), type:"oqc", updatedAt:Date.now(), syncedAt:0,
    fields:{ container:"", seal:"", podi:"", date:today(), carrier:"", inspector:"", itemNo:"", po:"" },
    oqc:{ goods:[], checks, pn, remark:"", opinion:"" },
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}
  };
}
/* 从服务端拉下来 / 老版本存的记录，形状补齐，后面的代码只认一种形状 */
function oqcNorm(rec){
  if(!rec.oqc) rec.oqc={};
  const o=rec.oqc;
  if(!Array.isArray(o.goods)) o.goods=[];
  o.goods=o.goods.map(g=>Object.assign(oqcBlankGoods(),g||{}));
  if(!o.checks) o.checks={};
  OQC_CHECKS.forEach(([k])=>{
    const c=o.checks[k];
    o.checks[k] = (c && typeof c==="object") ? {r:c.r||"",note:c.note||""} : {r:"",note:""};
  });
  if(!o.pn) o.pn={};
  OQC_PGROUPS.forEach(g=>{ o.pn[g.k]=Math.max(g.n, +o.pn[g.k]||0); });
  oqcFitPn(rec);
  o.remark=o.remark||""; o.opinion=o.opinion||"";
  return rec;
}
/* 格数至少要盖住手上 / 服务器上已有照片的那几格（用户 2026-11-26）。
   pn 跟着整条记录 last-write-wins：一台拿着旧版本的设备一保存，格数就退回去，
   后面那几格的照片明明在服务器上，格子没了就显示不出来。PO-柜9967：员工手机拍了
   8 张空柜照，管理员电脑上那份还是 4 格，16:22 一保存，第 5～8 张就看不见了；
   全库当时有 51 条柜是这样。这里只在内存里补，不触发保存 —— 自动保存会把
   updatedAt 推新，反过来去盖别人。返回是否改了格数。 */
function oqcFitPn(rec){
  const o=rec.oqc||{}, pn=o.pn||{};
  let changed=false;
  const keys=Object.keys(rec.photos||{}).concat(Object.keys(rec.serverPhotos||{}));
  keys.forEach(k=>{
    const m=/^oq-([a-z]+)-(\d+)$/.exec(k);
    if(!m || !(m[1] in pn)) return;
    if(+m[2]+1>pn[m[1]]){ pn[m[1]]=+m[2]+1; changed=true; }
  });
  return changed;
}
/* "" = 一项都还没判（记录表显示"待检查"）；任一项 × → 不合格；否则合格。
   跟来料检验一个口径：不给"什么都没做默认合格"，那样导进来还没人碰的柜
   会在记录表里显示成合格，误导。 */
/* 自动判定（不含人工改判） */
function oqcAutoVerdict(rec){
  const c=(rec.oqc||{}).checks||{};
  const vals=OQC_CHECKS.map(([k])=>(c[k]||{}).r).filter(Boolean);
  if(!vals.length) return "";
  return vals.some(v=>v==="ng") ? "reject" : "accept";
}
/* 对外的判定 = 有人工改判就用改判的。记录表、metaOf、打印件都走这个。 */
const oqcVerdict = rec => ((rec.oqc||{}).override || oqcAutoVerdict(rec));
const oqcMismatch=g=>{
  const p=lnum(g.plan), a=lnum(g.actual);
  return p!=null && a!=null && p!==a;
};
/* 一行还没填实际数量不算"对不上"（只是还没装），但汇总文字也不能说"全部相符"
   ——刚导进来一个实际都没填的柜显示"全部相符"会让人以为已经核对过了 */
function oqcGSum(gs){
  let plan=0, act=0, bad=0, filled=0;
  gs.forEach(g=>{
    plan+=lnum(g.plan)||0; act+=lnum(g.actual)||0;
    if(String(g.actual||"").trim()) filled++;
    if(oqcMismatch(g)) bad++;
  });
  const tail = !filled ? "　"+tr("实际未填")
             : bad ? "　"+bad+" "+tr("行不符")
             : filled<gs.length ? "　"+tr("已填")+" "+filled+"/"+gs.length+" "+tr("行")+tr("，均相符")
             : "　"+tr("全部相符");
  return { plan, act, bad, filled,
           text: gs.length ? gs.length+" "+tr("行")+"　"+tr("计划")+" "+nfmt(plan)+
                             "　"+tr("实际")+" "+nfmt(act)+tail : "" };
}

let OR=null;               /* 当前打开的柜 */
let OQ_URLS={};            /* slot -> objectURL，本板块自己一份，不跟 fqc 的 urls 混用 */
let OQ_BLOBS={};           /* slot -> 上次拿来生成 URL 的那个 Blob，用来判「图没变」 */
/* 图没换就沿用同一个 objectURL。换 URL = 浏览器要把这张图从头解码一遍：
   一轮重画 14 张全换就是 14 次重解码，实测占了整轮 16ms 里的绝大部分（DOM 那
   点拆建反而便宜）。而且解码跑到一半再被下一轮打断，就是 iOS Safari 上那个
   破图问号。force 只给 onerror 兜底用 —— 那时候恰恰需要一个新 URL 重试。 */
function oqSetURL(k,blob,force){
  if(!force && blob && OQ_BLOBS[k]===blob) return OQ_URLS[k];
  if(OQ_URLS[k]) URL.revokeObjectURL(OQ_URLS[k]);
  OQ_BLOBS[k]= blob || null;
  OQ_URLS[k]= blob ? URL.createObjectURL(blob) : null;
  return OQ_URLS[k];
}
/* 一个柜的 PO/DI —— 明细里去重后拼起来（通常就一个，偶尔一柜拼几个 PO）。
   柜选择器、记录表第一列、打印报告的标题都用它。 */
function oqcPodi(rec){
  const seen=[];
  ((rec.oqc||{}).goods||[]).forEach(g=>{
    const v=String(g.po||"").trim();
    if(v && seen.indexOf(v)<0) seen.push(v);
  });
  return seen.join(" / ");
}
function oqcSave(){
  if(!OR) return;
  OR.fields.podi=oqcPodi(OR);
  OR.fields.itemNo=OR.fields.container||"";
  OR.fields.po=OR.fields.podi||"";
  OR.updatedAt=recStamp(OR);
  return saveSoon(OR, 400, async()=>{
    oqcRelabel(); scheduleSync();
    if(!$("#orec").hidden) await orecRender();
  });
}
/* 显示「PO/DI · 柜号」——封条号不放这里，选柜的时候认的是 PO 和柜号 */
function oqcPickLabel(m){
  const f=m.fields||m;
  const podi=(f.podi||"").trim();
  const cont=(f.container||f.itemNo||"").trim()||tr("未填柜号");   /* 同上：拼接串翻不动，得在这儿过 tr() */
  return (podi?podi+" · ":"")+cont;
}
function oqcRelabel(){
  const lb=$("#oacts-sel"); if(lb) lb.textContent=oqcPickLabel(OR);
}

/* ── 装柜检验：画界面 ─────────────────────────────────────────────── */
function oqcPaintHead(){
  $("#oq-container").value=OR.fields.container||"";
  $("#oq-seal").value=OR.fields.seal||"";
  $("#oq-date").value=toDateInput(OR.fields.date);
  $("#oq-carrier").value=OR.fields.carrier||"";
  $("#oq-inspector").value=OR.fields.inspector||"";
  $("#oq-remark").value=OR.oqc.remark||"";
  $("#oq-opinion").value=OR.oqc.opinion||"";
}
/* 列顺序：PO KECIL 和 类型 对调过（2026-08-12 用户要求）。存储键仍然是 dept
   ——只换了显示位置和表头文字，不动键名，否则已导入的记录会丢这一列。 */
const OQ_GCOLS=[["po","PO/DI",90],["inv","INVOICE",100],["dept","类型",100],
  ["sku","型号",150],["plan","计划",60],["actual","实际",60],
  ["kecil","PO KECIL",90],["order","装柜顺序",90],["remark","备注",110]];
/* 装柜顺序是 1~20 的下拉，不是自由输入——现场就是按顺序编号，手打容易打错也
   容易打成 "1 " 这种带空格的值。保留一个空选项（还没排序）；万一老数据里存了
   范围外的值，额外补一个选项进去，免得打开记录时被下拉悄悄清空。 */
function oqcOrderSelect(gi,cur){
  cur=String(cur==null?"":cur).trim();
  let opts='<option value=""></option>';
  let seen=false;
  for(let i=1;i<=20;i++){
    const v=String(i);
    if(v===cur) seen=true;
    opts+='<option value="'+v+'"'+(v===cur?' selected':'')+'>'+v+'</option>';
  }
  if(cur && !seen) opts+='<option value="'+esc(cur)+'" selected>'+esc(cur)+'</option>';
  return '<td><select data-og="order" data-gi="'+gi+'">'+opts+'</select></td>';
}
function oqcPaintGoods(){
  const gs=OR.oqc.goods;
  const cell=(gi,k,w)=> k==="order" ? oqcOrderSelect(gi,gs[gi].order)
    : '<td class="'+((k==="plan"||k==="actual")?"num "+(k==="actual"?"act":""):"")+'">'+
      /* 型号和类型走共用的产品基础资料弹层：点开是完整清单，打字变模糊搜索。
         手工加的那一行最需要，导进来的行改起来也方便。 */
      '<input data-og="'+k+'" data-gi="'+gi+'"'+
      (k==="sku" ? ' data-pm="model" autocomplete="off"' : k==="dept" ? ' data-pm="dept" autocomplete="off"' : '')+
      ' value="'+esc(gs[gi][k]||"")+'"></td>';
  const s=oqcGSum(gs), plan=s.plan, act=s.act, bad=s.bad;
  $("#oq-goods").innerHTML = !gs.length
    ? '<tbody><tr><td class="oqgempty">暂无货物明细，请在记录表点击「导入计划表」，或点击「＋ 增加一行」手动添加。</td></tr></tbody>'
    : '<thead><tr><th>#</th>'+OQ_GCOLS.map(([,zh,w])=>'<th style="min-width:'+w+'px">'+esc(zh)+'</th>').join('')+
      '<th></th></tr></thead><tbody>'+
      gs.map((g,gi)=>'<tr'+(oqcMismatch(g)?' class="diff"':'')+'><td class="c">'+(gi+1)+'</td>'+
        OQ_GCOLS.map(([k,,w])=>cell(gi,k,w)).join('')+
        '<td><button type="button" class="oqgdel" data-gdel="'+gi+'" title="删除该行">✕</button></td></tr>').join('')+
      '</tbody><tfoot><tr><td></td><td colspan="4" class="r">合计</td>'+
        '<td class="num">'+nfmt(plan)+'</td>'+
        '<td class="num'+(bad?' bad':'')+'">'+nfmt(act)+'</td>'+
        '<td colspan="4"></td></tr></tfoot>';
  $("#oq-gsum").textContent = s.text;
}
function oqcPaintChecks(){
  $("#oq-checks").innerHTML=OQC_CHECKS.map(([k,zh],i)=>{
    const c=OR.oqc.checks[k];
    return '<div class="oqcrow"><span class="n">'+(i+1)+'</span>'+
      '<span class="t">'+esc(zh)+'</span>'+
      '<span class="rr">'+
        '<button type="button" class="ok'+(c.r==="ok"?" on":"")+'" data-ov="ok" data-oc="'+k+'" title="合格">√</button>'+
        '<button type="button" class="ng'+(c.r==="ng"?" on":"")+'" data-ov="ng" data-oc="'+k+'" title="不合格">×</button>'+
      '</span>'+
      '<input class="note" data-onote="'+k+'" value="'+esc(c.note||"")+'" placeholder="'+
        (k==="c1"?"整柜货柜封号 / 备注":k==="c3"?"订单INV号 / 备注":"不合格请注明原因")+'"></div>';
  }).join('');
}
/* 照片格子跟成品那边一个路子：**建一次就不动了**，之后只逐格 oqcPaintSlot()。
   原来是每次重画都 $("#oq-photos").innerHTML=... 整块推倒，代价是 13 个 DOM 节点
   全换 + 13 个 blob URL 全部 revokeObjectURL 掉再重建。iOS Safari 上正在解码的
   那几张被这么一打断就停在破图问号上，不会自己恢复（2026-09-01 现场遇到）；
   顺带还会把正在输入的备注框销毁掉、丢焦点。

   装柜比成品麻烦的地方是格子数是动的（＋加一张 / −减一张，不同记录的 pn 也不同），
   成品那边 PHOTOS_1/1B/2 是写死的清单，mount 完就不用管。所以这里多一步：
   把每组的格子数补齐 / 从尾部裁掉，剩下的格子原地留着。 */
function oqcSlotNode(gk,zh,i){
  const k=OQ_SLOT(gk,i), s=document.createElement("div");
  s.className="oqslot";
  s.innerHTML='<div class="oqimg" data-os="'+k+'">'+
    '<img alt="">'+
    '<button type="button" class="oqcam" data-ocam="'+k+'"><span class="camico">'+UI_ICO.cam+'</span><span>'+esc(tr("拍照"))+'</span></button>'+
    '<button type="button" class="oqadd" data-oadd="'+k+'"><span>'+UI_ICO.plus+'</span><span>'+esc(tr("相册"))+'</span></button>'+
    '<button type="button" class="oqx" data-odel="'+k+'" title="'+esc(tr("删除"))+'">✕</button>'+
    '</div>'+
    '<input class="oqcapi" data-ocap="'+k+'" placeholder="'+esc(tr(zh)+' '+(i+1))+'">';
  return s;
}
/* 组的外壳（标题 + 网格 + ＋/− 那一格）只建一次，跟 mount($("#grid1"),PHOTOS_1) 对应 */
function oqcMountPhotos(){
  $("#oq-photos").innerHTML=OQC_PGROUPS.map(g=>
    '<div class="oqpg" data-opg="'+g.k+'"><div class="oqpgh"><b>'+esc(tr(g.zh))+'</b><span>'+esc(tr(g.tip))+'</span></div>'+
      '<div class="oqgrid">'+
        '<div class="oqpgctl">'+
          '<button type="button" data-opadd="'+g.k+'">'+esc(tr("＋ 加一张"))+'</button>'+
          '<button type="button" data-opdel="'+g.k+'">'+esc(tr("− 减一张"))+'</button>'+
        '</div>'+
      '</div></div>').join('');
}
oqcMountPhotos();
function oqcPaintPhotos(){
  OQC_PGROUPS.forEach(g=>{
    const grid=$('.oqpg[data-opg="'+g.k+'"] .oqgrid'); if(!grid) return;
    const ctl=$(".oqpgctl",grid), n=OR.oqc.pn[g.k];
    const cells=[...grid.querySelectorAll(".oqslot")];
    /* 多了从尾部收。收掉的格子要把它的 objectURL 一起撤掉，不然就漏了 */
    while(cells.length>n){
      const c=cells.pop(), box=$(".oqimg",c);
      if(box && box.dataset.os) oqSetURL(box.dataset.os,null);
      c.remove();
    }
    /* 少了就补在 ＋/− 那一格前面，保证控制格永远在最后 */
    for(let i=cells.length;i<n;i++) grid.insertBefore(oqcSlotNode(g.k,g.zh,i),ctl);
    /* 原来这个 disabled 是拼 HTML 时定死的，现在格子不重建了，要在这里更新 */
    const del=$('[data-opdel="'+g.k+'"]',grid); if(del) del.disabled = n<=g.n;
    for(let i=0;i<n;i++) oqcPaintSlot(OQ_SLOT(g.k,i));
  });
}
function oqcPaintSlot(k){
  const box=$('.oqimg[data-os="'+k+'"]'); if(!box) return;
  const img=$("img",box), blob=OR.photos[k];
  img.removeAttribute("data-retried");   /* 换了图就允许再兜底一次，见下面的 error 监听 */
  if(blob){ const u=oqSetURL(k,blob); if(img.getAttribute("src")!==u) img.src=u; box.classList.add("has"); }
  else { img.removeAttribute("src"); box.classList.remove("has"); oqSetURL(k,null); }
  paintPhotoWait(box, OR, k);
  const cap=$('.oqcapi[data-ocap="'+k+'"]'); if(cap) cap.value=OR.caps[k]||"";
}
function oqcPaintVerdict(){
  const auto=oqcAutoVerdict(OR), v=oqcVerdict(OR), b=$("#oq-verdict");
  b.textContent = v==="accept"?"合格":v==="reject"?"不合格":"待检查";
  b.className="oqbadge "+(v==="accept"?"ok":v==="reject"?"no":"na");
  const ov=(OR.oqc||{}).override||"";
  $("#oq-override").value=ov;
  $("#oq-whywrap").hidden = !(ov && ov!==auto);
  $("#oq-why").value=(OR.oqc||{}).why||"";
}
$("#oq-override").addEventListener("change",e=>{
  OR.oqc.override=e.target.value;
  if(!e.target.value) OR.oqc.why="";
  oqcPaintVerdict(); oqcSave();
});
$("#oq-why").addEventListener("input",e=>{ OR.oqc.why=e.target.value; oqcSave(); });
function oqcPaintAll(){
  oqcPaintHead(); oqcPaintGoods(); oqcPaintChecks(); oqcPaintPhotos(); oqcPaintVerdict(); oqcRelabel();
  paintLockUI(OR, "#oqcv", "#olockbtn", "#olockbar");
}
lockGate("#oqcv", ()=>!!(OR && OR.locked));
/* 提交时列出没填的（允许提交，2026-12-29） */
function oqcMissing(rec){
  const f=rec.fields||{}, n=OQC_CHECKS.filter(([k])=>!((rec.oqc.checks||{})[k]||{}).r).length, g=(rec.oqc.goods||[]).filter(x=>String(x.sku||"").trim() && !String(x.actual||"").trim()).length;
  return lockMissing([[f.container,"柜号","No. kontainer","Container no."],[f.seal,"封条号","No. seal","Seal no."],[f.date,"装柜日期","Tanggal muat","Loading date"],[f.inspector,"检验员","Inspektor","Inspector"]],
    [n ? L3("检验项目有 "+n+" 项未判定。",n+" item pemeriksaan belum dinilai.",n+" check item(s) not judged.") : "",
     g ? L3("货物明细有 "+g+" 行没有实际装柜数量。",g+" baris barang belum ada jumlah aktual.",g+" goods line(s) have no actual quantity.") : ""]);
}
$("#olockbtn").addEventListener("click",async()=>{
  if(!(await lockAsk(OR, OR && !OR.locked ? oqcMissing(OR) : "", ()=>OR))) return;
  oqcSave();
  paintLockUI(OR, "#oqcv", "#olockbtn", "#olockbar");
});
/* 照片是打开记录之后才从 R2 拉的。每张拉回来就地画那一格 —— hydratePhotos 的
   循环里有一条 OR 分支，跟成品那边的 R 分支一样。
   抽成函数是因为现在有两个调用点：oqcLoad()，以及 oqcShow() 切回录入页时补拉
   （记录表里点一行走的是 skipPhotos，没拉过）。

   ⚠ 这里原来是「等 hydratePhotos 跑完，重新 dbGet 一次，整块 oqcPaintPhotos()」，
   **不管有没有真拉到照片都要重画**。一个柜 13 张图，重画一次就是 13 个 blob URL
   全部 revokeObjectURL 掉再重建；而 oqcShow("entry") 每次切回录入页都调它，
   oqcLoad() 里还会再调一次（打开记录时连着重画两遍）。iOS Safari 上正在解码的
   那几张被这么一打断就停在破图问号上，不会自己恢复 —— 2026-09-01 现场遇到，
   退出重进就好了，因为那一次重建没被打断。
   改成就地画之后，没拉到东西就一个 URL 都不动。 */
function oqcHydrate(id){
  if(!SYNC.enabled || !id) return;
  hydratePhotos(id);
}
/* 本机一条柜都没有：垫一份不入库的空白，停在记录表（见 GHOST）。 */
function oqcNone(){
  OR=ghost(oqcBlank());
  oqcPaintAll(); oqcShow("rec");
}
async function oqcLoad(id, skipPhotos){
  const rec=await recRead(id);
  Object.keys(OQ_URLS).forEach(k=>oqSetURL(k,null));
  OR=oqcNorm(rec||oqcBlank());
  oqcPaintAll();
  /* skipPhotos 的理由见成品 load() 里同名参数那段：记录表点一行也走这里，
     一行行点过去会连着从 R2 拉一串图，而点行只是在挑、不是要看图。 */
  if(!skipPhotos) oqcHydrate(id);
}
function oqcShow(view){
  if(view==="entry" && isGhost(OR)) return;   /* 还没有可打开的柜（见 GHOST） */
  if(view==="entry") rowSeen("oqc");
  $("#oqcv").hidden = view!=="entry";
  $("#orec").hidden = view!=="rec";
  $("#oqdash").hidden = view!=="dash";
  $("#orecbtn").classList.toggle("cur", view==="rec"||view==="entry");
  $("#odashbtn").classList.toggle("cur", view==="dash");
  /* 打印按钮现在在录入页的「结论」卡片里，跟着 #oqcv 一起显示/隐藏，
     不用再单独管它 */
  /* 只有记录表那一屏才是「← 板块」。分析屏跟录入页一样是「← 返回」——
     #oback 的处理是「#orec 藏着就先退回记录表」，写成 view!=="entry" 会让
     分析屏显示「← 板块」却跳去记录表，标签跟行为对不上。制程同款分析屏
     用的也是 view==="rec"。 */
  backLevel("#oback", view==="rec");
  $("#olockbtn").hidden = view!=="entry" || isViewer();
  qActsPlace("#oacts", view==="rec", view==="entry", "#onew", "#oqe-close");
  if(view==="rec"){ rangeToday("#orec-date"); orecRender(); }
  if(view==="dash") oqdashRender();
  /* 跟成品 fqcShow 同一个理由：记录表点一行跳过了照片，从这里切回录入页要补拉 */
  if(view==="entry" && OR && OR.id) oqcHydrate(OR.id);
}
async function enterOqc(recordId){
  CURRENT="oqc";
  showBox("#oqc");
  /* 落地屏在第一个 await 之前定，不然录入页会闪一下（见 enterModule 的注释） */
  if(recordId) unghost(OR);
  oqcShow(recordId?"entry":"rec");
  document.title=tr("荣升家居 · 装柜检验");
  await pmLoad();                          /* 货物明细的型号 / 类型建议要用 */
  try{
    if(recordId){ await oqcLoad(recordId); }
    else{
      const mine=(await metaAll()).filter(m=>m.type==="oqc")
        .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(mine.length) await oqcLoad(rowNext("oqc",mine));
      else oqcNone();
    }
  }catch(e){ oqcNone(); }
  paintSync(); scheduleSync(300);
}

/* ── 「−」减一格：装柜用（用户 2026-11-16；防火 / 来料 2026-12-04 起改成每格自己的 ✕，不再走这里）──────────────────────
   原来一律收最后一格，最后一格有照片就问「连照片一起删掉？」。现在先减**空格**：
   从后往前找第一个空格（本机没有、服务器上也没有），把它后面的照片依次往前挪一格，
   再收掉最后一格；没有空格才收最后一格（有照片先问）。
   · 槽位名不按位置的（防火加出来的 x 格），空格本身就能直接收，不用挪；
     fixed 里的（防火固定的三格 / 第一份报告）收不得，只能靠挪。
   · 挪格 = 照片换槽位，服务器上的槽位名就是位置，所以挪过的要重新上传（photoOps put）。
     要挪的照片有不在本机的（别的设备拍的、还没下下来），就不挪，退回收最后一格。
   keys：按顺序的存储槽位（防火带 ft_ 前缀）。返回 null = 取消；否则 {drop, moved}，
   drop 是要收掉的槽位（照片 / photoOps / serverPhotos 由调用方清），rec 里挪动已经做完。 */
function photoSlotUsed(rec,k){ return !!(rec.photos[k] || (rec.serverPhotos||{})[k]); }
async function photoDropOne(rec, keys, fixed, askText, cur){
  let e=-1;
  for(let i=keys.length-1;i>=0;i--) if(!photoSlotUsed(rec,keys[i])){ e=i; break; }
  if(e>=0 && fixed && !fixed.has(keys[e])) return {drop:keys[e], moved:false};
  if(e>=0 && keys.slice(e+1).every(k=>rec.photos[k])){
    for(let i=e;i<keys.length-1;i++){
      const from=keys[i+1], to=keys[i];
      rec.photos[to]=rec.photos[from]; rec.photoOps[to]="put";
      if(rec.serverPhotos) delete rec.serverPhotos[to];
      if(rec.photoAt) delete rec.photoAt[to];
      if(rec.caps){ if(rec.caps[from]!=null) rec.caps[to]=rec.caps[from]; else delete rec.caps[to]; }
    }
    return {drop:keys[keys.length-1], moved:e<keys.length-1};
  }
  const last=keys[keys.length-1];
  if(photoSlotUsed(rec,last)){
    if(!(await uiConfirm(askText, {ok:tr("删除"), danger:true}))) return null;
    if(cur && cur()!==rec) return null;
  }
  return {drop:last, moved:false};
}

/* ── 装柜检验：wiring ─────────────────────────────────────────────── */
$("#oback").addEventListener("click",()=>{
  if($("#orec").hidden) oqcShow("rec");          /* 先退回记录表 */
  else location.hash="#/";                 /* 已经在记录表了，才回首页 */
});
$("#osync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
$("#onew").addEventListener("click",async()=>{
  /* 新柜**只带今天的装柜日期**（oqcBlank() 给的），别的不带 —— 跟另外四个
     板块同一个规矩。

     原来抄上一柜的日期和检验员。日期那个是**无条件**抄的，跟制程「+新记录」
     炸掉的是同一个形状：上一条要是没日期，空值就传下去，而空日期的记录在
     记录表里筛不出来（"" >= from 恒为 false）。制程实测攒到过 22 条，装柜
     只是记录少（5 条）还没显出来。 */
  OR=oqcBlank();
  oqcPaintAll(); await dbPut(OR);
  oqcShow("entry");
  toast(tr("新柜已建"));
});
$("#odel").addEventListener("click",async()=>{
  if(!OR) return;
  if(!(await uiConfirm(tr("确定删除该柜记录？照片将一并删除，且不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(OR);
  const mine=(await metaAll()).filter(m=>m.type==="oqc")
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await oqcLoad(rowNext("oqc",mine));
  else oqcNone();   /* 删的是最后一条：同样不自动补一条空柜 */
  if(!$("#orec").hidden) await orecRender();
  toast(tr("已删除"));
});
$("#oq-date").addEventListener("change",e=>{ OR.fields.date=fromDateInput(e.target.value); oqcSave(); });
[["oq-container","container"],["oq-seal","seal"],["oq-carrier","carrier"],
 ["oq-inspector","inspector"]].forEach(([id,k])=>{
  $("#"+id).addEventListener("input",e=>{ OR.fields[k]=e.target.value; oqcSave(); });
});
[["oq-remark","remark"],["oq-opinion","opinion"]].forEach(([id,k])=>{
  $("#"+id).addEventListener("input",e=>{ OR.oqc[k]=e.target.value; oqcSave(); });
});
/* 货物明细 —— data-og，不是 data-f（data-f 被 fqc 的全局委托监听认领，
   见 check-isolation.js 里 GLOBAL_DATA_HOOKS 那段注释） */
$("#oq-goods").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("input[data-og]")) return;
  const gi=+t.dataset.gi, k=t.dataset.og;
  OR.oqc.goods[gi][k]=t.value;
  if(k==="plan"||k==="actual"){
    /* 只更新合计和这一行的标红，不整表重画——重画会把光标顶出输入框 */
    const tr=t.closest("tr");
    if(tr) tr.classList.toggle("diff",oqcMismatch(OR.oqc.goods[gi]));
    const s=oqcGSum(OR.oqc.goods);
    const tf=$("#oq-goods tfoot");
    if(tf){
      const tds=tf.querySelectorAll("td.num");
      if(tds[0]) tds[0].textContent=nfmt(s.plan);
      if(tds[1]){ tds[1].textContent=nfmt(s.act); tds[1].classList.toggle("bad",!!s.bad); }
    }
    $("#oq-gsum").textContent=s.text;
  }
  oqcSave();
});
/* 装柜顺序是 <select>，走 change 不走 input */
$("#oq-goods").addEventListener("change",e=>{
  const t=e.target; if(!t.matches("select[data-og]")) return;
  OR.oqc.goods[+t.dataset.gi][t.dataset.og]=t.value;
  oqcSave();
});
$("#oq-goods").addEventListener("click",async e=>{
  const d=e.target.closest("[data-gdel]"); if(!d) return;
  if(!(await uiConfirm(tr("确定删除该行货物明细？"),{ok:tr("删除"),danger:true}))) return;
  OR.oqc.goods.splice(+d.dataset.gdel,1);
  oqcPaintGoods(); oqcSave();
});
$("#oq-goods").addEventListener("pmpick",e=>{
  const t=e.target; if(!t.matches('input[data-og="sku"]')) return;
  const gi=+t.dataset.gi, m=e.detail.item;
  if(!m[2]) return;                       /* 基础资料没填类型就不管 */
  const g=OR.oqc.goods[gi]; if(!g) return;
  if(String(g.dept||"").trim()) return;   /* 计划表带来的类型优先，不覆盖 */
  g.dept=m[2];
  const cell=$('input[data-og="dept"][data-gi="'+gi+'"]');
  if(cell) cell.value=m[2];
  oqcSave();
});
$("#oq-gadd").addEventListener("click",()=>{
  const gs=OR.oqc.goods, prev=gs[gs.length-1]||{};
  const g=oqcBlankGoods();
  /* 同一柜里 PO/INV/柜号级别的东西是一样的，带过来省得每行重敲 */
  g.po=prev.po||""; g.inv=prev.inv||""; g.kecil=prev.kecil||"";
  g.man=1;                                /* 手动加的：重复导入计划表时留着，见 oqcGoodsMerge */
  gs.push(g);
  oqcPaintGoods(); oqcSave();
  const f=$('[data-og="sku"][data-gi="'+(gs.length-1)+'"]'); if(f) f.focus();
});
$("#oq-checks").addEventListener("click",e=>{
  const b=e.target.closest("[data-ov]"); if(!b) return;
  const k=b.dataset.oc, v=b.dataset.ov;
  const c=OR.oqc.checks[k];
  c.r = c.r===v ? "" : v;        /* 再点一下取消，填错了能改回未判 */
  oqcPaintChecks(); oqcPaintVerdict(); oqcRelabel(); oqcSave();
});
$("#oq-checks").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("[data-onote]")) return;
  OR.oqc.checks[t.dataset.onote].note=t.value; oqcSave();
});
$("#oq-allok").addEventListener("click",()=>{
  /* 正常情况十项全过，一项项点太啰嗦；有问题的再单独点 × 改回来 */
  OQC_CHECKS.forEach(([k])=>{ if(!OR.oqc.checks[k].r) OR.oqc.checks[k].r="ok"; });
  oqcPaintChecks(); oqcPaintVerdict(); oqcRelabel(); oqcSave();
});

/* 照片 —— 自己一套 file input 和 slot 逻辑，不碰 fqc 的 pendingSlot/distribute，
   但照片本身仍然存在 rec.photos/photoOps/serverPhotos 里，所以同步、R2 上传、
   打开记录时的懒加载全部沿用现成的，不用改同步层。 */
let oqPendingSlot=null;
$("#oq-photos").addEventListener("click",async e=>{
  const cam=e.target.closest("[data-ocam]");
  if(cam){ oqPendingSlot=cam.dataset.ocam; $("#oqcam").value=""; $("#oqcam").click(); return; }
  const add=e.target.closest("[data-oadd]");
  if(add){ oqPendingSlot=add.dataset.oadd; $("#oqpick").value=""; $("#oqpick").click(); return; }
  const del=e.target.closest("[data-odel]");
  if(del){
    const k=del.dataset.odel;
    if(!OR.photos[k]) return;
    if(!(await uiConfirm(tr("确定删除该照片？"),{ok:tr("删除"),danger:true}))) return;
    delete OR.photos[k]; OR.photoOps[k]="del"; delete OR.serverPhotos[k];
    oqcPaintSlot(k); oqcSave();
    return;
  }
  const padd=e.target.closest("[data-opadd]");
  if(padd){ OR.oqc.pn[padd.dataset.opadd]++; oqcPaintPhotos(); oqcSave(); return; }
  /* 减一张：先减空格（photoDropOne），没有空格才收最后一格。格数收不到默认格数以下 ——
     那几格是这个板块要求必拍的，不能让人把它删没了。 */
  const pdel=e.target.closest("[data-opdel]");
  if(pdel){
    const gk=pdel.dataset.opdel, g=OQC_PGROUPS.find(x=>x.k===gk);
    const n=OR.oqc.pn[gk]||0;
    if(!g || n<=g.n) return;
    const keys=[]; for(let i=0;i<n;i++) keys.push(OQ_SLOT(gk,i));
    const plan=await photoDropOne(OR, keys, null, tr("最后一格已有照片，确定连同照片一并删除？"), ()=>OR);
    if(!plan) return;
    const k=plan.drop;
    if(photoSlotUsed(OR,k) || plan.moved){ delete OR.photos[k]; OR.photoOps[k]="del"; delete OR.serverPhotos[k]; }
    if(OR.photoAt) delete OR.photoAt[k];
    delete OR.caps[k];
    oqSetURL(k,null);
    OR.oqc.pn[gk]=n-1;
    oqcPaintPhotos(); oqcSave();
  }
});
/* 点照片看大图。跟成品检验共用那个全屏查看器，只是格子结构不一样，
   这里把 #oqc 里所有有图的格子收集成通用清单再交给它。
   备注填了就用备注当标题，没填就用"空柜检查 2"这种默认名。 */
function oqcLbOpen(k){
  const cells=[...document.querySelectorAll("#oqc .oqimg.has")];
  lbShow(cells.map(b=>{
    const key=b.dataset.os;
    const cap=$('.oqcapi[data-ocap="'+key+'"]');
    const typed=cap && cap.value.trim();
    return { src:b.querySelector("img").getAttribute("src"),
             cap: typed || (cap && cap.placeholder) || key };
  }), cells.findIndex(b=>b.dataset.os===k));
}
$("#oq-photos").addEventListener("click",e=>{
  if(!e.target.closest) return;
  const img=e.target.closest(".oqimg.has img");
  if(!img || e.target.closest("button")) return;   /* 角上的 ✕ 保留自己的活儿 */
  const box=img.closest(".oqimg");
  if(box && box.dataset.os) oqcLbOpen(box.dataset.os);
});
$("#oq-photos").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("[data-ocap]")) return;
  OR.caps[t.dataset.ocap]=t.value; oqcSave();
});
/* 兜底：blob 图解码中途被打断（URL 被 revoke、或者整块重画）会停在破图问号上，
   自己不会恢复。这里重新给它一个 URL 再试一次。error 不冒泡，所以用捕获阶段。
   只重试一次 —— 真的坏了的图不能让它无限打转。 */
$("#oq-photos").addEventListener("error",e=>{
  const img=e.target;
  if(img.tagName!=="IMG" || img.dataset.retried) return;
  const k=img.parentNode && img.parentNode.dataset && img.parentNode.dataset.os;
  const blob=k && OR && OR.photos[k];
  if(!blob) return;
  img.dataset.retried="1";
  img.src=oqSetURL(k,blob,true);
},true);
/* 相册（多选）和拍照（单张）回来走同一段：循环本来就按张数走，一张也一样。 */
async function oqcTakeFiles(e){
  const files=[...(e.target.files||[])].filter(f=>/^image\//.test(f.type));
  e.target.value="";
  if(!files.length || !oqPendingSlot || !OR) return;
  /* 一次选多张就从这一格往后依次填空格，填不下的自动给这一组加格子。跟成品同一个规矩（distribute）：
     空格子连服务器上有的一起看；换了柜 / 锁上了就停；加一张存一张 */
  const id=OR.id, g=oqPendingSlot.split("-")[1];
  let i=+oqPendingSlot.split("-")[2], n=0, bad=0;
  oqPendingSlot=null;
  toast(tr("处理中…"));
  for(const f of files){
    let blob;
    try{ blob=await shrink(f); }catch(err){ bad++; continue; }
    if(!OR || OR.id!==id || OR.locked) break;
    while(photoSlotUsed(OR,OQ_SLOT(g,i))) i++;
    const k=OQ_SLOT(g,i), grow=i>=OR.oqc.pn[g];
    if(grow) OR.oqc.pn[g]=i+1;
    OR.photos[k]=blob; OR.photoOps[k]="put";
    if(grow) oqcPaintPhotos(); else oqcPaintSlot(k);
    n++; i++;
    if(!(await oqcSave()) && saveFailed(id)==="full") break;
  }
  if(saveFailed(id)) return photoUnsaved(id, files.length-n);
  photoAdded(n, files.length-n, 0, bad);
}
$("#oqpick").addEventListener("change",oqcTakeFiles);   /* 相册，可多选 */
$("#oqcam").addEventListener("change",oqcTakeFiles);    /* 拍照，capture 只能单张 */
/* 拖照片到格子上（用户 2026-11-20：跟防火一样拖到哪格进哪格，拖上去 / 鼠标移上去都高亮边框）。
   跟成品同一个规矩：只收**空格子**（有图的、加载中 / 加载失败的都不收，免得盖掉原图）；
   一次拖几张就跟「相册」多选一样，从这格往后填空格（oqcTakeFiles）。 */
function oqDropBox(e){
  const b=e.target.closest && e.target.closest(".oqimg");
  if(!b || DRAG_INSIDE || !OR || OR.locked || isViewer()) return null;
  if(["has","ploading","pmissing"].some(c=>b.classList.contains(c))) return null;
  return b;
}
$("#oq-photos").addEventListener("dragover",e=>{ const b=oqDropBox(e); if(!b) return; e.preventDefault(); b.classList.add("drag"); });
$("#oq-photos").addEventListener("dragleave",e=>{
  const b=e.target.closest && e.target.closest(".oqimg");
  if(b && !b.contains(e.relatedTarget)) b.classList.remove("drag");
});
$("#oq-photos").addEventListener("drop",e=>{
  const hit=e.target.closest && e.target.closest(".oqimg"); if(hit) hit.classList.remove("drag");
  const b=oqDropBox(e); if(!b) return;
  e.preventDefault();
  const files=[...((e.dataTransfer && e.dataTransfer.files)||[])];
  if(!files.length) return;
  oqPendingSlot=b.dataset.os;
  oqcTakeFiles({target:{files, value:""}});
});


