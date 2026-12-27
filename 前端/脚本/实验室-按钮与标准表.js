/* ── screen entry / exit ──────────────────────────────────────────── */
/* 本机一批实验室记录都没有：垫一份不入库的空白（见 GHOST）。落哪一屏由调用方定 ——
   实验室的记录表要 labOpenSheet() 读一遍库才画得出来，不是 labShow 一句的事。 */
function labNone(){
  LR=ghost(labBlank());
  labPaintAll();
}
async function enterLab(recordId){
  CURRENT="lab";
  $("#home").hidden=true; $("#mod").hidden=true; $("#iqc").hidden=true;
  $("#oqc").hidden=true; $("#ipqc").hidden=true; $("#cfr1633").hidden=true; $("#lab").hidden=false;
  /* Land on the 记录表 rather than the newest batch's entry grid — same
     reasoning as enterModule()'s frecShow(), see there. Opening a specific
     batch (home screen's 最近的报告) still goes straight to the grid.
     Switched here, before the first await: labOpenSheet() below can only run
     once LR is loaded (it seeds 批号 from it), and leaving the view on "entry"
     until then makes the entry grid paint and visibly flash first. */
  if(recordId) unghost(LR);
  labShow(recordId ? "entry" : "sheet");
  document.title=tr("荣升家居 · 实验室");
  await loadLabStd();
  labBuildGrid();
  try{
    if(recordId){ await labLoad(recordId); }
    else{
      const mine=(await metaAll()).filter(m=>m.type==="lab")
        .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
      if(mine.length) await labLoad(rowNext("lab",mine));
      else labNone();
    }
  }catch(e){ labNone(); }
  if(!recordId || isGhost(LR)) await labOpenSheet();
  paintSync(); scheduleSync(300);
}

/* ── wiring ───────────────────────────────────────────────────────── */
$("#lback").addEventListener("click",()=>{
  if(LAB_VIEW!=="sheet") labOpenSheet();      /* 记录表要重拉数据，不能只切 hidden */
  else location.hash="#/";
});
$("#lsync").addEventListener("click",()=>{ SYNC.err=null; syncNow(); });
$("#lnew").addEventListener("click",async()=>{
  /* 品号**不带过来** —— 一批一个品号，抄上一批的话下拉里已经填着 2570，
     人扫一眼以为选过了就往下做，错的品号会一路带到判定和报告上。留空让它
     显示「— 选品名 —」，逼一次主动选择。

     测试日期一律是今天（labBlank() 给的），不再抄上一批 —— 昨天没做完今天
     接着点「+新批次」，抄过来的话新批次会挂在昨天名下。

     跨天就重来：上一批的测试日期不是今天，说明换天了，批号日期段和流水号都
     用 labBlank() 的默认（昨天 / 01），不带 —— 流水号是某个批号日期段之下的
     序号（批号 = ymd+seq+line），换了天还接着 +1 就串号了。
     同一天之内才带 ymd 和 seq：ymd 可能被人手动改过（海绵前一天裁、第二天测，
     默认是昨天但不总是对），带过去省得每条都改一遍；seq 顺次 +1。
     线别跟日期无关，一直带。 */
  /* 垫底的那份（见 GHOST）不是真的上一批，不从它带批号 */
  const prev = isGhost(LR) ? null : LR;
  const sameDay = !!(prev && prev.fields.testDate === today());
  const keep = prev ? {ymd:prev.lab.ymd, line:prev.lab.line, seq:prev.lab.seq} : null;
  LR=labBlank();
  if(keep){
    LR.lab.line=keep.line;
    if(sameDay){
      LR.lab.ymd=keep.ymd;
      LR.lab.seq=String(Math.min(99,(parseInt(keep.seq,10)||0)+1)).padStart(2,"0");
    }
  }
  labPaintAll(); await dbPut(LR); await labRefreshList();
  labShow("entry");        /* these act on the open batch, so show it */
  toast(tr("新批次已建"));
});
$("#ldel").addEventListener("click",async()=>{
  if(!LR) return;
  if(!(await uiConfirm(tr("确定删除该批记录？此操作不可撤销。"),{ok:tr("删除"),danger:true}))) return;
  await deleteEverywhere(LR);
  const mine=(await metaAll()).filter(m=>m.type==="lab")
    .sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));
  if(mine.length) await labLoad(rowNext("lab",mine));
  else labNone();   /* 删的是最后一批：不再补一批空白 */
  await labRefreshList();
  /* 在哪删就留在哪 —— 原来无条件 labShow("entry")，从记录表点删除会被踢进
     录入页，跟另外四个板块都不一样。
     记录表**不能只重画** —— labRecRecords() 读的是 LAB_SHEET，打开时读一次，
     不重读画出来的还是含被删那条的旧数据。品号下拉一并重建。跟同步后
     （实验室-板块规则 的 redraw）是同一套动作。 */
  if(!$("#lsheetv").hidden) await labSheetLoad();
  else if(isGhost(LR)) await labOpenSheet();   /* 删光了，没有可留的录入页 */
  else labShow("entry");
  toast(tr("已删除"));
});

/* head fields */
$("#lmodel").addEventListener("change",async e=>{
  if(e.target.value==="__free"){
    const v=((await uiPrompt(tr("品名 / 品号（标准表未收录的仅记录、不判定）")))||"").trim();
    LR.lab.model=v;
  }else LR.lab.model=e.target.value;
  labPaintHead(); labPaintGrid(); labSave();
});
$("#lbt-ymd").addEventListener("change",e=>{ LR.lab.ymd=inputToYmd(e.target.value); labSave(); });
[["lbt-seq","seq"],["lbt-line","line"]].forEach(([id,k])=>{
  $("#"+id).addEventListener("change",e=>{ LR.lab[k]=e.target.value.trim(); labSave(); });
});
$("#lbt-date").addEventListener("change",e=>{
  LR.fields.testDate=fromDateInput(e.target.value); labSave(); labRefreshList();
});
$("#lbt-note").addEventListener("input",e=>{ LR.fields.note=e.target.value; labSave(); });

/* measurements — one delegated listener for all 15 cells */
$("#lgrid").addEventListener("input",e=>{
  const t=e.target; if(!t.matches("[data-lv]")) return;
  LR.lab.v[t.dataset.lv][+t.dataset.i]=t.value.trim();
  labPaintGrid(); labSave();
});
/* Enter / ↓ walks down the column, the way a numeric keypad run goes */
$("#lgrid").addEventListener("keydown",e=>{
  const t=e.target; if(!t.matches("[data-lv]")) return;
  if(e.key==="Enter" || e.key==="ArrowDown" || e.key==="ArrowUp"){
    e.preventDefault();
    const cells=[...$("#lgrid").querySelectorAll("[data-lv]")];
    const step=(e.key==="ArrowUp")?-3:3;
    const next=cells[cells.indexOf(t)+step];
    if(next) next.focus();
    return;
  }
  /* Left/Right only jump to the neighbouring 上/中/下 cell once the caret is
     already sitting at that edge of the text — grabbing the arrow key
     unconditionally would break plain cursor movement while fixing a typo in
     the middle of a value. Landing edge mirrors the direction travelled (⇥
     lands at the start, ⇤ at the end) so a run of arrow presses keeps moving
     the same way instead of bouncing. */
  if(e.key!=="ArrowLeft" && e.key!=="ArrowRight") return;
  const atStart=t.selectionStart===0 && t.selectionEnd===0;
  const atEnd=t.selectionStart===t.value.length && t.selectionEnd===t.value.length;
  if((e.key==="ArrowLeft" && !atStart) || (e.key==="ArrowRight" && !atEnd)) return;
  const cells=[...$("#lgrid").querySelectorAll("[data-lv]")];
  const step=(e.key==="ArrowLeft")?-1:1;
  const next=cells[cells.indexOf(t)+step];
  if(!next) return;
  e.preventDefault();
  next.focus();
  const pos=(e.key==="ArrowRight")?0:next.value.length;
  next.setSelectionRange(pos,pos);
});

/* fatigue */
$("#lfat-on").addEventListener("change",e=>{
  LR.lab.fat.on=e.target.checked;
  if(!e.target.checked){ LR.lab.fat.h=""; LR.lab.fat.i=""; }
  labPaintHead(); labPaintVerdict(); labSave();
});
$("#lfat-at").addEventListener("change",e=>{ LR.lab.fat.at=+e.target.value; labSave(); });
$("#lfat-h").addEventListener("input",e=>{ LR.lab.fat.h=e.target.value.trim(); labPaintVerdict(); labSave(); });
$("#lfat-i").addEventListener("input",e=>{ LR.lab.fat.i=e.target.value.trim(); labPaintVerdict(); labSave(); });

/* verdict override */
$("#lvoverride").addEventListener("change",e=>{
  LR.lab.override=e.target.value;
  if(!e.target.value) LR.lab.why="";
  labPaintGrid(); labSave();
});
$("#lwhy").addEventListener("input",e=>{ LR.lab.why=e.target.value; labSave(); });


/* ── 标准表 editor ────────────────────────────────────────────────── */
function labRenderStd(){
  const t=$("#lstdt");
  /* QC / 观察者只看（用户 2026-11-29）：数值画成文字，不出输入框、不出 ✕ 那一列。
     留空的格子照编辑时的占位显示：回弹「—」= 不测；疲劳两项显示默认值、颜色淡一档 = 没单独设 */
  const ro=!isAdmin();
  const cell=(k,v,ph,mode)=> ro
    ? (v==null||v==="" ? '<td class="drv">'+esc(ph||"")+'</td>' : '<td>'+esc(String(v))+'</td>')
    : '<td><input data-s="'+k+'" size="'+(k==="m"?10:4)+'" value="'+(v==null?"":esc(String(v)))+'"'+(mode?' inputmode="decimal"':'')+(ph?' placeholder="'+esc(ph)+'"':'')+'></td>';
  t.innerHTML='<thead><tr><th class="seq">序号</th><th>品号</th><th>密度</th><th>密度范围</th><th>硬度</th><th>硬度范围</th>'+
    '<th>回弹≥</th><th>40%抗压</th><th>抗压范围</th><th>压缩≤</th>'+
    '<th>疲劳厚度减少%</th><th>疲劳抗压硬度减少%</th>'+(ro?'':'<th></th>')+'</tr></thead>'+
    '<tbody>'+LAB_STD.map((s,i)=>{
      const b=labBounds(s.m);
      return '<tr data-i="'+i+'"><td class="seq">'+(i+1)+'</td>'+
        cell("m",s.m,"",false)+
        cell("d",s.d,"",true)+
        '<td class="drv">'+b.den.lo+' ~ '+b.den.hi+'</td>'+
        cell("h",s.h,"",true)+
        '<td class="drv">'+b.hard.lo+' ~ '+b.hard.hi+'</td>'+
        cell("rb",s.rb,"—",true)+
        cell("p",s.p,"",true)+
        '<td class="drv">'+b.ifd.lo+' ~ '+b.ifd.hi+'</td>'+
        cell("cs",s.cs,"",true)+
        /* 留空不是"不测"（这两个不像 rb 那样有品号真的不测的情况），是"没有
           为这个品号单独设，用全局默认"——占位符就是那个默认值，跟输入框里
           真填了同样的数字看起来一样，但语义不同：真填了就算这个品号覆盖过。 */
        cell("fh",s.fh,String(FAT_H_MAX),true)+
        cell("fi",s.fi,String(FAT_IFD_MAX),true)+
        /* 删除用垃圾桶图标（用户 2026-11-29：「后面的X顺便改成垃圾桶图标」），跟问答面板删除同一个 */
        (ro?'':'<td><button type="button" class="plx" data-del="'+i+'" title="'+esc(tr("删除"))+'" aria-label="'+esc(tr("删除"))+'">'+sideSvg("trash")+'</button></td>')+
      '</tr>';
    }).join('')+'</tbody>';
}
$("#lstdbtn").addEventListener("click",labToggle("std",()=>{ labShow("std"); labRenderStd(); }));
/* 「保存」（原来叫「完成」，用户 2026-11-16 改）：存住了才提示「已保存」并回到
   记录表（原来回录入表）。存失败就留在这一屏，saveLabStd 已经 toast 了原因。
   labShow 离开标准表时还会再存一次（兜别的离开路径），多写一次本地库无妨。 */
$("#lstd-close").addEventListener("click",async()=>{
  if(!await saveLabStd()) return;
  labPaintAll();                 /* 录入表的判定按新标准重算，回头切过去不是旧色 */
  toast(tr("已保存"));
  await labOpenSheet();
});
$("#lstd-add").addEventListener("click",()=>{
  LAB_STD.push({m:L3("新品号","Kode baru","New code"),d:25,h:50,rb:40,p:110,cs:7}); LAB_STD_DIRTY=true; labRenderStd();
});
$("#lstdt").addEventListener("input",e=>{
  const inp=e.target; if(!inp.dataset.s) return;
  const i=+inp.closest("tr").dataset.i, k=inp.dataset.s;
  LAB_STD_DIRTY=true;
  LAB_STD[i][k] = (k==="m") ? inp.value.trim()
                : (inp.value.trim()==="" ? null : parseFloat(inp.value));
  /* rb: blank genuinely means "don't test this on this model". fh/fi: blank
     means "use the global default (see fatHMaxOf/fatIfdMaxOf)", which also
     has to stay null rather than get coerced to 0 — a 0% threshold would
     fail every single fatigue reading. Every other field really is a "no
     value entered yet" 0. */
  if(k!=="m" && k!=="rb" && k!=="fh" && k!=="fi" && LAB_STD[i][k]==null) LAB_STD[i][k]=0;
});
$("#lstdt").addEventListener("change",()=>labRenderStd());
$("#lstdt").addEventListener("click",async e=>{
  const b=e.target.closest("[data-del]"); if(!b) return;
  if(!(await uiConfirm(tr("删除品号")+" "+LAB_STD[+b.dataset.del].m+(LATIN?"?":"？"),{ok:tr("删除"),danger:true}))) return;
  LAB_STD.splice(+b.dataset.del,1); LAB_STD_DIRTY=true; labRenderStd();
});

/* ── 导出：当月记录表 CSV（列序照旧 Excel，Excel 可直接打开） ─────── */
function labCSV(recs,month){
  if(!isAdmin()) return "";
  const head1=["序号","品名","批号","测试备注"];
  LAB_ITEMS.forEach(it=>head1.push(it.zh+"执行标准",it.zh+"测试结果"));
  head1.push("40%抗压(kg/314cm2)执行标准","40%抗压(kg/314cm2)测试结果",
             "疲劳厚度减少%","疲劳抗压硬度减少%","判定","改判理由","测试日期");
  const out=[head1];
  let n=0;
  recs.forEach(r=>{
    const b=labBounds(r.lab.model), s=labStdOf(r.lab.model);
    LAB_POS.forEach((pos,i)=>{
      const row=[++n, r.lab.model||"", labBatchNo(r.lab)+pos, r.fields.note||""];
      LAB_ITEMS.forEach(it=>{
        row.push(b&&b[it.k] ? b[it.k].std : "-", r.lab.v[it.k][i]||"");
      });
      const ifdN=lnum(r.lab.v.ifd[i]);
      row.push(s?r2(s.p/9.81):"-", ifdN==null?"":r2(ifdN/9.81));
      const fat=r.lab.fat;
      const onThis = fat.on && fat.at===i;
      const fatIfdPctVal = onThis ? fatIfdPct(fat.i,(r.lab.v.ifd||[])[i]) : null;
      row.push(onThis?(fat.h||""):"", fatIfdPctVal!=null?r2(fatIfdPctVal):"");
      /* 判定 is per sample, matching the record sheet; the re-judge reason is
         written against the batch, so it only goes on its first row */
      row.push(labSampleVerdict(r,i)||"", i===0?(r.lab.why||""):"", r.fields.testDate||"");
      out.push(row);
    });
  });
  const csv=out.map(r=>r.map(c=>{
    const s=String(c==null?"":c);
    return /[",\r\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
  }).join(",")).join("\r\n");
  return "﻿"+csv;          /* BOM so Excel reads it as UTF-8 */
}
/* Exports exactly what the record sheet is showing — the range, the date and the
   模型 filter above the table are the export's options, so there is nothing extra
   to configure and no doubt about what lands in the file. */
$("#lcsv").addEventListener("click",async()=>{
  if(!isAdmin()) return;
  if(!LAB_SHEET) await labSheetLoad();
  const recs=labRecRecords(true);
  if(!recs.length){ toast(tr("当前筛选下没有记录")); return; }
  const sel=$("#lrec-range").selectedOptions[0];
  const tag=($("#lrec-range").value==="day"   ? fromDateInput($("#lrec-date").value).replace(/\//g,"-") :
             $("#lrec-range").value==="month" ? (fromDateInput($("#lrec-date").value)||"").slice(3).replace(/\//g,"-") :
             (sel?sel.textContent:"全部").replace(/[（(].*$/,"").replace(/\s+/g,"").trim())
            +($("#lrec-model").value?"-"+$("#lrec-model").value:"");
  const blob=new Blob([labCSV(recs)],{type:"text/csv;charset=utf-8"});
  const a=el("a"); a.href=URL.createObjectURL(blob);
  a.download="海绵物性测试表-"+tag+".csv";
  document.body.appendChild(a); a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1500);
  toast(recs.length+" "+tr("批")+" · "+recs.length*3+" "+tr("行已导出"));
});

/* ── 视图切换 ──────────────────────────────────────────────────────
   录入 / 记录表 / 看板 / 标准表 are one screen each and mutually exclusive.
   They used to hide only their own panel, so opening 看板 from 标准表 left both
   stacked on the page and the toolbar gave no clue which one you were on.

   labShow/labToggle are function declarations, not const arrows: the button
   wiring for these views is spread through the file and some of it runs above
   this point. A const would sit in the temporal dead zone and the ReferenceError
   would kill the whole script at load. LAB_VIEWS is only read inside a call, so
   const is safe for it. */
const LAB_VIEWS={
  entry:{ node:null,       btn:null },
  sheet:{ node:"#lsheetv", btn:"#lsheetbtn" },
  dash: { node:"#ldash",   btn:"#ldashbtn"  },
  std:  { node:"#lstd",    btn:"#lstdbtn"   }
};
let LAB_VIEW="entry";
function labShow(view){
  /* the standards table edits LAB_STD in place, so leaving it by ANY route —
     the 保存 button, another toolbar button, or clicking 标准表 again — has to
     persist. Hanging the save off the button alone lost edits. */
  if(view==="entry" && isGhost(LR)) return;   /* 还没有可打开的批次（见 GHOST） */
  if(LAB_VIEW==="std" && view!=="std") saveLabStd();
  if(view==="entry"){ rowSeen("lab"); lphHydrate(); }
  LAB_VIEW=view;
  Object.entries(LAB_VIEWS).forEach(([k,v])=>{
    if(v.node) $(v.node).hidden = (k!==view);
    if(v.btn)  $(v.btn).classList.toggle("cur", k===view || (k==="sheet" && view==="entry"));
  });
  $(".lwrap",$("#lab")).hidden = (view!=="entry");
  /* 实验室的"记录表"是 sheet 这一屏（海绵物性测试表），不叫 rec */
  backLevel("#lback", view==="sheet");
  $("#llockbtn").hidden = view!=="entry" || isViewer();
  qActsPlace("#lacts", view==="sheet", view==="entry", "#lnew", "#le-close");
  window.scrollTo(0,0);
}
/* 顶栏标签（2026-11-29）：点了就去那一屏；点当前那格什么都不做（原来是跳回录入页，
   那是没有「切换批次」以外的回录入页入口时的做法） */
function labToggle(view,open){
  return () => { if(LAB_VIEW!==view) open(); };
}

