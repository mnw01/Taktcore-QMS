/* 装柜检验：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    oqc:{
      /* 装柜检验记录表按柜号/PO列、按装柜日期筛，判定要能直接从索引读出来。
         podi 是从货物明细里的 PO/DI 去重拼出来的（一个柜通常一个 PO，偶尔几个），
         柜选择器和记录表第一列都用它，所以要进索引。 */
      index(m,r,f){
        m.container=(f.container||"").trim();
        m.seal=(f.seal||"").trim();
        m.podi=(f.podi||"").trim();
        m.date=(f.date||"").trim();
        m.inspector=(f.inspector||"").trim();
        m.verdict=oqcVerdict(r);
        m.override=(r.oqc||{}).override||"";
      },
      /* oqcBlank() 只自动填日期。柜号/封条号**故意不进这张表** —— 它们是导入
         计划表填的，导完还没验的柜子要留着，别被清理端走。判据是下面的勾选项、
         实际数量、备注。 */
      auto:["date"],
      copyNo:true,      /* itemNo/po mirror 柜号/封条号, which the plan import fills in before anyone has inspected anything */
      photos:true,
      title:m=>[m.container, m.podi]
    }
  },
  keys:["oqc"],
  open:()=>OR,
  box:"#oqc",
  badge:"#osync",
  async reopen(rec){ if(!$("#oqc").hidden) await oqcLoad(rec.id); },
  slot:s=>oqcPaintSlot(s),
  /* 服务器上的照片可能比格数多（见 oqcFitPn），清单一到就把格子补上，不然下载下来也没地方显示 */
  photoList(rec){ if(oqcFitPn(rec)) oqcPaintPhotos(); },
  screens:{ oqc:{ view:"#oqcv", enter:id=>enterOqc(id), land:()=>oqcShow("rec"), tabs:true } },
  boot:metas=>migrateOqcPodi(metas),
  list:"#orec",
  fit:["#orec .orec-wrap"],
  live:[{ view:"#orec", box:"#oqc", on:"oqc", types:()=>["oqc","ncr"], span:()=>rangeSpan("#orec-range","#orec-date"), note:"#orec-scope", draw:()=>orecRender() },
    { view:"#oqdash", box:"#oqc", on:"oqc", types:()=>["oqc"], span:()=>["",""], note:"#oqd-scope", draw:()=>oqdashRender(), once:true }],
  row:{ table:"#orec-table", lock:"#olockbtn", load:id=>oqcLoad(id, true), key:()=>"oqc" },
  /* an oqc container: the goods list comes from the imported plan (not typed),
     so it proves nothing on its own — what counts is a check ticked, a photo,
     or anything typed into the actual/order/remark columns the inspector owns */
  used(rec){
    const oo=rec.oqc||{};
    return !!((oo.override||"").trim() ||      /* 人工改判 */
      Object.keys(oo.checks||{}).some(k=>(oo.checks[k]||{}).r||(oo.checks[k]||{}).note) ||
      (oo.goods||[]).some(g=>g.man && ["sku","plan","po","inv","kecil"].some(k=>String(g[k]||"").trim())) ||      /* 手动加的货物行 */
      (oo.goods||[]).some(g=>String(g.actual||"").trim()||String(g.order||"").trim()||String(g.remark||"").trim()) ||
      String(oo.remark||"").trim() || String(oo.opinion||"").trim());
  },
  async pulled(rec, on, mark){
    if($("#oqc").hidden) return;
    if(on(OR)) await oqcLoad(rec.id);
    else if(rec.type==="oqc") mark.list=true;
  },
  async redraw(mark){ if(mark.list && !$("#orec").hidden) await orecRender(); }
});
