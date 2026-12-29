/* ══ 实验室 ═══════════════════════════════════════════════════════════
   Two outputs from one set of numbers:
     · 海绵物性测试表 — the daily log, three samples (上/中/下) per batch
     · 实验室检验报告 — the A4 form, issued for a batch when one is asked for
   The report's ①②③ columns ARE the batch's three samples, so issuing one
   never means re-typing anything.

   Standards live in a single synced record rather than in this file, so the lab
   can add a model without a redeploy. Five numbers per model; every tolerance
   is derived from them:
       密度 ±5%      硬度 ±5      40%抗压 ±10%
   疲劳厚度减少/抗压硬度减少 (LAB_STD.fh/.fi) are two more, optional, per-model
   overrides of FAT_H_MAX/FAT_IFD_MAX (see fatHMaxOf()/fatIfdMaxOf()) — blank
   means "use the 6%/35% default", not "not tested" (unlike 回弹 below, where
   blank really does mean skip it). 疲劳抗压硬度减少's percentage itself is
   relative to the sample's own pre-fatigue 40%抗压硬度 reading either way
   (see fatIfdPct()), never the model's 40%抗压硬度 standard — only the
   threshold it's compared against is per-model, not the reading itself.
   回弹 is a floor, 压缩变形 a ceiling. A null 回弹 means the model is not
   tested for it (再生绵 / GSM 系列) — those cells stay "-" and never judge.

   Seeded from 实验室检测记录表2026.xlsx「标准」. That sheet had F2570-A's 抗压
   bounds as 140 / blank instead of 126 / 154; deriving them fixes it. ────── */
const LAB_STD_ID="__labstd";
const LAB_SEED=[
  /* 品号        密度 硬度  回弹  抗压  压缩 */
  ["D45W",        45, 30, null,   75, 8],
  ["DCF2430",     24, 30,   40,   80, 7],
  ["DCF2450",     24, 50,   40,  110, 7],
  ["DCF2470",     24, 70,   40,  140, 6],
  ["DCF2525",     25, 25,   40,   90, 6],
  ["DCF2550",     25, 50,   40,  110, 7],
  ["DCF2570",     25, 70,   40,  140, 6],
  ["F2030",       20, 30,   40,   80, 7],
  ["F2450",       24, 50,   40,  110, 7],
  ["F2450-A",     24, 50,   40,  110, 7],
  ["F2525",       25, 25,   40,   90, 6],
  ["F2570",       25, 70,   40,  140, 6],
  ["F2570-A",     25, 70,   40,  140, 6],
  ["F2590-A",     25, 90,   40,  140, 6],
  ["F2670-A",     26, 70,   40,  140, 6],
  ["F2830-A",     28, 30,   50,  110, 6],
  ["F2880",       28, 80,   30,  235, 6],
  ["F3060-A",     30, 60,   40,  160, 6],
  ["F3360-A",     33, 60,   45,  180, 6],
  ["F3380-A",     33, 80,   45,  230, 6],
  ["F4090",       40, 90,   30,  295, 7],
  ["GSMF2830",    28, 30, null,   55, 8],
  ["GSMF3020",    30, 20, null,   55, 8],
  ["GSMF4030",    40, 30, null,   60, 6],
  ["LMF4530",     45, 30,   35,  100, 6],
  ["TF2570-A",    25, 70,   40,  140, 6]
];
const LAB_ITEMS=[
  {k:"den", zh:"密度",         un:"kg/m³",   rpt:"海绵密度",      ref:"GB/T 6343-2009 / WI-57",        req:"±5%"},
  {k:"hard",zh:"硬度",         un:"ASKER-F", rpt:"海绵表面硬度",  ref:"WI-58",                         req:"±5"},
  {k:"reb", zh:"回弹率",       un:"%",       rpt:"海绵回弹率",    ref:"GB/T 6670-2008 / WI-59",        req:"最低"},
  {k:"ifd", zh:"40% 抗压硬度", un:"N",       rpt:"40% 压陷硬度",  ref:"GB/T 10807-2006 方法B / WI-61", req:"±10%"},
  {k:"cs",  zh:"永久压缩变形率",un:"% (90%)", rpt:"压缩永久变形",  ref:"GB/T 6669-2008 / WI-66",        req:"最高"}
];
const LAB_POS=["上","中","下"];
const FAT_H_MAX=6, FAT_IFD_MAX=35;   /* 8万次疲劳: 厚度减少 ≤6%, 抗压硬度减少 ≤35% */
/* 抗压硬度减少 2026-08-04 起按 N 记录，回到旧纸质表的口径（之前是让检验员直接
   填百分比）。35% 这个阈值本身对所有品号都一样，但分母**不是**品号标准表里的
   固定值——同一品号不同批次实测的 40% 抗压硬度本来就会有正常波动，拿标准当
   分母不准；应该拿"这支样品自己疲劳前实测的 40% 抗压硬度"（疲劳测的是哪个
   位置——上/中/下，就用那个位置自己的实测值）当分母。这支样品那个位置没测
   40%抗压硬度就没法换算——跟别的测试项"没有标准就不判定"是同一个道理，
   不能算不合格，只能算"记了但没判"。 */
function fatIfdPct(i,ifd0){
  const n=lnum(i), base=lnum(ifd0);
  return (n!=null && base) ? n/base*100 : null;
}
/* 2026-08-04: 疲劳的两个阈值从"所有品号统一 6%/35%"改成品号标准表里可以按
   品号覆盖（`LAB_STD` 新增 `fh`/`fi` 两列）。留空的品号（包括标准表里压根没有
   这个品号的情况）都退回 FAT_H_MAX/FAT_IFD_MAX 这两个全局默认值，不是"没有
   标准就不判定"——疲劳的厚度减少本来就不需要这个品号有没有 40%抗压硬度这类
   标准才能判，回退到全局默认最安全，不会让原来一直在判的品号突然变成不判。 */
function fatHMaxOf(model){ const s=labStdOf(model); return (s&&s.fh!=null)?s.fh:FAT_H_MAX; }
function fatIfdMaxOf(model){ const s=labStdOf(model); return (s&&s.fi!=null)?s.fi:FAT_IFD_MAX; }

let LAB_STD=[];          /* [{m,d,h,rb,p,cs,fh,fi}] */
let LR=null;             /* the batch currently open */
let LAB_DAY_SIG="";      /* see labRefreshList() — skips the DOM rebuild when nothing it shows changed */

/* 印尼当地小数点习惯写逗号（"200,5" 意思是 200.5，历史 Excel 里到处都是），
   JS 的 parseFloat 一碰到逗号就停，"10,55" 会被读成 10，小数部分整个丢掉——
   这不是显示没保留两位，是求和之前数值本身就已经被削掉了。只替换第一个
   逗号：像"149*200,5*1"这种多值复合字符串本来就不会走 lnum()，只有单一
   数值字段（数量、测量值）才调它，不会误伤复合值里后面的分隔符。 */
const lnum = v => {
  if(v===""||v==null) return null;
  const n=parseFloat(String(v).replace(",","."));
  return isFinite(n) ? n : null;
};
const r2   = n => Math.round(n*100)/100;
const uid  = () => crypto.randomUUID ? crypto.randomUUID() : "r"+Date.now()+Math.random().toString(36).slice(2);
function ymdToday(){
  const d=new Date(), p=n=>String(n).padStart(2,"0");
  return String(d.getFullYear()%100).padStart(2,"0")+p(d.getMonth()+1)+p(d.getDate());
}
/* a fresh batch's 批号 defaults to the day before 测试日期 (today) — foam is
   cut one day and tested the next, so a brand-new batch on 8/2 is dated 8/1
   by default, not 8/2.
   "+ 新批次" 只在**同一天之内**把上一批的 ymd 带过去（见它的处理器），这样
   手动改过的日期不用每条都改一遍；跨天就回到这里的默认值，流水号也一并归 01。 */
function ymdYesterday(){
  const d=new Date(); d.setDate(d.getDate()-1);
  const p=n=>String(n).padStart(2,"0");
  return String(d.getFullYear()%100).padStart(2,"0")+p(d.getMonth()+1)+p(d.getDate());
}
/* DD/MM/YYYY (what the rest of the app uses) → YYYY/MM/DD (what the report prints) */
function slashDate(dmy){
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(dmy||"").trim());
  if(!m) return String(dmy||"");
  const p=n=>String(n).padStart(2,"0");
  return m[3]+"/"+p(m[2])+"/"+p(m[1]);
}

function labStdOf(model){ return LAB_STD.find(s=>s.m===model)||null; }
function labBounds(model){
  const s=labStdOf(model);
  if(!s) return null;
  return {
    /* 标准表里留空的 = 这个品号不测此项，不判（原来存成 0，读数全判不合格，2026-12-29） */
    den : s.d==null  ? null : {std:s.d,  lo:r2(s.d*0.95), hi:r2(s.d*1.05)},
    hard: s.h==null  ? null : {std:s.h,  lo:s.h-5,        hi:s.h+5},
    reb : s.rb==null ? null : {std:s.rb, lo:s.rb, hi:null},
    ifd : s.p==null  ? null : {std:s.p,  lo:r2(s.p*0.9),  hi:r2(s.p*1.1)},
    cs  : s.cs==null ? null : {std:s.cs, lo:null,         hi:s.cs}
  };
}
/* "" = nothing typed · "na" = model has no standard for this item */
function judgeVal(b,v){
  const n=lnum(v);
  if(n==null) return "";
  if(!b) return "na";
  if(b.lo!=null && n < b.lo-1e-9) return "no";
  if(b.hi!=null && n > b.hi+1e-9) return "no";
  return "ok";
}
/* One verdict per sample, the way the record sheet has always worked: a batch
   can have 上 fail while 中 and 下 pass. The fatigue test is run on a single
   sample, so it only counts against that one. */
function labJudgeSample(rec,i){
  const b=labBounds(rec.lab.model);
  let any=false, bad=false;
  if(b){
    LAB_ITEMS.forEach(it=>{
      const r=judgeVal(b[it.k],(rec.lab.v[it.k]||[])[i]);
      if(r==="ok"||r==="no") any=true;
      if(r==="no") bad=true;
    });
  }
  const f=rec.lab.fat||{};
  if(f.on && f.at===i){
    if(lnum(f.h)!=null){ any=true; if(lnum(f.h)>fatHMaxOf(rec.lab.model)) bad=true; }
    if(lnum(f.i)!=null){
      const ifdPct=fatIfdPct(f.i,(rec.lab.v.ifd||[])[i]);
      if(ifdPct!=null || !b) any=true;      /* 这支没有疲劳前的抗压硬度就算不出减少多少，不当合格（2026-12-29） */
      if(ifdPct!=null && ifdPct>fatIfdMaxOf(rec.lab.model)) bad=true;
    }
  }
  /* 没有标准的品号只记录不判；疲劳用的是通用限值，超了照样不合格。
     改这里要同步改 tools/struct-agent/qa.mjs 的 labJudge，并把首页的 LAB_NG_KEY 换一个名字 */
  if(!b) return bad ? "不合格" : any ? "-" : "";
  return any ? (bad?"不合格":"合格") : "";
}
/* 勾了疲劳测试、结果没填全：提交时说一声 */
function labFatMiss(rec){
  const f=rec.lab.fat||{}; if(!f.on) return "";
  if(lnum(f.h)!=null && fatIfdPct(f.i,(rec.lab.v.ifd||[])[f.at])!=null) return "";
  return L3("疲劳测试的数据不完整，报告上该项不判定。","Data uji fatigue belum lengkap, item ini tidak dinilai di laporan.","Fatigue test data is incomplete, so that item is not judged on the report.");
}
/* the batch takes the worst of its three — that is what the report's 综合判定 needs */
function labJudge(rec){
  const v=LAB_POS.map((p,i)=>labJudgeSample(rec,i));
  if(v.includes("不合格")) return "不合格";
  if(v.includes("合格"))   return "合格";
  if(v.includes("-"))      return "-";
  return "";
}
const labVerdict       = rec   => (rec.lab.override || labJudge(rec));
/* a manual re-judgement is entered against the batch and carries to all three */
const labSampleVerdict = (rec,i)=> (rec.lab.override || labJudgeSample(rec,i));

/* ── standards: one synced record, seeded on first run ────────────── */
/* LAB_STD_SEEDED：现在内存里这份是内置种子，不是从本机库 / 服务器来的。
   LAB_STD_DIRTY：标准表这一屏真的改过（加行 / 改格 / 删行），才需要写库。 */
let LAB_STD_SEEDED=false, LAB_STD_DIRTY=false;
async function loadLabStd(){
  let rec=null;
  try{ rec=await dbGet(LAB_STD_ID); }catch(e){}
  if(rec && Array.isArray(rec.std) && rec.std.length){ LAB_STD=rec.std; LAB_STD_SEEDED=false; return; }
  /* 本机没有：种子**只放内存，不落库**（2026-12-19）。原来这里立刻 saveLabStd()，
     以「现在」为版本存成待推 —— 管理员换新设备 / 清过缓存后一进实验室（boot 里
     route() 先于第一次同步），这份种子比服务器上的正式标准表新，推上去就把它盖掉了，
     而拉取又不覆盖本机待推的记录。现在等同步拉下来（pullAll 那边会换掉 LAB_STD）。 */
  LAB_STD=LAB_SEED.map(a=>({m:a[0],d:a[1],h:a[2],rb:a[3],p:a[4],cs:a[5]}));
  LAB_STD_SEEDED=true;
}
async function saveLabStd(){
  /* 只有管理员写得了标准表（服务端也只收管理员的）。QC / 观察者这边不写本机：写了推不上去，
     还会比服务器那份新，挡住同步下来的正式标准 */
  if(!isAdmin()) return true;
  /* 没改过就不写：只是打开标准表看一眼再离开，不该产生一个「现在」版本去盖服务器 */
  if(!LAB_STD_DIRTY) return true;
  /* 改的是种子、而这次打开还没成功同步过：服务器上很可能有正式标准表，整份推上去会盖掉它 */
  if(LAB_STD_SEEDED && SYNC.enabled && !SYNC.at){
    toast(tr("标准表尚未加载，请联网后稍候再修改")); return false;
  }
  const rec={ id:LAB_STD_ID, type:"labstd", updatedAt:Date.now(),
              fields:{}, std:LAB_STD, syncedAt:0, photoOps:{}, serverPhotos:{},
              caps:{}, flags:{}, fits:{}, photos:{} };
  try{
    const old=await dbGet(LAB_STD_ID);
    if(old){ rec.syncedAt=old.syncedAt||0; rec.updatedAt=recStamp(old); }
  }catch(e){}
  try{ await dbPut(rec); LAB_STD_DIRTY=false; LAB_STD_SEEDED=false; scheduleSync(300); return true; }
  catch(e){ toast(tr("标准表保存失败")); return false; }
}

/* ── a batch ──────────────────────────────────────────────────────── */
function labBlank(){
  const v={}; LAB_ITEMS.forEach(it=>{ v[it.k]=["","",""]; });
  return {
    id:uid(), type:"lab", updatedAt:Date.now(), syncedAt:0,
    fields:{ itemNo:"", po:"", testDate:today(), note:"" },
    lab:{ model:"", ymd:ymdYesterday(), seq:"01", line:"A01",
          v, fat:{on:false,at:1,h:"",i:""}, override:"", why:"", rpt:{} },
    caps:{}, flags:{}, fits:{}, photos:{}, photoOps:{}, serverPhotos:{}
  };
}
function labBatchNo(l){
  return (l.ymd||"")+(l.seq||"")+(l.line||"");
}
function labSave(){
  if(!LR) return;
  LR.fields.itemNo = LR.lab.model||"";
  LR.fields.po     = labBatchNo(LR.lab);
  LR.updatedAt=recStamp(LR);
  return saveSoon(LR, 400, async()=>{
    labRelabel(); scheduleSync();
    await labRefreshList();
  });
}
function labRelabel(){
  const lb=$("#lacts-sel"); if(lb) lb.textContent=labLabel(LR);
}
function labLabel(r){
  const f=r.fields||r;
  const a=(f.itemNo||"").trim()||"未选品名";
  const b=(f.po||"").trim();
  return a+(b?" · "+b:"");
}

/* ── measurement grid ─────────────────────────────────────────────── */
function labBuildGrid(){
  /* #lfat-hcap's threshold is per-model now (LAB_STD.fh, falls back to
     FAT_H_MAX) — LR isn't necessarily loaded yet when this runs at boot, so
     that label is set in labPaintGrid() instead, which always runs with a
     real LR right after. #lfat-icap has no threshold to show (N isn't itself
     bounded — see fatIfdPct's comment), so it's static here. */
  $("#lfat-icap").textContent="抗压硬度减少 N";
  const host=$("#lgrid"); host.innerHTML="";
  const hd=el("div","lrow hd");
  hd.innerHTML='<div class="lname">检验项目</div><div>执行标准</div>'+
    LAB_POS.map(p=>'<div style="text-align:center">'+p+'</div>').join('')+
    '<div style="text-align:center">判定</div>';
  host.appendChild(hd);
  LAB_ITEMS.forEach(it=>{
    const row=el("div","lrow"); row.dataset.item=it.k;
    row.innerHTML=
      '<div class="lname">'+esc(it.zh)+'<small>'+esc(it.un)+'</small></div>'+
      '<div class="lspec" data-spec="'+it.k+'"></div>'+
      LAB_POS.map((p,i)=>'<div><input data-lv="'+it.k+'" data-i="'+i+'" inputmode="decimal" '+
        'aria-label="'+esc(it.zh+" "+p)+'"></div>').join('')+
      '<div class="lverd" data-iv="'+it.k+'"></div>';
    host.appendChild(row);
  });
  /* per-sample verdicts: the record sheet's 判定 column, one per 上/中/下 */
  const ft=el("div","lrow");
  ft.innerHTML='<div class="lname">本支判定</div><div class="lspec"></div>'+
    LAB_POS.map((p,i)=>'<div class="lverd" data-sv="'+i+'"></div>').join('')+
    '<div></div>';
  host.appendChild(ft);
}
function labPaintGrid(){
  const b=labBounds(LR.lab.model);
  /* thresholds come from the constants unless this model overrides them in
     the standards table, so a spec change there is one edit and the label,
     the judging and the printed 技术要求 can never disagree */
  $("#lfat-hcap").textContent=tr("厚度减少 %")+(LATIN?" (≤ ":"（≤")+fatHMaxOf(LR.lab.model)+P_RP;
  LAB_ITEMS.forEach(it=>{
    const bd=b?b[it.k]:null;
    const spec=$('[data-spec="'+it.k+'"]');
    if(!b)       spec.innerHTML='<b>—</b>无标准';
    else if(!bd) spec.innerHTML='<b>—</b>不测此项';
    else if(it.k==="reb") spec.innerHTML='<b>'+bd.std+'</b>≥ '+bd.lo;
    else if(it.k==="cs")  spec.innerHTML='<b>'+bd.std+'</b>≤ '+bd.hi;
    else                  spec.innerHTML='<b>'+bd.std+'</b>'+bd.lo+' ~ '+bd.hi;
    let bad=0, filled=0;
    LAB_POS.forEach((p,i)=>{
      const inp=$('[data-lv="'+it.k+'"][data-i="'+i+'"]');
      inp.value=LR.lab.v[it.k][i]||"";
      const r=judgeVal(bd,inp.value);
      inp.classList.toggle("bad",r==="no");
      inp.classList.remove("warn");
      if(r==="no") bad++;
      if(r==="ok"||r==="no") filled++;
    });
    const cell=$('[data-iv="'+it.k+'"]');
    if(!bd){ cell.textContent = filled?"—":""; cell.className="lverd na"; }
    else if(!filled){ cell.textContent=""; cell.className="lverd"; }
    else { cell.textContent = bad?"不合格":"合格"; cell.className="lverd "+(bad?"no":"ok"); }
  });
  LAB_POS.forEach((p,i)=>{
    const c=$('[data-sv="'+i+'"]'); if(!c) return;
    const v=labSampleVerdict(LR,i);
    c.textContent=v||"";
    c.className="lverd "+(v==="合格"?"ok":v==="不合格"?"no":"na");
  });
  labPaintVerdict();
}
function labPaintVerdict(){
  const auto=labJudge(LR), shown=labVerdict(LR);
  const badge=$("#lverdict");
  badge.textContent = shown || "待填";
  badge.className="lbadge "+(shown==="合格"?"ok":shown==="不合格"?"no":"na");
  $("#lvoverride").value=LR.lab.override||"";
  const differs = LR.lab.override && LR.lab.override!==auto;
  $("#lwhywrap").hidden = !differs;
  $("#lwhy").value=LR.lab.why||"";
  labPaintRpt();                          /* 报告信息里的「综合判定」跟着实测值变 */
  /* 输入是 N（旧表口径），35% 的判定阈值是对百分比定的，分母是这支样品自己
     疲劳前测的 40% 抗压硬度（不是品号标准）——这行提示把填进去的 N 换算成
     百分比，方便检验员对照标准 */
  const ifdPct=fatIfdPct(LR.lab.fat.i,(LR.lab.v.ifd||[])[LR.lab.fat.at]);
  $("#lfat-abs").textContent = ifdPct!=null
    ? "≈ "+r2(ifdPct)+(LATIN?"% (≤ ":"%（≤")+fatIfdMaxOf(LR.lab.model)+"%"+P_RP : "";
}
/* DD/MM/YYYY (what the record stores) ↔ YYYY-MM-DD (what <input type=date> wants) */
const toDateInput = dmy => {
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(dmy||"").trim());
  return m ? m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0") : "";
};
const fromDateInput = v => {
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v||""));
  return m ? m[3]+"/"+m[2]+"/"+m[1] : "";
};
/* 批号 前 6 位 YYMMDD ↔ the date picker's YYYY-MM-DD */
const ymdToInput = ymd => {
  const m=/^(\d{2})(\d{2})(\d{2})$/.exec(String(ymd||"").trim());
  return m ? "20"+m[1]+"-"+m[2]+"-"+m[3] : "";
};
const inputToYmd = v => {
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v||""));
  return m ? m[1].slice(2)+m[2]+m[3] : "";
};
/* Fixed lists, because 流水 and 机台 come from a short known set — but any value
   already on a record is kept as an option so old or odd batches never silently
   change when they are opened. */
function labFillPicks(){
  const opts=(sel,list,cur)=>{
    const all=list.slice();
    if(cur && !all.includes(cur)) all.push(cur);
    sel.innerHTML='<option value=""></option>'+all.map(v=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join("");
    sel.value=cur||"";
  };
  const p2=n=>String(n).padStart(2,"0");
  const seqs=[],lines=[];
  for(let i=1;i<=20;i++){ seqs.push(p2(i)); lines.push("A"+p2(i)); }
  opts($("#lbt-seq"),seqs,LR.lab.seq||"");
  opts($("#lbt-line"),lines,LR.lab.line||"");
}
function labPaintHead(){
  const sel=$("#lmodel");
  sel.innerHTML='<option value="">— 选品名 —</option>'+
    LAB_STD.map(s=>'<option value="'+esc(s.m)+'">'+esc(s.m)+'</option>').join('')+
    '<option value="__free">其他 / 无标准…</option>';
  const known=LAB_STD.some(s=>s.m===LR.lab.model);
  if(LR.lab.model && !known){
    sel.insertAdjacentHTML("beforeend",'<option value="'+esc(LR.lab.model)+'">'+esc(LR.lab.model)+'</option>');
  }
  sel.value=LR.lab.model||"";
  $("#lstdname").textContent = LR.lab.model
    ? (labStdOf(LR.lab.model)?"":"该品号没有标准，仅记录、不判定") : "";
  $("#lbt-ymd").value=ymdToInput(LR.lab.ymd);
  labFillPicks();
  $("#lbt-date").value=toDateInput(LR.fields.testDate);
  $("#lbt-note").value=LR.fields.note||"";
  const f=LR.lab.fat;
  $("#lfat-on").checked=!!f.on;
  $("#lfat-at").value=String(f.at==null?1:f.at);
  $("#lfat-h").value=f.h||"";
  $("#lfat-i").value=f.i||"";
  ["lfat-at","lfat-h","lfat-i"].forEach(id=>{ $("#"+id).disabled=!f.on; });
}
function labPaintAll(){
  labPaintHead(); labPaintGrid(); labRelabel(); labPaintRpt(); lphBuildPhotoGrid();
  paintLockUI(LR, "#labv", "#llockbtn", "#llockbar");
}
lockGate("#labv", ()=>!!(LR && LR.locked));
$("#llockbtn").addEventListener("click",async()=>{
  const rec=LR, go=await lockAsk(LR, LR && !LR.locked ? [labFatMiss(LR), labOverallWarn(LR), await rptNoWarn(LR, (LR.lab.rpt||{}).no)].filter(Boolean).join("\n") : "", ()=>LR, true); if(!go) return;
  /* 提交：先定报告编号，锁定和编号一起存、一起传；解锁直接存 */
  if(go==="lock"){ if(!(await rptNoLock(rec, ()=>LR, ()=>{ labPaintRpt(); labSave(); }))) return; } else labSave();
  paintLockUI(LR, "#labv", "#llockbtn", "#llockbar");
  /* 在记录表上点的：表上的圆点 / 压暗 / 「查看」实心空心要当场变。
     这张表画的是 LAB_SHEET（打开记录表时读出来的完整记录），跟 LR 是两份
     对象，labSave 写库也不会回填它 —— 所以原来点了提交，表上什么都不动，
     得退出去再进来才看得到。把缓存里那一条换成 LR 再重画，不用等写库。 */
  if(LAB_VIEW==="sheet" && LAB_SHEET){
    const i=LAB_SHEET.findIndex(r=>r.id===LR.id);
    if(i>=0){ LAB_SHEET[i]=LR; labRenderRec(); }
  }
});

/* ── today's batches ──────────────────────────────────────────────── */
async function labRefreshList(){
  let rows=[];
  try{ rows=(await metaAll()).filter(m=>m.type==="lab"); }catch(e){}
  rows.sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  const day=(LR&&LR.fields.testDate)||today();
  /* meta 里的 testDate 是 trim 过的（见 metaOf），预筛要拿同样口径的值比 */
  const dayT=String(day||"").trim();
  const recs=[];
  for(const m of rows){
    /* **先用索引筛，再读全量。** 读一条完整记录比比对一个字符串贵几个数量级，
       而 testDate 就在索引里。实测 1,345 条：218ms → 1ms（桌面 SSD，手机更慢），
       而 labSave() 每次保存都会调到这里。
       内层那句原样比对保留不动，所以行为逐例不变 —— 预筛只是提前跳过
       肯定不匹配的，不改变任何一条记录的收/不收。 */
    if(m.testDate!==dayT) continue;
    let r; try{ r=await dbGet(m.id); }catch(e){ continue; }
    if(r && (r.fields||{}).testDate===day) recs.push(r);
  }
  recs.sort((a,b)=>labBatchNo(a.lab).localeCompare(labBatchNo(b.lab)));
  /* labSave() calls this after EVERY edit anywhere in the module, including
     fields this list never shows (报告编号/委托单位/... on the 检验报告信息
     screen don't touch model/testDate/verdict/override). Tearing the list down
     and rebuilding it via innerHTML="" when nothing it renders actually
     changed was making the page visibly jump on every keystroke there — the
     list sits right below 检验报告信息 and is often still partly on screen,
     so destroying and recreating its rows breaks the browser's scroll anchor.
     Skip the rebuild entirely when this signature hasn't moved. */
  const sig=day+"|"+(LR&&LR.id||"")+"|"+
    recs.map(r=>r.id+":"+labVerdict(r)+":"+(r.lab.override||"")).join(",");
  if(sig===LAB_DAY_SIG) return;
  LAB_DAY_SIG=sig;
  const host=$("#lday"); host.innerHTML="";
  $("#ldaycount").textContent=day+" · "+recs.length+" "+tr("批");
  if(!recs.length){ host.innerHTML='<div class="lempty">该日暂无记录。</div>'; return; }
  recs.forEach(r=>{
    const v=labVerdict(r);
    const b=el("button","lbrow"+(LR&&r.id===LR.id?" on":"")); b.type="button";
    b.innerHTML='<span class="bn">'+esc(r.lab.model||"未选品名")+
      '<small>'+esc(labBatchNo(r.lab))+'</small></span>'+
      '<span class="bv '+(v==="合格"?"ok":v==="不合格"?"no":"na")+'">'+esc(v||"待填")+'</span>'+
      '<span class="bv na">'+(r.lab.override?"人工":"")+'</span>';
    b.addEventListener("click",()=>labLoad(r.id));
    host.appendChild(b);
  });
}
async function labLoad(id){
  let r; try{ r=await recRead(id); }catch(e){ return; }
  if(!r) return;
  LR=Object.assign(labBlank(),r);
  LR.fields=Object.assign({testDate:today(),note:""},r.fields||{});
  const base=labBlank().lab;
  LR.lab=Object.assign(base,r.lab||{});
  LR.lab.v=Object.assign(base.v,(r.lab||{}).v||{});
  LR.lab.fat=Object.assign({on:false,at:1,h:"",i:""},(r.lab||{}).fat||{});
  LR.photos=LR.photos||{}; LR.photoOps=LR.photoOps||{}; LR.serverPhotos=LR.serverPhotos||{};
  lphClearURLs();              /* 换记录 / 同步重读都要清，跟来料 iqcLoad 同理 */
  labPaintAll(); await labRefreshList();
  /* 录入页开着才下照片；记录表点一行只是在挑，切到录入页时 labShow 再补（同来料） */
  if(!$(".lwrap",$("#lab")).hidden) lphHydrate();
}

