/* 阻燃检验（含留样清单）：给共用代码（索引、空记录、同步、照片、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
boardRules({
  types:{
    cfr1633:{
      index(m,r,f){
        m.productType=(f.productType||"").trim();
        m.sku=(f.sku||"").trim();
        m.testDate=(f.testDate||"").trim();
        m.videoNo=(f.videoNo||"").trim();
        m.prodDate=(f.prodDate||"").trim();
        m.craft=(f.craft||"").trim();
        m.phrr=(f.phrr||"").trim();
        m.thr=(f.thr||"").trim();
        m.remark=(f.remark||"").trim();
        m.result=(f.result||"").trim();
        m.inspector=(f.inspector||"").trim();
        m.ftVerdict=ftVerdict(r);
        m.ftKind=ftKindOf(r);
        m.rptNo=rptNoOf((r.cfr1633||{}).rpt,ftRptNoDefault(r))||(r.locked?ftRptNoDefault(r):"");   /* 查重号用，见 rptNoEnsure */
        m.retainId=(f.retainId||"").trim();   /* 留样清单靠它算「这件做过什么」 */
      },
      auto:["testDate","itemNo","po"], photos:true,
      day:"testDate",
      ng:m=>m.ftVerdict==="不合格",
      title:m=>[m.sku],
      rpt:{ of:r=>{ const c=r.cfr1633=r.cfr1633||{}; return c.rpt=c.rpt||{}; }, base:r=>ftRptNoDefault(r), next:no=>ftRptNoNext(no) }
    },
    retain:{ notReport:true }      /* 留样清单 */
  },
  keys:["cfr1633","retain"],
  open:()=>FT,
  box:"#cfr1633",
  badge:"#ftsync",
  async reopen(rec){ if(!$("#cfr1633").hidden) await ftLoad(rec.id); },
  slot:s=>ftPaintSlot(s),
  screens:{ cfr1633:{ view:"#ftentryv", enter:id=>enterCfr1633(id), land:()=>ftShow("rec"), tabs:true } },
  list:"#ftrec",
  fit:["#ftrec .frec-wrap","#ftret .frec-wrap"],
  live:[{ view:"#ftrec", box:"#cfr1633", on:"cfr1633", types:()=>["cfr1633","ncr"], span:()=>rangeSpan("#ftrec-range","#ftrec-date"), note:"#ftrec-scope", draw:()=>ftrecRender() },
    { view:"#ftdash", box:"#cfr1633", on:"cfr1633", types:()=>["cfr1633"], span:()=>["",""], note:"#ftd-scope", draw:()=>ftdashRender(), once:true },
    { view:"#ftret", box:"#cfr1633", on:"cfr1633", types:()=>["cfr1633","comprec","rollus","rolleu"], span:()=>["",""], note:"#ftret-scope", draw:()=>rtRender().then(()=>liveNote("#ftret")) }],      /* 留样做过哪些测试，要看全部日期 */
  row:{ table:"#ftrec-table", lock:"#ftlockbtn", load:id=>ftLoad(id, true), key:()=>"cfr1633" },
  /* 报告信息格（cfr1633.rpt）是人填的，只填了这些也不是空记录 */
  used(rec){
    const p=(rec.cfr1633||{}).rpt||{};
    return Object.keys(p).some(k=>String(p[k]==null?"":p[k]).trim());
  },
  async pulled(rec, on, mark){
    if(!$("#cfr1633").hidden){
      if(on(FT)) await ftLoad(rec.id);
      else if(rec.type==="cfr1633") mark.list=true;
    }
    /* 留样清单本身、或者任何一条可能选了留样的记录变了：清单和选样下拉都要重算 */
    if(rec.type==="retain" || rec.type==="cfr1633" || ROLL_SPEC[rec.type]) mark.retain=true;
  },
  async redraw(mark){
    if(mark.list && !$("#cfr1633").hidden && !$("#ftrec").hidden) await ftrecRender();
    if(!mark.retain) return;
    if(!$("#cfr1633").hidden && !$("#ftret").hidden) await rtRender();
    else{ await rtLoad().catch(()=>{}); await rtRefreshUse().catch(()=>{}); }
  }
});
