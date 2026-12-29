/* ── 记录表：逐支看，一批三行 ──────────────────────────────────────
   Same reading order as the paper sheet: 执行标准 next to 测试结果, one row per
   sample. The action cell spans the batch's three rows, because a report is
   issued per batch, not per sample. */
async function labOpenSheet(){
  labShow("sheet");
  /* 锚点跟着**今天**，不是跟着"当前打开的那批"——先看一份七月的旧批次再开
     记录表，原来会把窗口锚在七月，看起来像"这个月一条都没有"。
     用户自己在框里改过日期就不再覆盖。 */
  rangeToday("#lrec-date"); liveOpen("#lsheetv");
  await labSheetLoad();
  labRecScrollToCur();
}
/* 回到记录表时把"当前这批"重新滚回视野。
   另外四张记录表是从内存索引**一次性** innerHTML，浏览器把滚动偏移留住了。
   这一屏要先 await 读一次库再重画（labSheetLoad），中间可能刚同步进来几条，
   行数变了偏移就不准 —— 所以还是认当前这批滚回去。

   锚点用 .cur（= 当前载入的那批）而不是记 scrollTop：这中间可能刚同步进来几条
   记录，行数一变像素偏移就对不上，而"我刚看的那批"永远是对的。

   自己算 scrollTop，不用 cur.scrollIntoView()：后者会把所有可滚动祖先一起滚，
   连带把整个页面也拽一下（labShow 刚 scrollTo(0,0) 过，看着像弹了一下）。
   居中放，是为了别让它落在两行 sticky 表头底下。
   列表空、或者当前这批被日期窗口筛掉了（开记录表时锚点跟着今天走），
   都没有 .cur，这里就什么也不做，保持在顶部。 */
function labRecScrollToCur(){
  const wrap=$("#lrec-wrap"), cur=$("tbody tr.cur",$("#lrec-table"));
  if(!wrap || !cur) return;
  const off=cur.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
  wrap.scrollTop += off - Math.max(0,(wrap.clientHeight - cur.offsetHeight)/2);
}
/* 品号下拉：打开记录表时建一次，同步拉到新数据后再建一次（新品号要选得到）。
   保留当前选中项，重建不会把筛选条件冲掉。 */
function labFillRecModels(metas){
  /* 列的是**全部**批次出现过的品号，不只日期范围里的 —— 跟原来一样，换个月不用重选 */
  const models=[...new Set((metas||[]).map(m=>m.model).concat((LAB_SHEET||[]).map(r=>(r.lab||{}).model))
    .filter(Boolean))].sort();
  const cur=$("#lrec-model").value;
  $("#lrec-model").innerHTML='<option value="">全部品号</option>'+
    models.map(m=>'<option value="'+esc(m)+'">'+esc(m)+'</option>').join("");
  $("#lrec-model").value=models.includes(cur)?cur:"";
}
/* The sheet is filed by the date in the 批号 — the day the samples were cut —
   not by 测试日期, which can be days later (压缩永久变形 needs 22h under load).
   Falls back to 测试日期 for the odd supplier lot numbers that carry no date. */
function labBatchDate(r){
  const m=/^(\d{2})(\d{2})(\d{2})$/.exec(String((r.lab||{}).ymd||""));
  return m ? new Date(2000+ +m[1], +m[2]-1, +m[3]) : parseDMY((r.fields||{}).testDate);
}
/* 记录表上方「范围 + 日期」选中的那一段里有没有这一天。t 为空（批号和测试日期
   都认不出日期）的批在任何范围里都留下 —— 跟另外五张表一样，见 rangeFilter 上面那段 */
function labInWindow(t){
  const range=$("#lrec-range").value;
  const d=parseDMY(fromDateInput($("#lrec-date").value)) || parseDMY(today());      /* 清空了按今天算，见 rangeFilter */
  if(range==="all") return true;
  if(!t) return true;
  if(range==="day"&&d) return t.getTime()===d.getTime();
  /* 当天 / 当月 跟着上面选的那个日期走，可以翻回任意一个月 */
  if(range==="month"&&d) return t.getMonth()===d.getMonth()&&t.getFullYear()===d.getFullYear();
  /* 近 N 个月：和数据分析同一套完整自然月窗口，从日期框那天往回算 */
  const w=labRangeOf(range, d);
  const from=w.from?w.from.getTime():0, to=w.to?w.to.getTime():Infinity;
  return t.getTime()>=from&&t.getTime()<to;
}
/* 记录表画的那几批完整记录（只含日期范围里的）。看板读自己那一段，在 LAB_CACHE */
let LAB_SHEET=null, LAB_SHEET_SEQ=0;
/* 按索引挑出日期范围里的批，只读这些（一个事务读完），再画。范围 / 日期一变就
   重来一次 —— 当月一百多批，几十毫秒。
   不先把表清成「读取中…」：上一次画的留着直到新的画好，退回记录表不会闪、
   位置也不会被夹回顶上。只有表还是空的（第一次打开）才写一句。
   连着改两次范围时，先发的那次后回来不能盖掉后发的 —— 用序号认最后一次。 */
async function labSheetLoad(){
  const seq=++LAB_SHEET_SEQ;
  if(document.activeElement!==$("#lrec-date")) rangeToday("#lrec-date");      /* 跟着今天，见 rangeFilter */
  if(!LAB_SHEET) $("#lrec-table").innerHTML='<tbody class="ld"><tr><td>读取中…</td></tr></tbody>';
  let metas=[]; try{ metas=(await metaAll()).filter(m=>m.type==="lab"); }catch(e){}
  /* 老索引（META_VER 7 之前建的）没有 ymd，一律读进来，交给 labRecRecords 按完整记录筛 */
  const want=metas.filter(m=>m.ymd===undefined ||
    labInWindow(labBatchDate({lab:{ymd:m.ymd}, fields:{testDate:m.testDate}})));
  let recs=[]; try{ recs=(await dbGetMany(want.map(m=>m.id))).filter(Boolean); }catch(e){}
  if(seq!==LAB_SHEET_SEQ) return false;
  LAB_SHEET=recs;
  labFillRecModels(metas);
  labRenderRec();
  liveSee("#lsheetv");
  return true;
}
/* `full` skips the 200-batch cap: that cap exists so the table stays quick to
   draw, but an export asked for 全部 should hand over 全部. */
function labRecRecords(full){
  const model=$("#lrec-model").value;
  const verdict=$("#lrec-verdict").value;
  let recs=(LAB_SHEET||[]).filter(r=>r.type==="lab"&&r.lab);
  if(model) recs=recs.filter(r=>r.lab.model===model);
  /* **按批筛，不是按支。** 一批三支，判定可以不一样，而这张表的行是支、单元格
     带着 rowspan=3 —— 抽掉其中一行会把 rowspan 撕开。用的是已有的 labVerdict()，
     报告上的「综合判定」用的就是它，这里没有另立规则。
     还没有结论的批（品号没标准、或者什么都没记）两个选项都不命中，留在「全部」里。 */
  if(verdict) recs=recs.filter(r=>labVerdict(r)===verdict);
  /* Filed by the 批号 date only. A second date filter for 测试日期 was tried and
     removed: two date pickers side by side read as alternatives but AND together,
     so a batch cut on the 30th and tested on the 1st vanishes from both. The
     测试日期 column carries the information without the trap. */
  recs=recs.filter(r=>labInWindow(labBatchDate(r)));
  /* newest day on top, matching fqc's record table — was oldest-first (and the
     "all" cap below took the tail end to stay on the newest 200) until a user
     pointed out fqc already reads newest-first and lab didn't match */
  recs.sort((a,b)=>{
    const ta=labBatchDate(a), tb=labBatchDate(b);
    if(!ta!==!tb) return ta?1:-1;          /* 没日期的批排最前 */
    if(ta&&tb&&ta-tb) return tb-ta;
    /* 同一天里没提交的排前面，再按最后修改倒序 —— 跟另外五张表的 recSort
       同一套。原来末级是批号倒序，同一天里刚改过的那批不在最上面（用户
       2026-10-03 报的），跟别的板块对不上。批号留作最末一级，只管 updatedAt
       正好相同（批量导入同一毫秒写入）时的顺序。 */
    if((a.locked?1:0)!==(b.locked?1:0)) return (a.locked?1:0)-(b.locked?1:0);
    return ((b.updatedAt||0)-(a.updatedAt||0)) ||
           labBatchNo(b.lab).localeCompare(labBatchNo(a.lab));
  });
  /* 实验室原来就只截「全部」，那是对的 —— 现在共用的 rangeCap 也这么做了，
     顺手接回去，别再手写一个 200（RANGE_CAP 改了这里会漏）。full 是导出用的，不截。 */
  return full ? recs : rangeCap(recs,"#lrec-range");
}
function labRenderRec(){
  const recs=labRecRecords();
  const range=$("#lrec-range").value;
  const sel=$("#lrec-range").selectedOptions[0];
  $("#lrec-scope").textContent =
    (range==="day"   ? fromDateInput($("#lrec-date").value) :
     range==="month" ? (fromDateInput($("#lrec-date").value)||"").slice(3)+" "+tr("全月") :
     sel ? sel.textContent : "全部")
    + "　" + recs.length + " " + tr("批") + " / " + recs.length*3 + " " + tr("支");
  if(!recs.length){
    $("#lrec-table").innerHTML='<tbody><tr><td style="border:0;padding:14px" class="nm">'+
      '该范围没有记录。</td></tr></tbody>';
    return;
  }
  /* 疲劳只在少数批上做，整屏都没有就不占那两列 */
  const anyFat=recs.some(r=>{ const f=r.lab.fat||{};
    return f.on && (lnum(f.h)!=null || lnum(f.i)!=null); });
  const head='<thead><tr>'+
    '<th rowspan="2">'+esc(tr("序号"))+'</th><th rowspan="2">'+esc(tr("品名"))+'</th><th rowspan="2">'+esc(tr("批号"))+'</th>'+
    '<th rowspan="2">'+esc(tr("测试日期"))+'</th><th rowspan="2">'+esc(tr("测试备注"))+'</th>'+
    LAB_ITEMS.map(it=>'<th colspan="2">'+esc(tr(it.zh))+'<br>'+esc(it.un)+'</th>').join('')+
    (anyFat?'<th colspan="2">'+esc(tr("8 万次疲劳"))+'</th>':'')+
    '<th rowspan="2">'+esc(tr("判定"))+'</th><th rowspan="2">'+esc(tr("状态"))+'</th>'+recHdTh(' rowspan="2"')+'</tr><tr>'+
    LAB_ITEMS.map(()=>'<th>'+esc(tr("执行标准"))+'</th><th>'+esc(tr("测试结果"))+'</th>').join('')+
    (anyFat?'<th>'+esc(tr("厚度减少%"))+'</th><th>'+esc(tr("抗压减少%"))+'</th>':'')+'</tr></thead>';

  let n=0; const body=[];
  recs.forEach(r=>{
    const b=labBounds(r.lab.model), f=r.lab.fat||{};
    LAB_POS.forEach((pos,i)=>{
      n++;
      const c=['<td>'+n+'</td>'];
      if(i===0) c.push('<td class="nm" rowspan="3">'+esc(r.lab.model||"—")+'</td>');
      c.push('<td class="nm">'+esc(labBatchNo(r.lab)+(LANG==="en" && pos ? "-"+({"上":"T","中":"M","下":"B"})[pos] : pos))+'</td>');
      if(i===0){
        c.push('<td rowspan="3">'+esc(recDateTxt(r.fields.testDate))+'</td>');
        c.push('<td class="note" rowspan="3">'+esc(r.fields.note||"")+'</td>');
      }
      LAB_ITEMS.forEach(it=>{
        const bd=b?b[it.k]:null, v=(r.lab.v[it.k]||[])[i];
        c.push('<td class="std">'+(bd?bd.std:"-")+'</td>');
        c.push('<td'+(judgeVal(bd,v)==="no"?' class="over"':'')+'>'+
               (v===""||v==null?"":esc(String(v)))+'</td>');
      });
      const on=f.on&&f.at===i;
      if(anyFat){
        const ifdPct=on?fatIfdPct(f.i,(r.lab.v.ifd||[])[i]):null;
        c.push('<td'+(on&&lnum(f.h)>fatHMaxOf(r.lab.model)?' class="over"':'')+'>'+(on?esc(f.h||""):"")+'</td>');
        /* no trailing % here — the column header "抗压减少%" already says the
           unit, same as 厚度减少% right next to it never puts % on the number */
        c.push('<td'+(ifdPct!=null&&ifdPct>fatIfdMaxOf(r.lab.model)?' class="over"':'')+'>'+
          (ifdPct!=null?r2(ifdPct):"")+'</td>');
      }
      const sv=labSampleVerdict(r,i);
      c.push('<td class="'+(sv==="合格"?"vok":sv==="不合格"?"vno":"")+'">'+esc(sv||"")+'</td>');
      if(i===0) c.push('<td class="act" rowspan="3">'+
        recStCell(r.id,r.locked,"data-rpt")+(r.lab.override?'<span class="lrecmark">人工改判</span>':'')+'</td>'+
        '<td class="act" rowspan="3">'+recHdCell(r.id,LAB_POS.some((p,j)=>labSampleVerdict(r,j)==="不合格"))+'</td>');
      /* 一批三行，当前打开的那批三行都要标 —— 只标第一行的话，
         视线落在中/下两行时又找不着了。 */
      const cls=(i===0?"top ":"")+(rowCur("lab",r.id,LR)?"cur ":"")+(r.locked?"":"draft");
      /* 三行都带上 id，点这一批的任意一行都进得去（rowspan 的单元格归属第一行，
         closest 会解析到它自己那个 <tr>，id 一样） */
      body.push('<tr data-row="'+esc(r.id)+'"'+(cls.trim()?' class="'+cls.trim()+'"':'')+'>'+c.join('')+'</tr>');
    });
  });
  $("#lrec-table").innerHTML=head+'<tbody>'+body.join('')+'</tbody>';
  labStickyHead();
}
/* 2026-08-04: dropped the phantom top scrollbar (and the rAF-throttled
   scrollLeft sync that went with it, added earlier the same day to stop it
   feeling sticky on a phone) — the record screen's own wrap widened enough
   (see #lsheetv .lwrap below) that horizontal scrolling is now the exception
   rather than the everyday case, so the dedicated "reach it without scrolling
   to the bottom of a long table" affordance stopped earning its keep. Plain
   overflow-x:auto on .lrecwrap still handles the rare overflow (narrow
   window, a long 测试备注, fatigue columns present) exactly like 标准表
   already does, with no JS and nothing to feel janky. */
$("#lsheetbtn").addEventListener("click",labToggle("sheet",labOpenSheet));
$("#le-close").addEventListener("click",()=>labOpenSheet());
["lrec-model","lrec-verdict"].forEach(id=>$("#"+id).addEventListener("change",labRenderRec));
$("#lrec-range").addEventListener("change",labSheetLoad);
$("#lrec-date").addEventListener("change",()=>{ const v=$("#lrec-date").value; RANGE_TOUCHED["#lrec-date"]= !!v && v!==toDateInput(today()); labSheetLoad(); });
/* 清除筛选：回到打开记录表时的默认窗口（当月 + 今天 + 全部品号），不是清空 ——
   跟另外四张记录表一个口径。rangeToday 的第二个参数是 force：用户手改过日期
   之后 RANGE_TOUCHED 会一直挡着自动回今天，点了这个按钮就该连那个也一起复位。 */
$("#lrec-clear").addEventListener("click",()=>{
  $("#lrec-model").value="";
  $("#lrec-verdict").value="";
  $("#lrec-range").value="month";
  rangeToday("#lrec-date", true);
  labSheetLoad();
});
/* 查看：载入这一批 → 回录入页。跟成品检验/来料检验记录表的「查看」保持一致，
   点进去看到的是这一批的录入内容，不再直接跳到打印报告表单——要出报告在录入页
   底下还有「出检验报告」按钮，那才是出报告的入口。 */
$("#lrec-table").addEventListener("click",async e=>{
  const b=e.target.closest("[data-rpt]"); if(!b) return;
  if(!(await recHere(b.dataset.rpt, labSheetLoad))) return;
  await labLoad(b.dataset.rpt);
  labShow("entry");
});

/* 表头是两行（一部分单元格 rowspan=2）。第二行要粘在第一行下面，而第一行
   多高取决于表头文字会不会折行（列数随"有没有疲劳测试"变），写死不靠谱 ——
   渲染完量一次，写进 CSS 变量给 :nth-child(2) 用。 */
/* 量的是**两行的实际间距**（第二行顶 − 第一行顶，带小数），不是第一行的高度取整：
   border-collapse 下行高和行间距差半根边框，再一取整，两行之间就可能差出一两个像素
   的缝。tr 本身不是 sticky，它的位置就是排版位置，表滚到哪都量得准。
   第一行一变高矮就重量（ResizeObserver）：字体晚到、侧边栏收展、浏览器缩放都会让
   表头折行情况变，只靠窗口 resize 兜不住。每次重画表都是新的 tr，所以换一个观察对象。 */
let LAB_HEAD_RO=null;
function labStickyHead(){
  const t=$("#lrec-table"), rows=t ? t.querySelectorAll("thead tr") : [];
  if(rows.length<2) return;
  const set=()=>{
    const h=rows[1].getBoundingClientRect().top-rows[0].getBoundingClientRect().top;
    if(h>0) t.style.setProperty("--lrec-h1", h+"px");   /* 藏着的时候量出 0，不写 */
  };
  set();
  if(window.ResizeObserver){
    if(LAB_HEAD_RO) LAB_HEAD_RO.disconnect();
    LAB_HEAD_RO=new ResizeObserver(set); LAB_HEAD_RO.observe(rows[0]);
  }
}
/* 列宽会随窗口变，折行与否跟着变，所以窗口一改也要重量。
   这里原来写的是 $("#lrec") —— **没有这个 id**（记录屏的容器叫 #lsheetv，
   #lrec-* 是它里面那几个控件）。$() 返回 null，读 .hidden 直接 TypeError，
   于是每次 resize 这个 handler 都抛异常，重量表头从来没执行过：手机转屏、
   软键盘弹出之后，第二行表头就贴错位置。2026-08-28 由构建新加的
   「加载期 id 存在性检查」扫出来。 */
window.addEventListener("resize",()=>{ if(!$("#lsheetv").hidden) labStickyHead(); });

