/* ── 把旧记录表转成批次记录 ────────────────────────────────────────
   Mirrors 参考资料/convert_history.py so a hand-run of the script and this
   button produce the same records (same deterministic ids, so re-importing
   either one updates in place instead of duplicating). */
const XLS_COLS={den:5, hard:7, reb:9, ifd:11, cs:15};   /* E G I K O */
function xlsNum(v){
  if(v==null) return "";
  const s=String(v).trim();
  if(s===""||s==="-"||s==="—") return "";
  const n=parseFloat(s);
  return isFinite(n) ? Math.round(n*10000)/10000 : "";
}
function xlsxToBatches(book){
  const months=Object.keys(book).filter(n=>/^\d{2}月$/.test(n)).sort();
  const batches=new Map(); const stat={rows:0, odd:0, fat:0, months:months.length};
  let noPos=0;
  for(const sheet of months){
    const rows=book[sheet]||[];
    /* data starts at row 5 — rows 1-4 are the two-tier header, and B2/C2 read as
       a perfectly valid 品名/批号 pair if you don't skip them */
    for(let rn=5;rn<rows.length;rn++){
      const row=rows[rn];
      if(!row) continue;
      const model=String(row[2]==null?"":row[2]).trim();
      const raw=String(row[3]==null?"":row[3]).trim();
      if(!model || !raw || ["工序","实验员","实验室"].includes(model)) continue;
      const m=/^(\d{6})(\d{2})?([A-Za-z]\d+)?([上中下])?$/.exec(raw);
      let ymd="",seq="",line="",key,pos;
      if(m){ ymd=m[1]; seq=m[2]||""; line=m[3]||""; pos=m[4]; key=ymd+seq+line; }
      else{
        pos = "上中下".includes(raw.slice(-1)) ? raw.slice(-1) : null;
        key = (pos?raw.slice(0,-1):raw).replace(/-+$/,"");
        stat.odd++;
      }
      if(!pos){ pos=LAB_POS[noPos%3]; noPos++; }
      const id=sheet+"|"+key+"|"+model;
      let b=batches.get(id);
      if(!b){
        const d = ymd ? ymd.slice(4,6)+"/"+ymd.slice(2,4)+"/20"+ymd.slice(0,2)
                      : "01/"+sheet.slice(0,2)+"/2026";
        b={m:model,b:key,ymd,seq,line,d,
           v:{den:["","",""],hard:["","",""],reb:["","",""],ifd:["","",""],cs:["","",""]},
           f:null, xls:["","",""]};
        batches.set(id,b);
      }
      const i=LAB_POS.indexOf(pos);
      for(const k of Object.keys(XLS_COLS)){
        const v=xlsNum(row[XLS_COLS[k]]);
        if(v!=="") b.v[k][i]=v;
      }
      /* 厚度减少(Q) 是百分比；抗压硬度减少(S) 旧表记的是 N（表头写的 % 不对），原样存。
         系统里这一格就是按 N 记的，百分比由 fatIfdPct 按这支样品自己的 40% 抗压算 ——
         这里再换算一次的话等于除了两次，数值偏低（2026-12-23 修；之前导入的 154 批用户定了不改） */
      const fh=xlsNum(row[17]), fi=xlsNum(row[19]);
      if(fh!=="" || fi!==""){ b.f={at:i,h:fh,i:fi}; stat.fat++; }
      const t=String(row[20]==null?"":row[20]).trim();
      if(t==="合格"||t==="不合格") b.xls[i]=t;
      stat.rows++;
    }
  }
  return { recs:[...batches.values()], stat };
}

/* ── 历史记录的 id ─────────────────────────────────────────────────
   Deterministic, so importing the same sheet twice updates in place instead of
   duplicating — and inside [A-Za-z0-9_-], because the worker rejects anything
   else with 400. The first version keyed on "h|日期|批号|品名", which carries
   slashes, pipes and 中文: every row 400'd and, worse, the throw aborted the
   whole push loop, so nothing at all synced. */
const histKey = c => "h|"+(c.d||"")+"|"+(c.b||"")+"|"+(c.m||"");
function hash36(s){
  let a=0x811c9dc5, b=0x9e3779b9;
  for(let i=0;i<s.length;i++){
    const ch=s.charCodeAt(i);
    a=Math.imul(a^ch,16777619)>>>0;
    b=Math.imul(b+ch*(i+1),2246822519)>>>0;
  }
  return a.toString(36)+"-"+b.toString(36);
}
const histId = c => "h"+hash36(histKey(c));

/* One-off repair for anything imported under the old scheme: same record, safe
   id, so sync can finally take it. Rewritten rather than dropped — the readings
   are real data. */
async function migrateLabIds(pre){
  let rows=pre||[]; if(!pre){ try{ rows=await metaAll(); }catch(e){ return 0; } }
  let n=0;
  for(const m of rows){
    if(SAFE_ID.test(m.id) || !/^h\|/.test(m.id)) continue;
    let rec; try{ rec=await dbGet(m.id); }catch(e){ continue; }
    if(!rec) continue;
    rec.id="h"+hash36(m.id);      /* the old id IS histKey(c) */
    rec.syncedAt=0;
    try{ await dbPut(rec); await dbDelete(m.id); n++; }catch(e){ break; }
  }
  return n;
}
/* 这里原来还有 migrateFqcMeta() 和 migrateIqcMeta() 两个一次性回填，
   干的事只有"把记录重新 dbPut 一遍好让 metaOf() 重算索引行"。META_VER
   上线之后 rebuildMeta() 会把所有记录的索引一起重算，这两个已经没有作用，
   删了。**不要再写这种回填** —— 它们各自带着"已经有这个字段就跳过"的自限
   条件，正是 8-13"手机上显示合格、电脑上不合格"那个 bug 没能自愈的原因。
   以后改 metaOf() 里任何推导，把 META_VER 加 1 就够了。

   下面这个不一样，必须留着：podi 是写进**记录**里的（fields.podi），
   不是索引字段，重算索引救不了它。 */
/* 装柜检验：2026-08-12 加了 fields.podi（货物明细里的 PO/DI 去重拼起来）之后，
   柜选择器和记录表第一列都读它，但**在那之前导入的柜没有这个字段**——用户
   当天早些时候导进去的 9 个柜，选择器里只显示柜号、记录表 PO/DI 列全空。
   这里补算一次。跟前面两个回填一样自限（有 podi 的直接跳过）、**不碰
   updatedAt**（podi 是从 goods 推出来的派生值，每台设备都能自己算出来，
   没必要为它推一轮同步）。 */
async function migrateOqcPodi(pre){
  let rows=pre||[]; if(!pre){ try{ rows=await metaAll(); }catch(e){ return 0; } }
  let n=0;
  for(const m of rows){
    if(m.type!=="oqc" || m.podi!==undefined) continue;
    let rec; try{ rec=await dbGet(m.id); }catch(e){ continue; }
    if(!rec) continue;
    oqcNorm(rec);
    rec.fields=rec.fields||{};
    rec.fields.podi=oqcPodi(rec);
    rec.fields.po=rec.fields.podi||"";
    try{ await dbPut(rec); n++; }catch(e){ break; }
  }
  return n;
}

/* 一批的数据内容，比较重导前后有没有变 */
const histSig=r=>{ const l=r.lab||{}, f=l.fat||{}; return JSON.stringify([r.fields.itemNo,r.fields.po,r.fields.testDate,l.model,l.ymd,l.seq,l.line,LAB_ITEMS.map(it=>(l.v||{})[it.k]),f.on?[f.at,f.h,f.i]:0,l.xlsVerdict||null]); };
/* ── 导入历史（旧记录表 .xlsx，或转好的 .json） ───────────────────── */
$("#ld-import").addEventListener("click",()=>$("#histpick").click());
$("#histpick").addEventListener("change",async e=>{
  const file=e.target.files&&e.target.files[0]; e.target.value="";
  if(!file) return;
  let recs=null, note="";
  if(/\.xlsx$/i.test(file.name)){
    toast(tr("正在读取表格…"));
    try{
      const {recs:r,stat}=xlsxToBatches(await readXlsx(await file.arrayBuffer()));
      recs=r;
      note=L3("来自 "+stat.months+" 个月工作表，共 "+stat.rows+" 行"+(stat.odd?"（其中 "+stat.odd+" 行批号不规则，按所在月份归档）":""),
              "Dari "+stat.months+" sheet bulanan, "+stat.rows+" baris"+(stat.odd?" ("+stat.odd+" baris dengan no. batch tidak beraturan, diarsipkan menurut bulan sheet)":""),
              "From "+stat.months+" monthly sheets, "+stat.rows+" rows"+(stat.odd?" ("+stat.odd+" rows with irregular batch no., filed under their sheet's month)":""));
    }catch(err){ toast(LANG==="zh" ? tr("无法读取表格：")+(err&&err.message||err) : tr("无法读取文件：不是有效的 xlsx 或 JSON")); return; }
  }else{
    try{
      const data=JSON.parse(await file.text());
      recs=data&&Array.isArray(data.recs)?data.recs:null;
      /* v1 的 JSON 里抗压减少已经换算成了百分比，不能当 N 导入（见 xlsxToBatches） */
      if(recs && !(data.v>=2) && recs.some(c=>c&&c.f&&c.f.i!=="" && c.f.i!=null)){ toast(tr("该 JSON 文件为旧格式，请改为导入 Excel 记录表"), 7000); return; }
    }catch(err){ toast(tr("无法读取文件：不是有效的 xlsx 或 JSON")); return; }
  }
  if(!recs||!recs.length){ toast(tr("文件里没有可导入的记录")); return; }
  if(!await uiConfirm(tr("导入")+" "+recs.length+" "+tr("批历史记录？")+"\n"+(note?note+"\n":"")+"\n"+
              "· "+tr("已存在的相同批号将被覆盖，重复导入不会产生副本")+"\n"+
              "· "+tr("导入后将上传，并在所有设备上生效")+"\n"+
              "· "+tr("原表判定仅作对照保存，判定结果按当前标准表重新计算"), {ok:tr("导入")})) return;
  toast(tr("导入中…"));
  await liveNeed(["lab"]);      /* 哪些批次已经导过，以服务器为准 */
  let n=0;
  for(const c of recs){
    /* 已经导过的（更正后重导）：在原来那条上换数据，照片、备注、改判、锁定留着；改动时间用现在，
       别的设备才会来取（原来一律用测试日期，新旧两次时间一样，别的设备一直是旧数，2026-12-29） */
    const id=histId(c), t=parseDMY(c.d);
    await saveFlush(id);
    const old=await dbGet(id).catch(()=>null), was=old && histSig(old);
    const rec=old || labBlank();
    if(old){ rec.lab=Object.assign(labBlank().lab, old.lab); rec.lab.v={}; rec.lab.fat={on:false,at:1,h:"",i:""}; }
    else{ rec.id=id; rec.updatedAt=(t?t.getTime():Date.now())+(n%1000); rec.syncedAt=0; }
    rec.fields=Object.assign({note:""}, rec.fields, { itemNo:c.m||"", po:c.b||"", testDate:c.d||"" });
    rec.lab.model=c.m||""; rec.lab.ymd=c.ymd||""; rec.lab.seq=c.seq||""; rec.lab.line=c.line||"";
    LAB_ITEMS.forEach(it=>{
      rec.lab.v[it.k]=(c.v&&c.v[it.k]?c.v[it.k]:["","",""]).map(x=>x===""||x==null?"":String(x));
    });
    if(c.f) rec.lab.fat={on:true,at:c.f.at|0,h:c.f.h===""?"":String(c.f.h),i:c.f.i===""?"":String(c.f.i)};
    rec.lab.xlsVerdict=c.xls||null;    /* what the spreadsheet said — reference only */
    if(old){
      if(histSig(rec)===was){ n++; continue; }      /* 一样的不重写、不重传 */
      if(rec.locked && !isAdmin()) continue;
      rec.updatedAt=recStamp(rec);
    }
    try{ await dbPut(rec); n++; }catch(err){ break; }
  }
  if(LR && !isGhost(LR)) await recReopen(LR.id);
  LAB_CACHE=null; LAB_SHEET=null;
  toast(n+" "+tr("批已导入"));
  await labRefreshList();
  scheduleSync(500);
  if(!$("#lsheetv").hidden) await labOpenSheet();
  else if(!$("#ldash").hidden) await labOpenDash();
});

