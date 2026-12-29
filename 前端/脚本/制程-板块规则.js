/* 制程检验：给共用代码（索引、空记录、同步、页面切换、首页、搜索）用的规则，格式见「公共-板块规则」 */
const IPQC_NG_PCT=5;      /* 不良率超过百分之几算不合格 */
boardRules({
  types:{
    ipqc:{
      /* 制程检验记录表要显示检查数量/不良数量/不良率，数据分析也先用 meta 初筛，
         所以这几个数进索引；bad 是明细里 n 的合计，metaOf 顺手算一次。 */
      index(m,r,f){
        m.date=(f.date||"").trim();
        m.shift=(f.shift||"").trim();
        m.ws=(f.ws||"").trim();
        m.proc=(f.proc||"").trim();
        m.qty=(f.qty||"").trim();
        m.bad=ipqcBad(r);
        m.inspector=(f.inspector||"").trim();
      },
      /* 只有 date 是建记录时自动填的（今天）；itemNo/po 是 ws/proc 的镜像
         （见 ipqcSave），本身不是人填的。班次/车间/工序/检验员**不在这里** ——
         ipqcBlank() 现在留空、「+新记录」也不照抄，所以它们有值就是人填的。 */
      auto:["date","itemNo","po"], copyNo:true,
      ng(m){
        const b=+m.bad||0, q=parseFloat(String(m.qty||"").replace(",","."))||0;
        /* 跟制程记录表「不良率」那一格变红用同一个数：先四舍五入到 0.1%（pct 的口径）
           再比 > 5，显示 5.0% 的不算、5.1% 的算，两边不会在边界上对不上 */
        return q>0 && Math.round(b/q*1000)/10 > IPQC_NG_PCT;
      },
      /* 首页的合格率按件算（用户 2026-11-30），见 renderDash 的 modRate / aRate */
      pieces:m=>({ qty:parseFloat(String(m.qty||"").replace(",","."))||0, bad:+m.bad||0 }),
      /* 车间/工序 映射进了 itemNo/po；工序的印尼语跟车间有关，所以这一类单独走 tProc，
         别的板块 itemNo/po 是品号、PO 这类数据，不翻。 */
      label(f){
        const ws=(f.ws||f.itemNo||"").trim(), pc=(f.proc||f.po||"").trim();
        return (ws?tr(ws):tr("未命名"))+(pc?" · "+tProc(ws,pc):"");
      }
    },
    ipqcmat:{ notReport:true },     /* 产品资料 */
    ipqccat:{      /* 工序设置：车间 / 工序 / 不良描述目录，见「制程-工序设置」 */
      index(m,r){ m.cat=ipqcCatFull(r)?1:0; },      /* 内容在不在，给 hollow 用 */
      notReport:true, hollow:m=>!m.cat
    }
  },
  keys:["ipqc","mat","ipqccat"],
  open:()=>PR,
  box:"#ipqc",
  badge:"#psync",
  async reopen(rec){ if(!$("#ipqc").hidden) await ipqcLoad(rec.id); },
  screens:{ ipqc:{ view:"#ipqcv", enter:id=>enterIpqc(id), land:()=>ipqcShow("rec"), tabs:true } },
  list:"#iprec",
  fit:["#iprec .iprec-wrap","#ipmat .iprec-wrap"],
  live:[{ view:"#iprec", box:"#ipqc", on:"ipqc", types:()=>["ipqc","ncr"], span:()=>[$("#iprec-from").value,$("#iprec-to").value], note:"#iprec-scope", draw:()=>iprecRender() },
    { view:"#ipdash", box:"#ipqc", on:"ipqc", types:()=>["ipqc"], span:()=>["",""], note:"#ipd-scope", draw:()=>ipdashRender(), once:true }],
  row:{ table:"#iprec-table", lock:"#plockbtn", load:id=>ipqcLoad(id), key:()=>"ipqc" },
  synced(){ ipqcSetWake().catch(()=>{}); },
  /* 检查数量或任意一条不良明细，都说明这条记录真的被用过 */
  used(rec){
    return !!String((rec.fields||{}).qty||"").trim() ||
      ((rec.ipqc||{}).defects||[]).some(d=>String(d.model||"").trim()||String(d.desc||"").trim()||(lnum(d.n)||0)>0);
  },
  async pulled(rec, on, mark){
    if(rec.id===IPQC_CAT_ID) return ipqcCatPulled(rec);      /* 不在制程板块也要换：别的板块也用车间名和译文 */
    if($("#ipqc").hidden) return;
    if(rec.id===PM_ID && Array.isArray(rec.mat)){ PMAT=rec.mat; pmReindex(); pmatCount(); if($("#ipmat") && !$("#ipmat").hidden) pmatRender(); }
    else if(on(PR)) await ipqcLoad(rec.id);
    else if(rec.type==="ipqc") mark.list=true;
  },
  async redraw(mark){ if(mark.list && !$("#iprec").hidden) await iprecRender(); }
});
