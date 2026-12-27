/* 不合格处理：给建索引、判断空记录、同步用的规则，格式见「公共-板块规则」。
   处理单 ncr 也算 notReport：它不是检验报告，不进首页统计、「最近的报告」、不合格日历，也不许被当空壳清掉
   （处理单的 fields 只有镜像出来的单号，按空壳判会被删）。
   hollow：这台设备用不认识它们的旧页面同步过，内容没存下来，时间却跟服务器一样，要重新下载 */
boardRules({
  types:{
    ncr:{
      /* 来源记录（检验记录表「处理」列靠它对上）和状态 */
      index(m,r){
        const t=r.ncr||{};
        m.nc={ no:t.no||"", src:t.src||"", srcId:t.srcId||"", st:t.status||"", cur:t.cur||0 };
      },
      notReport:true, photos:true,      /* 照片：全部结案 / 作废（locked）以后才清 */
      hollow:m=>!(m.nc && m.nc.st)
    },
    ncrcfg:{      /* 流程设置 */
      index(m,r){ m.cfg=r.ncrcfg?1:0; },      /* 内容在不在，给 hollow 用 */
      notReport:true, hollow:m=>!m.cfg
    }
  },
  keys:["ncr","ncrcfg"],
  open:()=>NC,
  used:rec=>!!rec.ncr      /* 还没编号、又没有车间 / 供应商的处理单，别的判据都挡不住 */
});
