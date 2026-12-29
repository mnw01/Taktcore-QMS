/* ── 滚压测试：数据与界面（2026-12-17）────────────────────────────────────
   用户 2026-12-17：「增加一个测试板块放到工艺上面 —— 美标滚压测试 / 欧标滚压测试」，
   表单照体系文件 04_表单记录/F_实验室测试 下的《美标滚压测试记录A0.docx》《欧标滚压测试记录A0.docx》。
     · 两种记录两个 type：rollus（ASTM F1566）/ rolleu（EN 1957），共用这一个板块 #roll。
       服务端 SYNC_TYPES 里两个都登记了，漏了就拉不下来（见 worker.js 那段事故注释）。
     · 不在 MODULES 里：MODULES 是「检验」那一组，首页卡片、看板、不合格日历都按它算，
       测试记录不进那些统计（首页三处聚合都排掉了 ROLL_TYPES）。
     · 人填的格子：样品信息等在 fields（data-rf），其余全在 rec.roll 一个平铺对象里（data-rk），
       payload 键 "roll"（PAYLOAD_KEYS 里有它）。平均、变化量、变化率、各项结论都是现算的，不存。
     · 照片按阶段分组，槽位 rl_<组>-<时间>，组名见 ROLL_SPEC 的 pg；跟防火一样走 photos / hydratePhotos。 */
/* 侧边栏「测试」组按这个顺序排：压缩恢复放最上面（用户 2026-12-17：「压缩恢复测试在最上面」） */
const ROLL_TYPES=["comprec","rollus","rolleu"];
const ROLL_SPEC={
  rollus:{ zh:"美标滚压测试", std:"ASTM F1566", title:"床垫滚压耐久测试报告（ASTM F1566）",
    /* 测试过程 / 高度 / 软硬度的阶段：k 进存储键，不能改 */
    /* 阶段名（用户 2026-12-18）：中间30,000次 / 中间70,000次 / 100,000 次 → 一段 / 二段 / 三段；
       第一项是存储键，不动 */
    stages:[["b","测试前","预压后 6 min"],["30k","一段30,000次","1小时"],["70k","二段70,000次","1小时"],["100k","三段100,000次","24小时"]],
    pts:["测点 A","测点 B","测点 C"],
    basis:["客户规格 / 测试协议","内控","无依据，仅记录"],
    pg:[["pb","测试前"],["p30k","一段30,000次"],["p70k","二段70,000次"],["p100k","三段100,000次"]]
  },
  rolleu:{ zh:"欧标滚压测试", std:"EN 1957", title:"床垫滚压耐久测试报告（EN 1957）",
    stages:[["h0","100 次后（基准 h₀）"],["h1","30,000 次后（h₁）"]],
    pts:["测点 1","测点 2","测点 3","测点 4","测点 5"],
    basis:["客户规格","UNI 10707","内控","无依据，仅记录"],
    /* 外观检查三个阶段 + 软硬度两个阶段 */
    pg:[["ab","测试前"],["a100","预滚 100 次后"],["a30k","30,000 次后"],["s0","软硬度 · 100 次后（基准）"],["s1","软硬度 · 30,000 次后"]],
    apItems:["面料 / 缝线 / 拉链","绗缝 / 填充物移位","弹簧 / 芯材（可触及时）","围边 / 边缘 / 异响"]
  },
  /* 压缩恢复测试（用户 2026-12-17：「增加一个床垫压缩恢复测试，还要有测软硬度和压线力值录入」）。
     照《压缩床垫恢复报告》A/2：压缩前 + 拆包 1 / 24 / 48 / 72 小时量长宽和 8 个点位高度，
     平均恢复率 = 8 点平均 ÷ 压缩前高度；另两张表是欧标软硬度等级、压陷 25 / 40 / 65% 力值，各一行
     （一次只测一个样品，用户 2026-12-17：「删掉这一列，一行就行了」；键名仍带 _1）。
     数都在 rec.roll，计算见 crCalc；不用上面两种的 stages / pts（rlGrid 不会对它调用） */
  comprec:{ zh:"压缩恢复测试", std:"", title:"压缩床垫恢复测试报告", ver:"A/2",
    basis:["客户规格","内控","无依据，仅记录"],
    pg:[["r1h","拆包 1 小时"],["r24h","拆包 24 小时"],["r48h","拆包 48 小时"],["r72h","拆包 72 小时"],
        ["hc1","软硬度 · 测试曲线"],["hr1","软硬度 · 测试报告"],["ic1","压陷力值 · 测试报告"]]
  }
};
/* 压缩恢复：阶段（k 进存储键，不能改）、存放条件选项（第一个是新记录默认值） */
const CR_ST=[["0","压缩前"],["1h","拆包 1 小时"],["24h","拆包 24 小时"],["48h","拆包 48 小时"],["72h","拆包 72 小时"]];
/* 常温分 7 / 30 / 60 / 90 / 180 天（用户 2026-12-17；60 天是后加的「存放条件增加常温60天」） */
const CR_STORE=["高温 70 ℃ / 72 h","常温 7 天","常温 30 天","常温 60 天","常温 90 天","常温 180 天"];
/* 三个板块样品信息里原来的「客户」改成床垫类型（用户 2026-12-17），存在 fields.mtype */
const RL_MTYPE=["海绵床垫","弹簧床垫"];
const CR_NOTE="1. 高温箱取出后，拆包前产品需降温至室温；2. 测量方法需前后一致；3. 每个测量时段均需拍照。";
const ROLL_PURPOSE=["PVT","留样","客诉","研发"];
/* 状态调节美标 / 欧标统一定死（用户 2026-12-17：「欧标的状态调节不能固定死吗？26度湿度65%，美标也统一」） */
/* 2026-12-17 又定：设备固定 HD-F764-S、滚压速度固定 15 次/min、状态调节温度改 25 ℃ */
const ROLL_COND="25 ℃ / 65 %RH", ROLL_EQUIP="HD-F764-S", ROLL_SPEED="15 次/min";
/* 新记录默认：测试目的「留样」、判定依据「无依据，仅记录」（综合结论即「仅记录」）（用户 2026-12-17） */
const ROLL_DEF_PURPOSE="留样", ROLL_DEF_BASIS="无依据，仅记录";
/* 压缩恢复另有默认：判定依据「内控」、72 小时恢复率允许值 95%，填完 72 小时高度就自动判定（用户 2026-12-26） */
const CR_DEF_BASIS="内控";
const CR_DEF_LIM="95";
const ROLL_ICON={
  /* 正面看的滚筒（横躺的圆柱）压在床垫上；美标是六角形滚筒，多画两条棱线
     （圆套方块缩到 14px 像「用户」图标，2026-12-17 改成横圆柱） */
  rollus:'<ellipse cx="5.5" cy="8" rx="1.8" ry="3.6"/><path d="M5.5 4.4h13M5.5 11.6h13M18.5 4.4a1.8 3.6 0 0 1 0 7.2M7 6.2h11.6M7 9.8h11.6"/><rect x="2.5" y="14.6" width="19" height="5.4" rx="1.4"/>',
  rolleu:'<ellipse cx="5.5" cy="8" rx="1.8" ry="3.6"/><path d="M5.5 4.4h13M5.5 11.6h13M18.5 4.4a1.8 3.6 0 0 1 0 7.2"/><rect x="2.5" y="14.6" width="19" height="5.4" rx="1.4"/>',
  /* 压缩恢复：同一块床垫，上面两个向上的箭头（拆包后回弹） */
  comprec:'<rect x="2.5" y="14.6" width="19" height="5.4" rx="1.4"/><path d="M8 11.5V4M5.5 6.5 8 4l2.5 2.5M16 11.5V4M13.5 6.5 16 4l2.5 2.5"/>'
};
const rlSvg=(k,w)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(w||1.5)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ROLL_ICON[k]+'</svg>';
let RL=null, RL_KIND="rollus";
const RL_URLS={};
function rlSetURL(k,url){ if(RL_URLS[k]) URL.revokeObjectURL(RL_URLS[k]); if(url) RL_URLS[k]=url; else delete RL_URLS[k]; }
function rlClearURLs(){ Object.keys(RL_URLS).forEach(k=>rlSetURL(k,null)); }

function rlBlank(kind){
  return {
    id:uid(), type:kind||RL_KIND, updatedAt:Date.now(), syncedAt:0,
    fields:{ retainId:"", sku:"", mtype:"", size:"", prodDate:"", sampleNo:"",
             purpose:ROLL_DEF_PURPOSE, testDate:today(), inspector:"", itemNo:"", po:"" },
    roll: (kind||RL_KIND)==="comprec" ? { basis:CR_DEF_BASIS, lim_rec:CR_DEF_LIM, store:CR_STORE[0] } : { basis:ROLL_DEF_BASIS },
    locked:0,
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}, photosChecked:false
  };
}
function rlNorm(rec){ rec.fields=rec.fields||{}; if(!rec.roll) rec.roll={}; rec.photos=rec.photos||{}; rec.photoOps=rec.photoOps||{}; rec.serverPhotos=rec.serverPhotos||{}; return rec; }

/* ── 计算：平均、变化量、变化率、各项结论 ───────────────────────────────
   都从记录本身算（metaOf 也要用），不读界面 */
const rlNum=(rec,k)=>lnum(((rec&&rec.roll)||{})[k]);
const rlAvg=a=>{ const v=a.filter(x=>x!=null); return v.length ? v.reduce((x,y)=>x+y,0)/v.length : null; };
const rlR2=n=>n==null||!isFinite(n) ? null : Math.round(n*100)/100;
/* 显示：最多两位小数，变化量带正负号 */
function rlTxt(n,sign){
  if(n==null || !isFinite(n)) return "";
  const v=Math.round(n*100)/100, s=String(Math.abs(v));
  return sign ? (v>0?"+":v<0?"−":"")+s : (v<0?"−":"")+s;
}
/* 一张测量表（高度或软硬度）：每个阶段一行，最后一列平均；再算首末两个阶段的变化 */
function rlGrid(rec, pre){
  const sp=ROLL_SPEC[rec.type]; if(!sp) return null;
  const st=sp.stages.map(s=>s[0]), n=sp.pts.length;
  const val={}, avg={};
  st.forEach(s=>{ val[s]=[]; for(let i=0;i<n;i++) val[s].push(rlNum(rec,pre+"_"+s+"_"+i)); avg[s]=rlAvg(val[s]); });
  const a=st[0], z=st[st.length-1];
  /* 美标：变化量 = 100,000 次后 − 测试前（下降为负）；欧标：高度损失 = h₀ − h₁（下降为正） */
  const eu=rec.type==="rolleu";
  const dif=(x,y)=>x==null||y==null ? null : (eu ? x-y : y-x);
  const chg=[], pct=[];
  for(let i=0;i<n;i++){ const d=dif(val[a][i],val[z][i]); chg.push(d); pct.push(d==null||!val[a][i] ? null : d/val[a][i]*100); }
  const dA=dif(avg[a],avg[z]);
  /* full：首末两个阶段每个测点都有数。没填齐照样显示已填的平均，但不拿来判定（2026-12-29） */
  const full=[a,z].every(s=>val[s].every(x=>x!=null));
  return { st, val, avg, chg, pct, full, chgAvg:dA, pctAvg: dA==null||!avg[a] ? null : dA/avg[a]*100 };
}
/* 欧标软硬度：硬度值 H、软硬等级 Hs，基准 → 30,000 次后 */
function rlHard(rec){
  const H0=rlNum(rec,"H_0"), H1=rlNum(rec,"H_1"), S0=rlNum(rec,"Hs_0"), S1=rlNum(rec,"Hs_1");
  const dH=H0!=null&&H1!=null ? H1-H0 : null, dS=S0!=null&&S1!=null ? S1-S0 : null;
  return { H0,H1,S0,S1, dH, pH: dH==null||!H0 ? null : dH/H0*100, dS, pS: dS==null||!S0 ? null : dS/S0*100 };
}
/* 压缩恢复：各阶段 8 点平均高度、恢复率（÷ 压缩前高度）、压陷比（65% ÷ 25% 力值） */
function crCalc(rec){
  const H0=rlNum(rec,"H_0"), avg={}, rate={}, sf={}, full={};
  CR_ST.slice(1).forEach(([s])=>{
    const v=Array.from({length:8},(_,i)=>rlNum(rec,"H_"+s+"_"+i)), a=rlAvg(v);
    full[s]=v.every(x=>x!=null);      /* 8 点都有数才判定 */
    avg[s]=a; rate[s]= a==null||!H0 ? null : a/H0*100;
  });
  [1].forEach(i=>{ const a=rlNum(rec,"f25_"+i), b=rlNum(rec,"f65_"+i); sf[i]= a && b!=null ? b/a : null; });
  return { H0, avg, rate, sf, full };
}
/* 恢复率照原表留一位小数（83.9 %） */
const crPct=n=>n==null||!isFinite(n) ? "" : (Math.round(n*10)/10).toFixed(1);
/* 够不够允许值：按界面上显示的一位小数比，免得显示「95.0 %」却判 NG */
const crLow=(v,l)=>Math.round(v*10)/10<l;
/* 滚压的变化量同理按显示的两位小数比：正好等于允许值的不因小数误差判 NG（2026-12-29） */
const rlOver=(v,l)=>rlR2(v)>l;
/* 各判定项：allowTxt 打印用，act 是实测（显示文字），auto 是按允许值自动判的 OK / NG / ""，
   fin 是最终（人选了 OK/NG 就以人为准，没选用自动） */
function rlItems(rec){
  const r=rec.roll||{}, eu=rec.type==="rolleu", out=[];
  const lim=k=>lnum(r[k]);
  const fin=(k,auto)=>r[k]==="OK"||r[k]==="NG" ? r[k] : auto;
  if(rec.type==="comprec"){
    const c=crCalc(rec), v=c.rate["72h"], l=lim("lim_rec");
    const a = l!=null && v!=null && c.full["72h"] ? (crLow(v,l)?"NG":"OK") : "";
    return [{ k:"j_r", name:"72 小时恢复率", allow:"≥ "+(r.lim_rec||"____")+" %", act: v==null ? "" : crPct(v)+" %", auto:a, fin:fin("j_r",a) }];
  }
  /* 高度损失：美标是 −变化量（变化量是 100,000 次后减测试前），欧标本来就是 h₀ − h₁ */
  const h=rlGrid(rec,"h");
  const lossCm = h && h.chgAvg!=null ? (eu ? h.chgAvg : -h.chgAvg) : null;   /* 单位 cm（2026-12-18 起） */
  const lossPct= h && h.pctAvg!=null ? (eu ? h.pctAvg : -h.pctAvg) : null;
  let aH="";
  const lm=lim("lim_hmm"), lp=lim("lim_hpct");
  if((lm!=null||lp!=null) && lossCm!=null && h.full){
    aH = (lm!=null && rlOver(lossCm,lm)) || (lp!=null && lossPct!=null && rlOver(lossPct,lp)) ? "NG" : "OK";
  }
  out.push({ k:"j_h", name:"高度损失",
    allow:"≤ "+(r.lim_hmm||"____")+" cm 或 ≤ "+(r.lim_hpct||"____")+" %",
    act: lossCm==null ? "" : rlTxt(lossCm)+" cm / "+rlTxt(lossPct)+" %", auto:aH, fin:fin("j_h",aH) });
  if(!eu){
    const s=rlGrid(rec,"s"), v=s && s.pctAvg!=null ? Math.abs(s.pctAvg) : null, l=lim("lim_s");
    const a = l!=null && v!=null && s.full ? (rlOver(v,l)?"NG":"OK") : "";
    out.push({ k:"j_s", name:"压入量变化", allow:"≤ "+(r.lim_s||"____")+" %",
      act: v==null ? "" : rlTxt(v)+" %", auto:a, fin:fin("j_s",a) });
  }else{
    const hd=rlHard(rec);
    const v=hd.pH!=null ? Math.abs(hd.pH) : null, l=lim("lim_s");
    const a = l!=null && v!=null ? (rlOver(v,l)?"NG":"OK") : "";
    out.push({ k:"j_s", name:"硬度值变化", allow:"≤ "+(r.lim_s||"____")+" %",
      act: v==null ? "" : rlTxt(v)+" %", auto:a, fin:fin("j_s",a) });
    const w=hd.dS!=null ? Math.abs(hd.dS) : null, l2=lim("lim_hs");
    const a2 = l2!=null && w!=null ? (rlOver(w,l2)?"NG":"OK") : "";
    out.push({ k:"j_hs", name:"软硬等级变化", allow:"≤ "+(r.lim_hs||"____")+" 级",
      act: w==null ? "" : rlTxt(w)+" 级", auto:a2, fin:fin("j_hs",a2) });
  }
  out.push({ k:"j_ap", name:"外观", allow:"无破损、无开线、无弹簧外露",
    act: String(r.ap||"").trim(), auto:"", fin:fin("j_ap","") });
  return out;
}
/* 综合结论：人选了就以人为准；判定依据选「无依据，仅记录」→ 仅记录；
   有一项 NG → 不合格；全部 OK → 合格；其余（还没判完）→ 空 */
function rlVerdictAuto(rec){
  const r=rec.roll||{};
  if(r.basis==="无依据，仅记录") return "仅记录";
  const it=rlItems(rec);
  if(it.some(x=>x.fin==="NG")) return "不合格";
  if(it.every(x=>x.fin==="OK")) return "合格";
  return "";
}
function rlVerdict(rec){
  const c=((rec&&rec.roll)||{}).concl;
  return c==="合格"||c==="不合格"||c==="仅记录" ? c : rlVerdictAuto(rec||{});
}

