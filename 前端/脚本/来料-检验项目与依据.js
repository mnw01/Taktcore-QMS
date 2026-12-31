/* ── 来料检验：一批 ───────────────────────────────────────────────── */
const IQC_ITEMS=[
  {k:"w",  zh:"重量", un:"KG"},
  {k:"t",  zh:"厚度", un:"KETEBALAN"},
  {k:"g",  zh:"克重", un:"GRAM"},
  {k:"s",  zh:"尺寸", un:"UKURAN"},
  {k:"lb", zh:"幅宽", un:"LEBAR"},
  {k:"ln", zh:"长度", un:"PANJANG"},
  {k:"nw", zh:"净重", un:"KG"},
  /* 湿度、气味 2026-10-06 加的（用户要求）。湿度是量出来的数（含水率 %），
     跟上面几项排在一起；气味跟外观一样是定性项，排在外观后面。
     老记录里没有这两项，iqcPaintItems / iqcLoad 读的时候会补成空白未勾选，
     不影响原来的判定和统计。 */
  {k:"mo", zh:"湿度", un:"KELEMBAPAN %"},
  /* 氧指数 2026-10-30 加的（用户要求）：阻燃材料测出来的数（LOI，%），跟湿度一样是
     量测项，排在它后面。标准按材料不同，由检验员填，不写死。老记录照样自动补空白未勾选。 */
  {k:"oi", zh:"氧指数", un:"INDEKS OKSIGEN %"},
  /* 外观是定性项，不像上面几项是量出来的数。「标准」「实际」两栏本来就是
     文本框（尺寸要填 28.2*28.4*147.2 这种复合值，所以没用数字键盘），
     填「无破损 / OK」这类描述直接就能用，结构不用改。 */
  {k:"ap", zh:"外观", un:"PENAMPILAN"},
  {k:"od", zh:"气味", un:"BAU"}
];
/* 来料 SPC 控制图的量测项（2026-12-19）。克重 / 厚度 / 幅宽 / 湿度直接取实测值；
   重量 / 长度 / 净重的「标准」是每卷（包）各自的标注值，卷与卷本来就不一样大，
   所以取「(实测 − 标注) / 标注」的百分比（dev）。尺寸是复合值（28.2*28.4*147.2）、
   氧指数实测写的是「>28」，都不是一个数，不画。湿度的标准是上限（usl），算 Cpk。 */
const IQC_SPC=[
  {k:"g",  zh:"克重"},
  {k:"t",  zh:"厚度"},
  {k:"lb", zh:"幅宽"},
  {k:"mo", zh:"湿度", usl:true},
  {k:"w",  zh:"重量偏差", dev:true},
  {k:"ln", zh:"长度偏差", dev:true},
  {k:"nw", zh:"净重偏差", dev:true}
];
/* 实测 / 标准都是文本框，会写成「47 mm」「2,15 m」「3.5 %」：取第一个数，逗号当小数点；
   「>28」「≤2级」这类不是量出来的数，不算 */
const iqcNum=v=>{ const t=String(v==null?"":v).replace(/,/g,".").trim(); if(/^[<>≤≥]/.test(t)) return null;
  const m=t.match(/-?\d+(?:\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const iqcUnit=v=>{ const m=String(v||"").trim().match(/[\d.]\s*([A-Za-z%]+)$/); return m ? m[1] : ""; };
/* 一批一个数：{k:[批均值, 参与的实测个数, 标准（最后一个能读出数的）, 单位]} */
function iqcSpcSum(r){
  const items=(r.iqc||{}).items||{}, out={};
  IQC_SPC.forEach(it=>{
    const d=iqcNormItem(items[it.k]); if(!d.on) return;
    const xs=[]; let sd=null, u="";
    d.rows.forEach(row=>{
      const a=iqcNum(row.actual), b=iqcNum(row.std);
      if(it.dev){ if(a!=null && b>0) xs.push((a-b)/b*100); return; }
      if(a==null) return;
      xs.push(a);
      if(b!=null){ sd=b; u=iqcUnit(row.std)||iqcUnit(row.actual)||u; } else if(!u) u=iqcUnit(row.actual);
    });
    if(xs.length) out[it.k]=[+(xs.reduce((q,x)=>q+x,0)/xs.length).toPrecision(6), xs.length, sd, u];
  });
  return out;
}
/* 一个检查项底下可以有好几排实测——布料一批是一包一包来的，检验员抽查 3 包
   5 包，每包一个实际值、各判各的。旧的来料 Excel 本来就是这么记的，只是表格
   结构不支持，靠把整行（连进料日期品号一起）重复一遍硬塞：8 个月 2824 个
   「批次×检查项」组合里 76.6% 都记了不止一个测量值，最常见是 4 排，纸箱尺寸
   经常 10~12 排。所以这里做成一排一包、可以增删。 */
function iqcBlankRow(){ return {qty:"",std:"",actual:"",result:"accept",remark:"",action:""}; }
/* 标准写死、不让改的检查项（用户 2026-10-06 定：气味 ≤2 级）。
   输入框只读、永远显示这个值；**勾上这一项时**才写进记录（记录表 / 导出要读
   std）—— 没勾的不写，否则每条来料记录都带着一个非空 std，isBlankReport 会把
   从没动过的空白批次当成"填过东西"，cleanupBlanks 就再也清不掉它们。 */
const IQC_FIXED_STD={ od:"≤2级" };
function iqcFixStd(k, d){
  const s=IQC_FIXED_STD[k];
  if(s && d && d.on) d.rows.forEach(r=>{ r.std=s; });
}
function iqcBlankItem(){ return {on:false,rows:[iqcBlankRow()]}; }
/* 2026-08-10 之前一个检查项只有一排（六个字段直接摊在 item 上）。老记录读出来
   先归一化成 rows[]，这样后面所有代码只认一种形状。 */
function iqcNormItem(d){
  if(!d) return iqcBlankItem();
  if(!Array.isArray(d.rows) || !d.rows.length){
    d.rows=[{qty:d.qty||"",std:d.std||"",actual:d.actual||"",
             result:d.result||"accept",remark:d.remark||"",action:d.action||""}];
  }
  d.rows=d.rows.map(r=>Object.assign(iqcBlankRow(),r||{}));
  ["qty","std","actual","result","remark","action"].forEach(k=>{ delete d[k]; });
  d.on=!!d.on;
  return d;
}
function iqcBlank(){
  const items={}; IQC_ITEMS.forEach(it=>{ items[it.k]=iqcBlankItem(); });
  return {
    id:uid(), type:"iqc", updatedAt:Date.now(), syncedAt:0,
    fields:{ date:today(), supplier:"", container:"", code:"", cat:"", name:"", spec:"", unit:"", qty:"", inspector:"" },
    iqc:{ items, fb:"" },
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}
  };
}
/* 发生工序：来料抽检 / 制程检验（用户 2026-12-31）。没选过的（含以前的记录）按「来料抽检」算，录入页、索引、筛选都用它 */
const IQC_PLACE_DEF="来料抽检";
const iqcPlaceOf = rec => (rec.fields||{}).place || IQC_PLACE_DEF;
/* "" = nothing checked yet (待检查), "accept"/"reject" once at least one item is on —
   mirrors fqc's checks.verdict vocabulary rather than lab's 合格/不合格 strings,
   since this is a per-item accept/reject checklist, closer in spirit to fqc's */
/* 自动判定（不含人工改判）—— 界面上要拿它跟改判值比，不一样才让填理由 */
function iqcAutoVerdict(rec){
  const items=(rec.iqc||{}).items||{};
  const on=Object.keys(items).map(k=>items[k]).filter(x=>x&&x.on);
  if(!on.length) return "";
  /* 任意一排不合格 → 这个检查项不合格 → 整批不合格。老记录可能还是单排的旧
     形状（没有 rows[]），两种都认，免得没打开过的老记录在记录表里判定错。 */
  const bad = x => Array.isArray(x.rows)
    ? x.rows.some(r=>r && r.result==="reject")
    : x.result==="reject";
  return on.some(bad) ? "reject" : "accept";
}
/* 对外的判定 = 有人工改判就用改判的。metaOf / 记录表 / 数据分析都走这个，
   所以改判之后统计口径自动跟着变，不用另外打补丁。 */
const iqcVerdict = rec => ((rec.iqc||{}).override || iqcAutoVerdict(rec));

/* ── 来料检验依据：大类 / 小类标准（用户 2026-11-20）──────────────────────
   数据来自云盘 公司资料/02_质量与实验室/来料检验(IQC)/：
     · 「大类-标准」12 份 + 「小类标准」23 份，**编号一律用 SN-WI-PZ（广东甜秘密版）**，不用 Prestova 的 PH-WI-PZ
       （用户 2026-11-20 定）。条款以 SN 版 PDF 为准 —— SN 版比 PH 版多了不少项目（防火喷棉 / 罗纹布的
       极限耗氧量、棕类的回潮率，以及甲醛、重金属这类型式试验），跟来料检查项对得上的都已收进来；
       「极限耗氧量」就是来料检查项里的「氧指数」。
       **标准会改版**：2026-11-20 防火喷棉 / 罗纹布换了新版（氧指数 28% / 32%、加厚度和含水率），云盘
       上的 PDF 日期不一定变（罗纹布那份新内容的文件日期还是 10-29），改的时候按内容比，别只看文件日期。
       小类里包角、无胶棉、珍珠棉三份 PDF 打不开，未收。
   只摘了跟来料检查项（IQC_ITEMS：重量 / 厚度 / 克重 / 尺寸 / 幅宽 / 长度 / 净重 / 湿度 / 氧指数 / 外观 / 气味）
   对得上的条款：it[检查项] = [参考条款, 技术要求（含正负公差）]。标准改版时改这里。
   找标准：先按「物料类别」，同一类底下再按「物料名称」分小类（商标类里的合格证 / 警示语…），
   **从上往下第一条命中的算数**，所以带名称条件的小类要排在同类的通用那条前面。
   公差只显示（录入页提示 + 报告「技术要求」栏），合不合格仍由检验员判。 */
const IQC_STDS=[
  /* ── 小类：按名称再分 ── */
  {k:"sn020", name:"合格证质量检验标准", no:"SN-WI-PZ-020", ver:"B/0", cat:/商标|label|stiker/i, nm:/合格证/,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","字体、材质、版本和内容与工艺要求一致；无褶皱、破损、污渍；无错印缺印"]}},
  {k:"sn021", name:"警示标质量检验标准", no:"SN-WI-PZ-021", ver:"A/3", cat:/商标|label|stiker/i, nm:/警示|warning/i,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","字体、材质、版本和内容与工艺要求一致；无褶皱、破损、污渍；无错印缺印"]}},
  {k:"sn014", name:"不干胶打印纸质量检验标准", no:"SN-WI-PZ-014", ver:"B/0", cat:/商标|label|stiker/i, nm:/不干胶|打印纸/,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","表面光滑，无褶皱、破损、污渍杂质"]}},
  {k:"sn013", name:"标签纸质量检验标准", no:"SN-WI-PZ-013", ver:"B/0", cat:/商标|label|stiker/i, nm:/标签纸|标签/,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","字体、材质、版本和内容与工艺要求一致；无褶皱、破损、污渍；无错印缺印"]}},
  {k:"sn027", name:"说明书质量检验标准", no:"SN-WI-PZ-027", ver:"A/3", cat:/说明书|buku|商标|label|stiker/i, nm:/说明书|manual|buku/i,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","字体、材质、版本和内容与工艺要求一致；无褶皱、破损、污渍；无错印缺印"]}},
  {k:"sn027c", name:"说明书质量检验标准", no:"SN-WI-PZ-027", ver:"A/3", cat:/说明书|buku/i,
   it:{s:["尺寸","长 ±1mm；宽 ±1mm"], ln:["尺寸","±1mm"], lb:["尺寸","±1mm"],
       ap:["外观","字体、材质、版本和内容与工艺要求一致；无褶皱、破损、污渍；无错印缺印"]}},
  {k:"sn034", name:"商标质量检验标准", no:"SN-WI-PZ-034", ver:"A/0", cat:/商标|label|stiker|trademark/i,
   it:{s:["尺寸 / GB/T 22848-2009","长宽 ±1mm；厚度 ±0.02mm"], t:["尺寸 / GB/T 22848-2009","±0.02mm"],
       ap:["外观 / QB/T 1952.2-2011","印刷清晰无模糊重影断线；同批次色差 ≥4级；缝线平直、粘贴牢固无翘边"]}},
  {k:"sn015", name:"打包带质量检验标准", no:"SN-WI-PZ-015", ver:"A/3", cat:/包装材料|kemasan|packaging/i, nm:/打包带/,
   it:{s:["尺寸","宽度 ±0.6mm；厚度 ±0.05mm"], lb:["尺寸","宽度 ±0.6mm"], t:["尺寸","厚度 ±0.05mm"],
       ap:["外观","色泽均匀、花纹清晰，无污染杂质；无开裂、损伤、穿孔"]}},
  {k:"sn028", name:"双面胶质量检验标准", no:"SN-WI-PZ-028", ver:"A/3", cat:/包装材料|kemasan|packaging/i, nm:/双面胶/,
   it:{s:["尺寸","宽度 ±1mm"], lb:["尺寸","宽度 ±1mm"],
       ap:["外观","两侧平整、表面光滑，无毛刺、褶皱、破损；无污渍、溢胶、接头"]}},
  {k:"sn019", name:"封口胶质量检验标准", no:"SN-WI-PZ-019", ver:"B/0", cat:/包装材料|kemasan|packaging/i, nm:/封口胶|胶带|tape/i,
   it:{s:["尺寸","宽度 ≤25mm：±0.5mm；>25mm：±1mm"], lb:["尺寸","≤25mm：±0.5mm；>25mm：±1mm"],
       ap:["外观","卷取均匀，无明显折皱、变形、色差；胶层厚薄均匀连续，无缺胶、分层"]}},
  {k:"sn025", name:"牛皮袋质量检验标准", no:"SN-WI-PZ-025", ver:"B/0", cat:/包装材料|kemasan|packaging/i, nm:/牛皮袋/,
   it:{s:["尺寸","长 +15/-10mm；宽 ±10mm"], ln:["尺寸","+15/-10mm"], lb:["尺寸","±10mm"],
       ap:["外观","无破损、污渍，光泽均匀；印刷清晰不掉色，与工艺要求一致"], od:["异味","无异味"]}},
  {k:"sn026", name:"牛皮纸质量检验标准", no:"SN-WI-PZ-026", ver:"A/3", cat:/包装材料|kemasan|packaging/i, nm:/牛皮纸/,
   it:{g:["克重","+10/-5g"], s:["尺寸","长 +15/-10mm；宽 ±10mm"], ln:["尺寸","+15/-10mm"], lb:["尺寸","±10mm"],
       ap:["外观","无破损、污渍，光泽均匀；印刷清晰不掉色，与工艺要求一致"], od:["异味","无异味"]}},
  {k:"sn029", name:"松紧带质量检验标准", no:"SN-WI-PZ-029", ver:"A/3", cat:/边带|拉手|pita/i, nm:/松紧/,
   it:{s:["尺寸","宽度 ≤32mm：±1mm；>32mm：±1.5mm；长度 ≤1%"], lb:["尺寸","≤32mm：±1mm；>32mm：±1.5mm"], ln:["尺寸","≤1%"],
       ap:["外观","无污渍、破损、霉变；无断边、松档、脱纬、跳纱；与封样色差 3~4级"], od:["异味","无异味"]}},
  {k:"sn016", name:"涤纶边带质量检验标准", no:"SN-WI-PZ-016", ver:"A/3", cat:/边带|拉手|pita/i, nm:/^(?!.*刺绣)/,   /* 刺绣片也记在边带类下，不是边带，不套 */
   it:{s:["尺寸","宽度 <25mm：±1.0mm；>25mm：偏差率 ≤5%"], lb:["尺寸","<25mm：±1.0mm；>25mm：偏差率 ≤5%"],
       g:["尺寸","单位长度质量偏差率 ≤5%"], w:["尺寸","单位长度质量偏差率 ≤5%"],
       ap:["外观","无污渍、破损、霉变、色差、毛边；每卷接头 ≤1个；与封样色差 ≥4级"], od:["异味","无异味"]}},
  {k:"sn024", name:"拉链质量检验标准", no:"SN-WI-PZ-024", ver:"A/3", cat:/拉链|resleting|zipper/i,
   it:{s:["尺寸","宽度 ±1mm"], lb:["尺寸","宽度 ±1mm"],
       ap:["外观","包装完好，手感柔软、啮合良好；无污渍、破损、霉变、色差、起毛毛边；100 米最多两个匹段结头"]}},
  {k:"sn017", name:"涤纶线、阻燃线、棉线、绣花线质量检验标准", no:"SN-WI-PZ-017", ver:"A/3", cat:/线类|benang|sofa line/i,
   it:{ln:["尺寸 / GB/T 4743-1995","L≤1000m：≤1%；1000<L≤5000m：≤2%；L>5000m：≤1.5%"],
       ap:["外观","薄膜包装无污渍；线卷之间无色差，套筒无破损；捻向与样品一致"], od:["异味","无异味"]}},
  {k:"sn022", name:"迷你弹簧质量检验标准", no:"SN-WI-PZ-022", ver:"A/3", cat:/./, nm:/迷你弹簧|mini ?spring/i,
   it:{s:["尺寸","长 ±1.5cm；宽 ±1cm；高 ±2cm（测中间部位）"],
       ap:["外观","无油迹、锈蚀、裂痕；袋网无破损脏污；每颗弹簧单独入袋"]}},
  {k:"sn035", name:"生物基悬浮芯质量检验标准", no:"SN-WI-PZ-035", ver:"A/0", cat:/./, nm:/悬浮芯/,
   it:{g:["克重 / GB/T 6343-2009","克重偏差 ≤±5%"],
       ap:["外观 / GB/T 3920-2008","与标准样品色差 ΔE ≤1.5；无油污、灰尘、金属屑；无直径 >3mm 杂质点"]}},
  {k:"sn036", name:"3D填充材料质量检验标准", no:"SN-WI-PZ-036", ver:"A/0", cat:/./, nm:/^(?!.*布).*(3d|填充)/i,   /* 「3D布」是面料，不算（2026-12-08 按物料资料核对） */
   it:{t:["表面质量 / GB/T 6342-1996","单层厚度 ±1mm"], g:["克重 / GB/T 6343-2009","密度偏差 ≤±5%"],
       ap:["外观 / GB/T 3920-2008","色差 ΔE ≤1.5；表面无塌陷扭曲；网格均匀，无断裂粘连变形"]}},
  /* ── 大类：按类别 ── */
  {k:"pz012", name:"防火罗纹布质量检验标准", no:"SN-WI-PZ-012", ver:"B/0", cat:/螺纹布|罗纹布|kainulir/i,
   /* 2026-11-20 按新版改（性能要求 2026/6/30、含水率 2026/8/27、220g 克重 2026/8/31 修订）：
      氧指数 ≥32%（原来「极限耗氧量 成品 ≥38%」）、克重按 300g / 220g 分档、加含水率 ≤5%（用户定按 5%） */
   it:{s:["尺寸","长宽 -2/+3cm"], lb:["尺寸","-2/+3cm"],
       g:["克重偏差 / GB/T 4669-2008","300g：300~330g/㎡；220g：220~240g/㎡"],
       w:["产品重量","单卷重量 > 单卷长度 × 标准克重"],
       oi:["氧指数 / GB/T 5454-1997","≥32%"],
       mo:["成分检测（含水率）","含水率 ≤5%（含水率测试仪接触测试）"],
       ap:["外观","色泽均匀；表面整洁、厚度均匀、干燥；无分层、颗粒残留、杂物、破洞、烂边"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz03", name:"无纺布质量检验标准", no:"SN-WI-PZ-03", ver:"B/0", cat:/无纺布|non ?woven/i,
   it:{lb:["幅宽","幅宽 >20cm：±0.5cm；≤20cm：+0.5cm"], g:["克重","15~80g：±3g/㎡；100g：-5/+10g/㎡"],
       ap:["布面质量","干燥清洁无油污；厚薄均匀；无破洞、撕裂、割口；每卷接头 ≤1个"], od:["异味","无异味"]}},
  {k:"pz02", name:"面料质量检验标准", no:"SN-WI-PZ-02", ver:"B/0", cat:/布料|面料|kain kain|fabric/i,
   it:{lb:["产品尺寸","有效幅宽 -0/+5cm"], ln:["产品尺寸","单卷比标识长度短 ≤0.5m，整批不允许负数"],
       g:["克重","按合同克重：≤70g ±5g；≥250g ±5%"],
       ap:["产品外观 / GB 250-2008","与确认样无明显差异；颜色色差 ≥4级；布面瑕疵按标准限度"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz04", name:"纸箱质量检验标准", no:"SN-WI-PZ-04", ver:"B/0", cat:/纸箱|kardus|cardboard/i,
   it:{s:["内空尺寸","长宽高：单瓦楞 ±3mm；双瓦楞 ±5mm"], mo:["含水率","含水率 8~14%"],
       ap:["外观要求","压痕线居中无破裂；箱面无破损污渍；印刷清晰、位置误差 ≤5mm；不允许潮湿"], od:["异味","不允许异味"]}},
  {k:"pz01", name:"钢线质量检验标准", no:"SN-WI-PZ-01", ver:"B/1", cat:/钢丝|钢线|kawat/i,
   it:{w:["重量偏差及要求","架子线 ≥500kg；捆扎线 250kg±1kg"], nw:["重量偏差及要求","架子线 ≥500kg；捆扎线 250kg±1kg"],
       s:["钢线线径 / 不圆度","线径 ≤φ2.0mm：-0.02/+0.01mm；φ2.0~3.0mm：-0.03/+0.01mm；不圆度 ≤0.2mm"],
       ap:["表面质量","表面光洁、无粉尘，磷化膜完整；无开裂、裂纹、折迭、结疤、氧化铁皮、锈蚀"]}},
  {k:"pz010", name:"PE膜质量检验标准", no:"SN-WI-PZ-010", ver:"A/3", cat:/pe卷膜|pe膜|pe ?film/i,
   it:{lb:["尺寸","<1000mm：±5mm；1000~2000mm：±7mm；>2000mm：±10mm"], s:["尺寸","幅宽 <1000mm：±5mm；1000~2000mm：±7mm；>2000mm：±10mm"],
       t:["尺寸","±0.005mm（离边 100mm 测 2~3 点取平均）"], ln:["尺寸","薄膜袋 ±10mm"],
       ap:["外观","光泽均匀，无破损、污渍、异物；晶点 ≤3个/㎡且直径 ≤0.5mm；无皱、刮痕、发粘、接头"], od:["异味","无异味"]}},
  {k:"pz011", name:"防火喷棉质量检验标准", no:"SN-WI-PZ-011", ver:"B/0", cat:/喷绵|喷棉|pading/i,
   /* 2026-11-20 按新版改（生效 2025/10/30，性能要求 2026/6/30 修订）：
      极限耗氧量改成「原材料阻燃粘胶氧指数 ≥28%」、克重 260~280g、加厚度（5 片叠放平均 35±5mm） */
   it:{s:["尺寸","长宽 -2/+3cm"], lb:["尺寸","-2/+3cm"],
       t:["尺寸（厚度）","5 片 30×30cm 叠放，平均厚度 35±5mm"],
       g:["克重偏差","260~280g/㎡"],
       w:["产品重量","单卷重量 > 单卷长度 × 标准克重（265g）"],
       oi:["极限耗氧量 / GB/T 5454-1997","原材料阻燃粘胶氧指数 ≥28%"],
       ap:["外观","色泽均匀；表面整洁、厚度均匀、干燥；无分层、颗粒残留、杂物、破洞、烂边"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz08", name:"棉毡质量检验标准", no:"SN-WI-PZ-08", ver:"B/0", cat:/打底|kapas hitam|pk\/|棉毡|base layer/i,
   it:{s:["尺寸","长宽：硬质棉 ±5mm；PK棉/热压棉/白、黑棉毡 -0.5/+1.5cm"], t:["尺寸","硬质棉：≤20mm +2mm；≥30mm ±3mm"],
       g:["克重偏差","标准克重 -20/+100g/㎡"],
       ap:["外观","色泽均匀；表面整洁、厚度均匀、干燥；无分层、杂物、破洞、烂边；拍打无明显掉粉"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  /* 片绵类、条棉类在物料资料里全是海绵（高弹透气绵、慢回弹绵、0 压绵、再生绵块、DCF/F 系列），原来片绵误归棉毡
     （用户 2026-12-08：「这个片棉类的标准怎么套到棉毡上去了呢？不应该是海绵吗」）；
     海棉原料类是发泡用的化工料（开孔剂、硅油、催化剂），海绵垫类是刺绣片、布套半成品，都不套海绵标准 */
  {k:"pz05", name:"海绵质量检验标准", no:"SN-WI-PZ-05", ver:"A/3",
   cat:/^(?!.*(原料|bahan baku|海绵垫)).*(海棉|海绵|spons|片绵|片棉|serpihan|条棉|kapas strip)/i,
   it:{s:["尺寸偏差","长宽：封边绵 ±0.5cm；普通/复合棉 +1cm；记忆棉 +3cm（不允许负公差）"],
       t:["尺寸偏差","<25mm：+1mm；25~75mm：+2mm；>75mm：+3mm（不允许负公差）"],
       ap:["外观","无硬块粉末；颜色与工艺要求一致；刀纹、气孔凹凸 ≤2mm；无边皮"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz06", name:"乳胶质量检验标准", no:"SN-WI-PZ-06", ver:"B/0", cat:/乳胶|latex/i,
   it:{s:["尺寸","长宽：卷材 0/+20mm；片材 ±10mm"], t:["尺寸","<25mm：-1/+2mm；25~75mm：0/+3mm；>75mm：0/+4mm"],
       ap:["外观","颜色均匀；无脏污破损、起皮脱层、异物硬块"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz07", name:"棕麻类质量检验标准", no:"SN-WI-PZ-07", ver:"B/0", cat:/棕|椰/,
   it:{s:["尺寸","长宽 ±5mm；对角线差 <20mm"], t:["尺寸","≤20mm：-0/+2mm；≥30mm：±3mm"],
       mo:["回潮率","回潮率 ≤14%"],
       ap:["外观","色泽均匀；表面平整，鼓包、凹坑 ≤10mm；无棕梗杂物"], od:["气味检测","无异味，气味等级 ≤2级"]}},
  {k:"pz09", name:"热熔胶质量检验标准", no:"SN-WI-PZ-09", ver:"A/3", cat:/热熔胶|hot ?melt/i,
   it:{w:["重量","不低于标准额定值"], nw:["重量","不低于标准额定值"],
       ap:["外观","批次间无明显色差；无可见异物、脏污、明显气泡"], od:["气味检测","无异味，气味等级 ≤2级"]}}
];
const IQC_STD_BY_K=Object.fromEntries(IQC_STDS.map(s=>[s.k,s]));
/* 自动找：类别 + 名称，第一条命中的 */
function iqcStdAuto(rec){
  const f=(rec&&rec.fields)||{}, cat=(f.cat||"").trim(), nm=(f.name||"").trim();
  if(!cat && !nm) return null;
  return IQC_STDS.find(s=>(s.cat.test(cat) || (s.nm && s.cat.source==="." )) && (!s.nm || s.nm.test(nm))) || null;
}
/* 这一批用哪份：检验员在「检验依据」里手选的优先（stdk），"none" = 不套标准，空 = 自动 */
function iqcStdOf(rec){
  const k=((rec&&rec.iqc)||{}).stdk||"";
  if(k==="none") return null;
  if(k && IQC_STD_BY_K[k]) return IQC_STD_BY_K[k];
  return iqcStdAuto(rec);
}
const iqcStdTitle = s => s ? "《"+s.name+"》"+s.no+"（"+s.ver+"）" : "";

