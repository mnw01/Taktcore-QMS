/* 制程检验：给建索引、判断空记录、同步用的规则，格式见「公共-板块规则」 */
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
      auto:["date","itemNo","po"], copyNo:true
    },
    ipqcmat:{ notReport:true },     /* 产品资料 */
    ipqccat:{      /* 工序设置：车间 / 工序 / 不良描述目录，见「制程-工序设置」 */
      index(m,r){ m.cat=r.ipqccat?1:0; },      /* 内容在不在，给 hollow 用 */
      notReport:true, hollow:m=>!m.cat
    }
  },
  keys:["ipqc","mat","ipqccat"],
  open:()=>PR,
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
