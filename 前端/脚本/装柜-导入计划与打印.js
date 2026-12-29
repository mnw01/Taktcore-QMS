/* ── 装柜检验：导入装柜计划表 ─────────────────────────────────────────
   计划表（PRINT KERTAS CONTAINER）一天一份、含多个柜；按「NO. CONTAINER」
   分组，一个柜一条记录。**PO/DI、NO. CONTAINER、NO.SEAL 是纵向合并单元格**
   （一个柜跨好几行 SKU），合并区只有左上角那格有值，所以要把值往下带——
   跟来料检验那份 Excel 一个套路。
   **INVOICE 和 PO KECIL 不是合并的，是逐行填的**（2026-09-01 用户拿真实表
   确认），不能跟着往下带，见下面 carry 那里的注释。
   表头靠列名找，不写死在第几行/第几列，改了列顺序也不会错位。 */
/* 表头别名表。比对前会 oqNormHdr()：**去掉所有空格 + 转大写**，所以这里的键
   也必须是去空格的形式——第一版把 "PO KECIL" 原样写成键（带空格），归一化后
   的 "POKECIL" 永远匹配不上，这一列一直没被导进来（样表里刚好是空列，所以
   没被发现）。**往这张表里加新列名时，先在脑子里跑一遍 oqNormHdr。**
   两种计划表的叫法都收进来了：PRINT KERTAS（印尼语表头）和另一份中文表头的
   日计划表，谁来都能导。 */
const OQ_PLAN_COLS={
  /* PO/DI */          "PO/DI":"po", "PODI":"po", "PO-柜":"po", "PO柜":"po",
  /* INVOICE */        "INVOICE":"inv", "INV":"inv", "INV码":"inv", "INVOICENO":"inv", "INVOICENO.":"inv",
  /* PO KECIL */       "POKECIL":"kecil", "旧采购单号":"kecil",
  /* SKU */            "型号SKU":"sku", "SKU":"sku", "型号":"sku",
  /* 计划数量 */        "QTYMUAT":"plan", "PLANNEDQTY":"plan", "计划数量":"plan",
  /* 实际装柜数量 */     "AKTUALMUAT":"actual", "实际装柜数量":"actual", "ACTUALQTY":"actual",
  /* 车间 / 类型 */      "DEPARTEMEN":"dept", "车间PRODUCTION":"dept", "车间":"dept", "PRODUCTION":"dept",
  /* 柜号 */            "NO.CONTAINER":"container", "NOCONTAINER":"container", "CONTAINERNO":"container",
                       "CONTAINERNO.":"container", "货柜号CONTAINER":"container", "货柜号":"container", "柜号":"container",
  /* 封条号 */          "NO.SEAL":"seal", "NOSEAL":"seal", "SEALNO":"seal", "SEALNO.":"seal",
                       "封箱条号SEAL":"seal", "封箱条号":"seal", "封条号":"seal", "封号":"seal"
};
const oqNormHdr=s=>String(s==null?"":s).replace(/\s+/g,"").toUpperCase();
function oqcPlanFromXlsx(book){
  const sheet=Object.values(book)[0]||[];
  let hr=-1, map={}, best={hits:-1,m:{},row:null};
  for(let rn=1; rn<sheet.length && hr<0; rn++){
    const row=sheet[rn]; if(!row) continue;
    const m={}; let hits=0;
    row.forEach((v,ci)=>{ const k=OQ_PLAN_COLS[oqNormHdr(v)]; if(k && m[k]==null){ m[k]=ci; hits++; } });
    if(hits>best.hits) best={hits,m,row};
    if(hits>=5 && m.container!=null && m.sku!=null){ hr=rn; map=m; }
  }
  if(hr<0){
    /* 报错要能自己查——只说"找不到表头"，用户对着一份 20 列的表根本不知道
       哪一列没认出来。把最接近的那一行认出了什么、还缺什么列一并说出来。 */
    const need=LANG==="zh" ? {po:"PO/DI",inv:"INVOICE",sku:"型号 SKU",plan:"计划数量",
                container:"柜号 NO. CONTAINER",seal:"封条号 NO.SEAL"}
              : {po:"PO/DI",inv:"INVOICE",sku:"SKU",plan:"QTY MUAT",container:"NO. CONTAINER",seal:"NO. SEAL"};
    const got=Object.keys(best.m).map(k=>need[k]||k);
    const miss=Object.keys(need).filter(k=>best.m[k]==null).map(k=>need[k]);
    throw new Error(L3("认不出表头。"+
      (best.hits>0 ? "最像表头的那一行只认出："+got.join("、")+"；" : "表格中没有可匹配的列；")+
      "缺少："+miss.join("、")+"。至少要认出 5 列、且必须有柜号和型号 SKU。",
      "Header tidak dikenali. "+(best.hits>0 ? "Baris yang paling mirip header hanya mengenali: "+got.join(", ")+". " : "Tidak ada kolom yang cocok. ")+
      "Kurang: "+miss.join(", ")+". Minimal 5 kolom harus dikenali, termasuk NO. CONTAINER dan SKU.",
      "Header row not recognised. "+(best.hits>0 ? "The closest row only matched: "+got.join(", ")+". " : "No matching columns found. ")+
      "Missing: "+miss.join(", ")+". At least 5 columns are needed, including container no. and SKU."));
  }
  const get=(row,k)=>map[k]==null?"":String(row[map[k]]==null?"":row[map[k]]).trim();
  /* ⚠ 向下带的名单**只放真正合并的那三列**（2026-09-01 改）。
     用户拿真实计划表确认过：合并的是 PO/DI、NO. CONTAINER、NO.SEAL；
     INVOICE 和 PO KECIL 是逐行填的。

     原来 kecil 和 inv 也在名单里，前提是「它们也是合并单元格」——
     而那个前提从没被验证过：写下原注释时表头别名是带空格的 "PO KECIL"，
     归一化后永远匹配不上，这一列**根本没被导进来**（当时的样表又刚好是空列，
     所以没人发现）。后果是空的 PO KECIL 会沿用上一个柜的值 —— 实测柜9262
     最后一行的 PO-柜8995 被带到了柜9263、柜9305 的全部 5 行上。

     逐行的列宁可留空也不要猜：空格是看得见的缺失，填错的值看不出来。 */
  const carry={po:"",container:"",seal:""};
  const byC=new Map();
  for(let rn=hr+1; rn<sheet.length; rn++){
    const row=sheet[rn]; if(!row) continue;
    /* 换了柜，上一柜带下来的封条号和 PO 先清掉：这一柜没填就留空，不套用上一柜的（2026-12-29 审查第 4 条）。
       PO 也清：线上 1,400 多个柜没有一个 PO 跨两个柜的 */
    const nc=get(row,"container");
    if(nc && nc!==carry.container){ carry.seal=""; carry.po=""; }
    ["po","container","seal"].forEach(k=>{ const v=get(row,k); if(v) carry[k]=v; });
    const sku=get(row,"sku");
    if(!sku || !carry.container) continue;
    let c=byC.get(carry.container);
    if(!c) byC.set(carry.container,c={container:carry.container,seal:carry.seal,goods:[]});
    if(carry.seal && !c.seal) c.seal=carry.seal;
    c.goods.push(Object.assign(oqcBlankGoods(),{
      po:carry.po, inv:get(row,"inv"), kecil:get(row,"kecil"), sku,
      plan:get(row,"plan"), actual:get(row,"actual"), dept:get(row,"dept")
    }));
  }
  return [...byC.values()];
}
/* 柜号是天然的主键，同一个柜重复导入应该更新而不是产生副本。
   id 走 hash 而不是直接用柜号：柜号虽然基本都是字母数字，但 SAFE_ID 卡得死，
   万一哪天出现带空格/斜杠的柜号，整条记录会同步不上去（实验室历史导入踩过）。*/
const oqcId = c => "oq"+hash36("oq|"+c);
/* 重复导入：计划侧的列用新表的，人填过的（实际数量、装柜顺序、备注）留着。
   同一个柜里同一个 SKU + PO 常有好几行，要一行对一行：先对发票号和计划数都一样的，再放宽，最后按先后顺序。
   新表里没有的行：手动加的、或者填过内容的（实际数量跟计划一样的不算，计划表自己会带）留着，放在后面（2026-12-23，原来几行都拿到最后那行的值） */
function oqcGoodsMerge(olds, news){
  const v=(g,k)=>String(g[k]==null?"":g[k]).trim(), left=olds.slice(), hit=news.map(()=>null);
  [["inv","plan"],["inv"],["plan"],[]].forEach(ks=>news.forEach((ng,i)=>{
    if(hit[i]) return;
    const at=left.findIndex(o=>["sku","po"].concat(ks).every(k=>v(o,k)===v(ng,k)));
    if(at>=0) hit[i]=left.splice(at,1)[0];
  }));
  return news.map((ng,i)=>{
    const o=hit[i], g=Object.assign({},ng);
    if(o) ["actual","order","remark"].forEach(k=>{ if(v(o,k)) g[k]=o[k]; });
    return g;
  }).concat(left.filter(o=>o.man || v(o,"order") || v(o,"remark") || (v(o,"actual") && v(o,"actual")!==v(o,"plan"))));
}
$("#oimpbtn").addEventListener("click",()=>$("#oqplanpick").click());
$("#oqplanpick").addEventListener("change",async e=>{
  const file=e.target.files&&e.target.files[0]; e.target.value="";
  if(!file) return;
  if(!/\.xlsx$/i.test(file.name)){ toast(tr("请选择 .xlsx 文件")); return; }
  toast(tr("正在读取表格…"));
  let plans;
  try{ plans=oqcPlanFromXlsx(await readXlsx(await file.arrayBuffer())); }
  catch(err){ toast(tr("读取失败：")+(err&&err.message||err)); return; }
  if(!plans.length){ toast(tr("未读取到柜数据")); return; }
  await liveNeed(["oqc"]);      /* 哪些柜已经有了，以服务器为准 */
  const existing={};
  try{ (await metaAll()).filter(m=>m.type==="oqc").forEach(m=>{ existing[m.id]=m; }); }catch(e){}
  /* 已提交锁定的柜不动，要改先解除锁定 */
  const isLocked=p=>!!(existing[oqcId(p.container)]||{}).locked, nLock=plans.filter(isLocked).length;
  const dup=plans.filter(p=>existing[oqcId(p.container)] && !isLocked(p)).length;
  if(!await uiConfirm(tr("已读取")+" "+plans.length+" "+tr("个柜，共")+" "+plans.reduce((n,p)=>n+p.goods.length,0)+" "+tr("行货物明细。")+"\n"+
      (dup?tr("其中")+" "+dup+" "+tr("个柜已存在，其货物明细将被更新（已填写的实际数量、装柜顺序、备注、检查项和照片均保留）。")+"\n":"")+
      (nLock?tr("其中")+" "+nLock+" "+tr("个柜已锁定，不作更新。")+"\n":"")+
      "\n"+tr("导入后将上传，并在所有设备上生效。确定导入？"), {ok:tr("导入")})) return;
  let added=0, updated=0;
  const sealDiff=[];
  await saveFlush();
  for(const p of plans){
    const id=oqcId(p.container);
    let rec=null;
    try{ rec=await dbGet(id); }catch(e){}
    if(rec && rec.locked) continue;
    if(rec){
      /* 已存在：只刷新计划侧的字段，检验员填过的东西一律保留（见 oqcGoodsMerge） */
      oqcNorm(rec);
      rec.oqc.goods=oqcGoodsMerge(rec.oqc.goods, p.goods);
      rec.fields.container=p.container;
      /* 封条号已经填了的不盖：多半是检验员照实物改过的。跟计划表不一样的数出来，导完说一声 */
      const seal=String(rec.fields.seal||"").trim();
      if(!seal) rec.fields.seal=p.seal||""; else if(p.seal && p.seal!==seal) sealDiff.push(p.container);
      /* podi 要在 goods 换过之后再算——柜选择器、记录表第一列、报告标题都读它 */
      rec.fields.podi=oqcPodi(rec);
      rec.fields.itemNo=p.container; rec.fields.po=rec.fields.podi||"";
      rec.updatedAt=recStamp(rec);
      updated++;
    }else{
      rec=oqcBlank();
      rec.id=id;
      rec.fields.container=p.container; rec.fields.seal=p.seal||"";
      rec.oqc.goods=p.goods;
      rec.fields.podi=oqcPodi(rec);
      rec.fields.itemNo=p.container; rec.fields.po=rec.fields.podi||"";
      added++;
    }
    try{ await dbPut(rec); }catch(err){ toast(tr("导入中断：存储可能已满")); break; }
  }
  if(OR){ const again=await dbGet(OR.id); if(again){ OR=oqcNorm(again); oqcPaintAll(); } }
  if(!$("#orec").hidden) await orecRender();
  scheduleSync(300);
  toast(tr("导入完成：新建")+" "+added+" "+tr("个柜，更新")+" "+updated+" "+tr("个柜")+
    (sealDiff.length ? L3("；"+sealDiff.length+" 个柜的封条号与计划表不同，保留原有："+sealDiff.slice(0,5).join("、"),
      "; nomor seal "+sealDiff.length+" kontainer berbeda dari file, yang lama dipertahankan: "+sealDiff.slice(0,5).join(", "),
      "; seal no. differs from the plan for "+sealDiff.length+" container(s), existing value kept: "+sealDiff.slice(0,5).join(", ")) : ""),
    sealDiff.length ? 9000 : undefined);
});

/* ── 装柜检验：打印（装柜检验记录 / 提货清单） ────────────────────────
   货物明细表的列**从 OQ_GCOLS 推**，不再单独抄一份 —— 第一版这里是手写死的
   9 列，结果录入页调整了列顺序（PO KECIL / 类型 对调）之后打印件还是旧顺序，
   两边对不上。列宽和居中规则按列 key 查表，加减列不用改这段。 */
const OQ_PW={po:11,inv:13,dept:11,sku:19,plan:7,actual:7,kecil:10,order:8,remark:9};
const OQ_PC={plan:1,actual:1,order:1};       /* 需要居中的列 */
function oqcSheetGoods(goods,plan,act){
  const n=OQ_GCOLS.length;
  const pi=OQ_GCOLS.findIndex(c=>c[0]==="plan");
  const ai=OQ_GCOLS.findIndex(c=>c[0]==="actual");
  const lead=1+pi;                      /* 「合计」标签横跨：# + plan 之前那些列 */
  const trail=n-(ai+1);                 /* actual 之后剩下的列 */
  return '<table><colgroup><col style="width:5%">'+
    OQ_GCOLS.map(([k])=>'<col style="width:'+(OQ_PW[k]||10)+'%">').join('')+'</colgroup>'+
    '<thead><tr><th>#</th>'+OQ_GCOLS.map(([,zh])=>'<th>'+esc(zh)+'</th>').join('')+'</tr></thead><tbody>'+
    (goods.length
      ? goods.map((g,i)=>'<tr><td class="c">'+(i+1)+'</td>'+
          OQ_GCOLS.map(([k])=>'<td'+(OQ_PC[k]?' class="c"':'')+'>'+esc(g[k]||"")+'</td>').join('')+'</tr>').join('')
      : '<tr><td colspan="'+(n+1)+'" class="c">（无货物明细）</td></tr>')+
    '</tbody><tfoot><tr><td colspan="'+lead+'" class="r">合计</td>'+
      '<td class="c">'+nfmt(plan)+'</td><td class="c">'+nfmt(act)+'</td>'+
      (trail>0?'<td colspan="'+trail+'"></td>':'')+'</tr></tfoot></table>';
}
function oqcBuildSheet(){
  const f=OR.fields, o=OR.oqc;
  const v=oqcVerdict(OR);
  let plan=0, act=0;
  o.goods.forEach(g=>{ plan+=lnum(g.plan)||0; act+=lnum(g.actual)||0; });
  const tick=r=>r==="ok"?"√":r==="ng"?"×":"";
  const shot=g=>{
    /* 还没下载到本机的也算：按服务器的清单数，减去待删的（2026-12-29） */
    const sp=OR.serverPhotos||{}, op=OR.photoOps||{};
    let n=0; for(let i=0;i<o.pn[g.k];i++){ const s=OQ_SLOT(g.k,i); if(OR.photos[s] || (sp[s] && op[s]!=="del")) n++; }
    return (n?"√":"□")+" "+g.zh+"（"+n+" 张）";
  };
  /* 标题按货物明细里的 PO/DI 自动拼，例如「PO-柜9128-CG 装柜检验记录（提货清单）」；
     一柜多个 PO 时 oqcPodi() 会拼成 "A / B"，没有 PO 就退回不带前缀的标题 */
  const podi=(f.podi||oqcPodi(OR)||"").trim();
  $("#osheet").innerHTML=
    /* 页眉照实验室报告那一版（logo + 公司名 + 地址电话 + 右侧竖条），
       LAB_LOGO 是模板页眉里那个 PRESTOVA 标，内嵌 base64，直接复用 */
    '<div class="oqhdr">'+
      '<div class="lg"><img alt="" src="'+LAB_LOGO+'"></div>'+
      '<div class="tx">'+
        '<h2>PT. Prestova Home Living Indonesia</h2>'+
        '<p>Jl. Sei Binti Komp. Latrade Industrial Park Blok E6-E8 Tanjung Uncang, Batam 29422</p>'+
        '<p><b>Tel : 0778 4099975</b></p>'+
      '</div>'+
      '<div class="bar"></div>'+
    '</div>'+
    '<h1>'+(podi?esc(podi)+"　":"")+'装柜检验记录（提货清单）</h1>'+
    /* 「装柜工厂：冠军」去掉了——页眉已经是公司抬头，再写一遍是重复 */
    '<div class="oqmeta"><span>提货方：'+esc(f.carrier||"")+'</span>'+
      '<span>柜号：'+esc(f.container||"")+'</span><span>封条号：'+esc(f.seal||"")+'</span>'+
      '<span>装柜日期：'+esc(slashDate(f.date))+'</span></div>'+
    '<div class="oqnote">说明：1、如有特殊情况比如在此车上补货或者货已在保税仓此车需少装某箱货，需在备注列说明。'+
      '　2、提货方栏需司机填写，由司机填写他们车队的公司名。　3、本表一式两份，装柜工厂保存一份，提货方保存一份。</div>'+
    '<table><colgroup><col style="width:7%"><col style="width:56%"><col style="width:10%"><col style="width:27%"></colgroup>'+
      '<thead><tr><th>序号</th><th>检验项目</th><th>检验结果</th><th>备注</th></tr></thead><tbody>'+
      OQC_CHECKS.map(([k,zh],i)=>'<tr><td class="c">'+(i+1)+'</td><td>'+esc(zh)+'</td>'+
        '<td class="c">'+tick(o.checks[k].r)+'</td><td>'+esc(o.checks[k].note||"")+'</td></tr>').join('')+
      '</tbody></table>'+
    oqcSheetGoods(o.goods,plan,act)+
    '<table><tbody><tr><td>拍照记录：'+OQC_PGROUPS.map(shot).join('　')+'</td></tr>'+
      (o.remark?'<tr><td>备注：'+esc(o.remark)+'</td></tr>':'')+
      (o.opinion?'<tr><td>意见、反馈：'+esc(o.opinion)+'</td></tr>':'')+
      '<tr><td>装柜检验结果：'+(v==="reject"?"☐ 合格　　☑ 不合格":v==="accept"?"☑ 合格　　☐ 不合格":"☐ 合格　　☐ 不合格")+
        '　　检验员：'+esc(f.inspector||"")+'</td></tr></tbody></table>'+
    /* 签名只留司机和船务部两栏，不带日期栏（日期表头已经有装柜日期了）；
       工厂签名/总经理都去掉了 */
    '<table class="oqsig"><colgroup><col style="width:50%"><col style="width:50%"></colgroup><tbody>'+
      '<tr><td>司机签名：</td><td>船务部：</td></tr></tbody></table>'+
    '<div class="oqfoot">检验项目合格时，在"检验结果"栏打"√"；不合格时打"×"，并在"备注"栏注明原因。</div>';
}
/* 从浏览器菜单 / Ctrl+P 打印也按当前这一柜重新生成（2026-12-29） */
window.addEventListener("beforeprint",()=>{ if($("#oqc").hidden) return; if(OR && !isGhost(OR)) oqcBuildSheet(); else $("#osheet").innerHTML=""; });
/* 打印件上写着每组几张照片：刚打开、还在问服务器有哪些照片的，等问完再打（最多 20 秒）；没问到的照打，提醒一句（2026-12-29） */
let OQ_PRINTING=false;
$("#oprt").addEventListener("click",async()=>{
  if(!OR || OQ_PRINTING) return;
  const id=OR.id, p=PHOTO_ASK.get(id);
  if(p){
    OQ_PRINTING=true; toast(L3("正在核对照片张数…","Memeriksa jumlah foto…","Checking the photo count…"));
    try{ await Promise.race([p, new Promise(r=>setTimeout(r,20000))]); } finally{ OQ_PRINTING=false; }
    if(!OR || OR.id!==id || $("#oqc").hidden) return;
  }
  if(SYNC.enabled && !isGhost(OR) && (OR.syncedAt||0)>0 && !PHOTO_LIST_OK.has(id))
    toast(L3("照片张数未能与服务器核对，按本设备已知的张数打印。","Jumlah foto belum dicek ke server. Dicetak sesuai jumlah di perangkat ini.","The photo count could not be checked with the server. Printed with the count known on this device."), 7000);
  oqcBuildSheet(); printAs(["装柜检验记录",OR.fields.container,toDateInput(OR.fields.date)], $("#osheet"));
});

