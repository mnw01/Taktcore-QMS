/* ── 不合格处理：数据与界面（2026-12-21）──────────────────────────────────
   用户 2026-12-21：「做个不合格品跟踪处理」→ 看过整页样图（含 v2：负责人配置、改派、超时升级、来料的
   供应商 8D 和退货扣款两条线）→「先开PR做，每一步要能加照片和附件」。

   一张处理单 = reports 表里一条 type "ncr" 的记录，跟检验记录同一套离线 + 同步（PAYLOAD_KEYS 里的 ncr）。
   流程设置是配置记录 __ncrcfg（type ncrcfg）：只有管理员能写（服务端 ADMIN_TYPES），所有人都同步下来。

   五步：1 登记 → 2 隔离标识 → 3 评审处置 → 4 原因与纠正 → 5 验证关闭。
     · 1、2、5 是检验员的事（发现人；任何 QC 都能做）；3 归「评审负责人」，4 归「原因纠正负责人」，
       按「流程设置」里「来源 + 车间 / 供应商」那张表带人，每一格一个负责人一个代理人。
     · 来料（iqc）第 3 步判完以后开出两条并行的线：供应商 8D（a1 发通知 → a2 供应商回 8D → a3 品质审 →
       a4 效果验证：同一供应商同一物料接下来连续 3 批 IQC 合格）；判了退货、报废或扣款再开出库 / 扣款那条线
       （b1 退货 / 报废出库 → b2 确认数量金额 → b3 开扣款单 → b4 付款时扣除；返工 / 让步接收扣款没有货要出，从 b2 开始；
       来料退货一律扣款，报废没勾扣款的只有 b1）。别的来源是工厂内部的，不涉及扣款，判了报废只开 b1，出库前不结案。来料单的第 4 / 5 步跟着 8D 那条线走。
       品质这边（第 5 步）完成、扣款还没完 = 「品质已关单」（qclosed）；两条线都完 = 全部结案。
     · 每一步、每条线的每一格都能加照片和附件（图片压到 1400px，8MB；附件 PDF / Excel / Word 等，30MB，
       槽位 nf 开头，见 worker.js bigSlot）。照片 / 附件走记录原有的照片通道（R2，/api/photo/:id/:slot）。
     · 全部结案、作废 → 锁定（payload.locked），之后只有管理员能改，跟检验记录「提交并锁定」同一道闸。
   超时：每一步开始时把那时的时限记进这一步（lim，小时），以后改设置不影响已经在走的。超过时限
   「待我处理」里代理人也看得到、标红；超过 N 倍（流程设置，默认 2）算已升级，品质负责人的「待我处理」
   里也会出现。**不发推送 / 消息** —— 系统里没有给人发消息的通道，只在页面上提醒。

   保存（2026-12-22）：不推整张单，推「操作」—— 见 ncAct 和 worker.js apiPutNcr。几个人同时处理同一张互不覆盖，
   服务端按操作逐条核权限。

   谁能写：QC / 管理员都能开单、改；SQE / 采购 / 仓库 / 财务通常是观察者账号 —— 服务端给**个人**观察者账号开了
   一个口子，只能改已有、没锁的处理单和它的照片附件（worker.js viewerNcrWrite），页面再按负责人管按钮。

   自动开单（NG 记录 → 处理单）：默认关闭、来源一个都不勾，管理员在流程设置里勾选并保存那一刻开始算（用户 2026-12-22：先上线，要用的时候再开），之前的历史 NG 不补开。
   关掉后重新勾选的，从重新勾选那一刻算，关闭期间的不补开（cfg.auto.from，见 ncAutoFrom）。
   「上线」按每台设备第一次打开带这个板块的版本算（NC_SINCE，存本机），不用谁去填日期。每台 QC / 管理员设备同步完一轮都对一遍（ncReconcile）。记录 id 由来源
   记录 id 推出来（nc_<来源id>），内容和时间戳也全部由来源记录推出 —— 几台设备同时开同一张，写进服务器的
   是同一份东西，不会互相盖掉进度。 */
const NC_CFG_ID="__ncrcfg";
const NC_FILE_MAX=30*1024*1024;      /* 跟 worker.js MAX_SRC_BYTES（bigSlot：nf 开头的槽位）同一个数 */
const NC_IMG_MAX=8*1024*1024;        /* 照片：跟 MAX_UPLOAD / worker.js MAX_PHOTO_BYTES 同一个数 */
const NC_H=3600e3;
const NC_LANE_A=["a1","a2","a3","a4"], NC_LANE_B=["b1","b2","b3","b4"];
const NC_LANE_JOB={a1:"sqe",a2:"sqe",a3:"sup",a4:"",b1:"wh",b2:"pur",b3:"fin",b4:"fin",e1:"eng"};
const NC_SRC_TYPES=["iqc","ipqc","fqc","lab","oqc","cfr1633"];   /* 自动开单认的来源 */
const NC_LOT={"抽检":"lot_s","全检":"lot_f"};      /* 手动开单选的检验方式，存在 lot 里；自动开的单 lot 是批量 / 抽检数 */
const NC_SRC_ALL=NC_SRC_TYPES.concat("other");   /* 全部来源：其他只能手动开单 */
const NC_CAUSES=["man","mac","mat","met","env","mea"];
let NCCFG=null;          /* 流程设置（ncCfgNorm 过的） */
let NC=null;             /* 正开着的那张处理单（整条记录） */
let NC_VIEW="list";      /* list | det | dash | set */
let NC_SEL=null;         /* 详情页选中的步骤（1~5） */
/* 记录表的筛选。范围默认「全部」：别的板块默认当月，这里要是也默认当月，上个月开的、还没处理完的单就看不见了 */
const NC_F0={src:"",range:"all",date:"",st:"open",step:"",q:"",mine:false};
let NC_F=Object.assign({},NC_F0);
/* 数据分析的筛选：区间 + 基准日期，跟成品 / 实验室 / 阻燃的数据分析一样（用户 2026-12-22：「就用当月、近一个月、近三个月这种」） */
const NC_D0={range:"cur",date:"",src:"",where:""};
let NC_D=Object.assign({},NC_D0);
const NC_RANGES=[["day","当天"],["month","当月"],["1","上个月"],["3","近 3 个月"],["6","近 6 个月"],["12","近 12 个月"],["all","全部"]];
const NC_DRANGES=[["cur","当月"]].concat(NC_RANGES.slice(2));
const ncDay=v=>{ const d=v?parseDMY(fromDateInput(v)):null; return d?+d:0; };
/* 按开单日期；窗口跟其他板块的「范围」是同一个函数（labRangeOf），从日期框选的那天往回算 */
function ncRangeWin(range,date){
  if(range==="all") return [0,Infinity];
  const w=labRangeOf(range==="month"?"cur":range, date?new Date(ncDay(date)):null);
  return [+w.from,+w.to];
}
let NC_ALL=[];           /* 处理单全量（列表、数据分析用；ncLoadAll） */
let NC_DRAFT={};         /* 本步还没提交的填写：id|步骤 → {…} */
let NC_URLS={};          /* 槽位 → blob URL */
let NC_DIR=null;         /* 账号名单 [{u,n}]（/api/people，用户管理里没停用的账号；本机存一份，离线也能显示名字） */
let NC_DIR_AT=0;
let NC_SIDE_SHOWN=0;     /* 侧边栏上现在画着的那个数 */
let NC_SRC_CHG=new Map();      /* 自动开的单，来源记录后来改过内容 / 删掉了：来源记录 id -> "chg" / "gone"，见 ncLoadAll */
let NC_SRC_OK=new Set(); /* 来源检验记录现已判为合格的（来源记录 id），见 ncLoadAll */
let NC_SIDE_LATE=0;      /* 侧边栏角标：超时的处理单数 */
let NC_BY_SRC=new Map(); /* 来源记录 id → 处理单摘要（检验记录表「处理」列，见 recHdCell） */
let NC_FILE_KEY=null;    /* 正在选文件的是哪一步（s1~s5 / a1~b4） */
let NC_RECON=false;
/* 自动开单的起点：这台设备第一次跑到带这个板块的版本的时间 */
const NC_SINCE_KEY="qc-nc-since";
/* 不管设备的钟怎么样，这天以前提交的都不自动开单（开钟慢的设备离线打开新版、联网前又把钟调准了，校准不出来） */
const NC_FLOOR=+new Date("2026-12-20T00:00:00+07:00");
let NC_SINCE=(()=>{
  let v=0;
  try{ v=+localStorage.getItem(NC_SINCE_KEY)||0; if(!v){ v=Date.now(); localStorage.setItem(NC_SINCE_KEY,String(v)); } }catch(e){}
  return v||Date.now();
})();
/* 这台设备的钟要是慢了几天，起点会落在上线之前、把历史记录也开出单来：第一次同步拿到服务器时间后校准一次。
   没校准过不自动开单（fetchIndex 每轮都给服务器时间，联网同步一次就有） */
let NC_SINCE_OK=(()=>{ try{ return !!localStorage.getItem(NC_SINCE_KEY+"-ok"); }catch(e){ return false; } })();
let NC_SRV_OFF=0;      /* 服务器的钟比这台设备快多少；差 5 分钟以内当作没差 */
function ncSinceFix(srvNow){
  if(!srvNow) return;
  const off=srvNow-Date.now();
  NC_SRV_OFF=Math.abs(off)>300e3 ? off : 0;
  if(NC_SINCE_OK) return;
  if(Math.abs(off)>300e3) NC_SINCE+=off;
  NC_SINCE_OK=true;
  try{ localStorage.setItem(NC_SINCE_KEY,String(NC_SINCE)); localStorage.setItem(NC_SINCE_KEY+"-ok","1"); }catch(e){}
}
/* 分支的版本预览地址连的可能是正式库：在那里看效果不能往正式数据里开单 */
const NC_IS_PREVIEW=/-qc\.prestova\.workers\.dev$/.test(location.hostname);

/* ── 文字（中 / 印尼 / 英）────────────────────────────────────────────
   这个板块的文字全在这张表里，由 JS 按当前语言直接写出来，不走 I18N_ID / I18N_EN 那张 DOM 词典：
   一个词条三种语言写在一行，改的时候不会漏一种。 */
const NCT={
  ncr:["不合格处理","Penanganan NG","Nonconformance"],
  thHandle:["处理","Penanganan","Handling"],
  list:["记录表","Catatan","Records"], dash:["数据分析","Analisis","Analysis"], set:["流程设置","Pengaturan alur","Workflow setup"],
  kLate:["超时","Lewat batas","Overdue"], kMine:["待我处理","Menunggu saya","Waiting on me"],
  zhang:["单","tiket","tickets"], all:["全部","Semua","All"],
  src_iqc:["来料","Material masuk","Incoming"], src_ipqc:["制程","Proses","In-process"], src_fqc:["成品","Produk jadi","Finished"], src_lab:["实验室","Lab","Lab"], src_oqc:["装柜","Muat kontainer","Loading"], src_cfr1633:["阻燃","Uji api","Flammability"], src_other:["其他","Lainnya","Other"],
  status:["状态","Status","Status"], st_open:["未关闭","Belum ditutup","Open"], st_qclosed:["出库 / 扣款跟踪中","Pengeluaran / potongan berjalan","Shipping / debit in progress"],
  st_closed:["全部结案","Selesai","Fully closed"], st_void:["已作废","Dibatalkan","Voided"], st_all:["全部","Semua","All"],
  curStep:["当前步骤","Langkah saat ini","Current step"], search:["搜索","Cari","Search"], searchPh:["单号、型号、问题","No., model, masalah","No., model, issue"],
  onlyMine:["只看待我处理","Hanya untuk saya","Only mine"], exportCsv:["导出明细","Ekspor","Export"], newNcr:["+ 手动开单","+ Tiket manual","+ New ticket"],
  f_open:["开单日期","Tanggal tiket","Opened on"], th_seq:["序号","No.","No."], th_id:["单号","No. tiket","Ticket No."], th_where:["车间 / 供应商","Area / Pemasok","Area / Supplier"], th_model:["型号 / 物料","Model / Material","Model / Material"],
  th_def:["不合格内容","Masalah","Issue"], th_qty:["数量","Jml","Qty"], th_prog:["进度","Progres","Progress"], th_el:["本步用时","Waktu langkah","Step time"], th_who:["当前负责","PIC","Owner"],
  done5:["全部结案","Selesai","Closed"], qdone:["品质已关单","QC ditutup","QC closed"], voided:["已作废","Dibatalkan","Voided"],
  debitN:["扣款 {a}/{n}","Potongan {a}/{n}","Debit {a}/{n}"], limit:["限 {h}","Batas {h}","Limit {h}"], over:["超 {h}","Lewat {h}","{h} over"],
  empty:["没有符合条件的处理单。","Tidak ada tiket.","No tickets match."], escTag:["已升级","Dieskalasi","Escalated"],
  sev_major:["严重","Berat","Major"], sev_minor:["一般","Ringan","Minor"], sev:["严重程度","Tingkat","Severity"],
  s1:["登记","Registrasi","Register"], s2:["隔离标识","Isolasi & label","Isolate & tag"], s3:["评审处置","Review & disposisi","Review & disposition"],
  s4:["原因与纠正","Penyebab & koreksi","Root cause & fix"], s5:["验证关闭","Verifikasi & tutup","Verify & close"],
  s4i:["供应商 8D","8D pemasok","Supplier 8D"], s5i:["效果验证","Verifikasi efek","Effect check"],
  job_qc:["检验员 QC","QC","QC inspector"], job_sup:["主管","Supervisor","Supervisor"], job_eng:["工艺","Teknik","Process eng."], job_shop:["车间","Produksi","Workshop"], job_pur:["采购","Pembelian","Purchasing"], job_sqe:["SQE","SQE","SQE"],
  job_fin:["财务","Keuangan","Finance"], job_wh:["仓库","Gudang","Warehouse"], job_mgr:["品质负责人","Penanggung jawab mutu","Quality lead"], job_sys:["系统自动","Otomatis","Automatic"],
  waiting:["等待 {r} 处理","Menunggu {r}","Waiting on {r}"], notStarted:["未开始","Belum mulai","Not started"],
  close:["关闭","Tutup","Close"], ncInfo:["不合格信息","Info ketidaksesuaian","Nonconformance"],
  f_found:["发现时间","Ditemukan","Found"], f_by:["发现人","Oleh","Found by"], f_qty:["不合格数量","Jml NG","NG qty"], f_lot:["批量 / 抽检","Lot / sampel","Lot / sample"],
  f_where:["车间 / 供应商","Area / Pemasok","Area / Supplier"], f_proc:["工序","Proses","Process"], f_model:["型号 / 物料","Model / Material","Model / Material"], f_def:["不合格内容","Masalah","Issue"],
  f_ws:["车间","Area","Workshop"], f_sup:["供应商","Pemasok","Supplier"], f_mat:["物料","Material","Material"], f_type:["类型","Jenis","Type"],
  f_chk:["检验方式","Cara pemeriksaan","Inspection type"], lot_s:["抽检","Sampling","Sampling"], lot_f:["全检","Periksa 100%","100% inspection"],
  f_src:["来源","Sumber","Source"], linked:["关联检验记录","Catatan pemeriksaan terkait","Linked inspection record"], openRec:["打开","Buka","Open"],
  dispT:["处置数量","Jumlah disposisi","Disposition qty"], hist:["操作记录","Riwayat","History"],
  d_rework:["返工","Perbaikan","Rework"], d_conc:["让步接收","Terima bersyarat","Concession"], d_ret:["退货","Retur","Return"], d_scrap:["报废","Afkir","Scrap"],
  retOnly:["仅来料可退","Hanya material masuk","Incoming only"], concNeed:["需主管签字","Perlu TTD supervisor","Needs supervisor sign-off"],
  claim:["向供应商扣款","Klaim potongan ke pemasok","Debit the supplier"], claimAmt:["扣款金额（美金）","Jumlah (US$)","Amount (US$)"],
  
  pcs:["件","pcs","pcs"], sumIs:["合计 {a} / 不合格 {b}","Total {a} / NG {b}","Total {a} / NG {b}"],
  doStep:["提交并锁定","Kirim & Kunci","Submit & lock"], reassign:["改派","Alihkan","Reassign"], deputy:["代理人","Wakil","Deputy"], owner:["负责人","PIC","Owner"],
  voidB:["作废","Batalkan","Void"], unlockB:["解除锁定","Buka kunci","Unlock"],
  
  
  
  needSum:["处置数量合计须等于不合格数量","Total disposisi harus sama dengan jumlah NG","Disposition total must equal NG qty"],
  needCause:["请选择原因分类，并填写原因和纠正措施","Pilih kategori, lalu isi penyebab dan tindakan koreksi","Select a cause category and enter the cause and corrective action"],
  needTag:["请确认已挂不合格标签","Konfirmasi label NG sudah dipasang","Confirm the NG tag is on"], needQty:["请填写不合格数量","Isi jumlah NG","Enter the NG qty"],
  isoTag:["已挂红色不合格标签","Label merah NG sudah dipasang","Red NG tag attached"], isoLoc:["隔离位置","Lokasi isolasi","Hold location"],
  loc1:["不合格品区","Area NG","NG area"], loc2:["原位隔离（围栏）","Isolasi di tempat","Fenced in place"], loc3:["退回仓库","Retur ke gudang","Return to warehouse"],
  note:["备注","Catatan","Note"], causeCat:["原因分类（5M1E）","Kategori penyebab (5M1E)","Cause category (5M1E)"],
  c_man:["人（人员）","Manusia","Man"], c_mac:["机（设备）","Mesin","Machine"], c_mat:["料（材料）","Material","Material"], c_met:["法（方法）","Metode","Method"], c_env:["环（环境）","Lingkungan","Environment"], c_mea:["测（测量）","Pengukuran","Measurement"],
  causeTx:["原因说明","Uraian penyebab","Root cause"], fixTx:["纠正 / 预防措施","Tindakan koreksi","Corrective action"], due:["完成期限","Tenggat","Due"],
  verRes:["验证结果","Hasil verifikasi","Result"], verOk:["有效，关闭","Efektif, tutup","Effective, close"], verNo:["无效，退回第 4 步","Tidak efektif, kembali ke 4","Not effective, back to 4"],
  
  files:["照片和附件","Foto & lampiran","Photos & files"], addPhoto:["拍照 / 照片","Foto","Photo"], addFile:["附件","Lampiran","File"],
  fileBig:["该文件 {a} MB，超过 {b} MB 上限，请压缩后重新上传","File {a} MB melebihi batas {b} MB. Silakan kompres lalu unggah kembali","This file is {a} MB, over the {b} MB limit. Please compress it and upload again"],
  fileFail:["文件处理失败","Gagal memproses file","Could not process the file"], delFile:["确定删除该文件？","Hapus file ini?","Delete this file?"], del:["删除","Hapus","Delete"],
  
  
  voidMsg:["作废理由：{w}","Alasan batal: {w}","Reason: {w}"], lockedMsg:["已锁定","Terkunci","Locked"],
  remindDep:["超过时限，代理人 {p} 也可以处理","Lewat batas; wakil {p} juga bisa memproses","Over the limit; deputy {p} can act too"],
  autoEsc:["超过 {n} 倍时限，已升级给品质负责人","Lewat {n}× batas, dieskalasi ke penanggung jawab mutu","Over {n}× the limit; escalated to the quality lead"],
  
  stepDone:["第 {a} 步完成","Langkah {a} selesai","Step {a} done"], saved:["已保存","Tersimpan","Saved"],
  noOwner:["未设负责人","Belum ada PIC","No owner set"],
  laneT:["供应商跟进","Tindak lanjut pemasok","Supplier follow-up"],
  laneA:["供应商 8D","8D pemasok","Supplier 8D"], laneB:["退货扣款","Retur & potongan","Return & debit"], laneB2:["{d}扣款","Potongan ({d})","Debit ({d})"], outN:["{d}出库","{d} keluar gudang","{d} shipped out"], outDo:["已{d}出库","{d} sudah keluar","{d} shipped out"],
  e1:["工艺处理","Penanganan teknik","Process engineering"], engB:["添加工艺处理","Tambah teknik","Add process eng."], engDo:["提交工艺处理","Kirim hasil teknik","Submit process eng."], engW:["需要工艺处理的内容","Yang perlu ditangani teknik","What process engineering should handle"],
  engT:["处理结果","Hasil penanganan","Result"], needEngT:["请填写处理结果","Isi hasil penanganan","Enter the result"], needEngW:["请选择负责人并填写需要工艺处理的内容","Pilih PIC dan isi yang perlu ditangani","Choose an owner and describe what is needed"],
  L_eng:["添加工艺处理（{b}）：{w}","Penanganan teknik ditambahkan ({b}): {w}","Process engineering added ({b}): {w}"], L_e1:["工艺处理完成：{t}","Penanganan teknik selesai: {t}","Process engineering done: {t}"],
  act_eng:["工艺处理尚未完成，不能关闭","Penanganan teknik belum selesai, belum bisa ditutup","Process engineering is not finished, so this cannot be closed"],
  a1:["发出不合格通知","Kirim notifikasi NG","Send NG notice"], a2:["供应商回复 8D","Pemasok balas 8D","Supplier replies with 8D"], a3:["品质审核 8D","QC review 8D","QC reviews the 8D"], a4:["效果验证（连续 3 批）","Verifikasi (3 lot berturut)","Effect check (3 lots in a row)"],
  b1:["退货 / 报废出库","Retur / afkir keluar gudang","Return / scrap shipped out"], b2:["确认数量金额","Konfirmasi jumlah & nilai","Confirm qty & amount"], b3:["开扣款单","Buat nota potongan","Raise debit note"], b4:["付款时扣除","Dipotong saat bayar","Deducted at payment"],
  
  
  
  a1do:["已发给供应商","Sudah dikirim","Sent to supplier"], a2do:["8D 已收到","8D diterima","8D received"], a2need:["请先在此栏上传供应商的 8D 报告","Silakan unggah laporan 8D pemasok di sini terlebih dahulu","Please upload the supplier's 8D report here first"], a2nudge:["催供应商","Ingatkan pemasok","Chase supplier"],
  a3ok:["8D 通过","8D disetujui","Approve 8D"], a3no:["退回重写","Kembalikan","Send back"], a4man:["人工确认验证通过","Konfirmasi manual","Confirm by hand"],
  a4wait:["待确认","Menunggu konfirmasi","To confirm"], a4ok:["验证通过","Verifikasi lolos","Verified"], a4no:["验证无效","Tidak efektif","Not effective"],
  
  b2do:["确认","Konfirmasi","Confirm"], b3do:["保存扣款单","Simpan nota","Save debit note"], b4do:["已在付款中扣除","Sudah dipotong","Deducted"],
  shufu:["数夫扣款单号","No. nota di Shufu","Debit note no. (Shufu)"], amt:["金额（美金）","Nilai (US$)","Amount (US$)"], qtyC:["数量","Jumlah","Qty"], payRun:["付款批次","Batch bayar","Payment run"],
  monthEnd:["随月结","Ikut tutup buku","At month-end"], lots:["批","lot","lots"], sys:["系统","Sistem","System"],
  // 日志
  L_reg:["开单：{w}","Tiket dibuka: {w}","Opened: {w}"], L_auto:["检验判 NG，自动开单","NG dari pemeriksaan, tiket otomatis","Inspection NG; opened automatically"], L_manual:["手动开单","Tiket manual","Opened by hand"], L_reopen:["{n} 作废后重新开单","dibuka ulang setelah {n} dibatalkan","reopened after {n} was voided"],
  reopenB:["重新开单","Buka tiket ulang","Reopen"], reopenT:["重新开单？","Buka tiket ulang?","Reopen this ticket?"], reopenP:["将生成一张新单，从「隔离标识」重新开始；原单保留为「已作废」。","Tiket baru dibuat dan mulai lagi dari \"Isolasi & label\"; tiket lama tetap berstatus dibatalkan.","A new ticket starts again from \"Isolate & tag\"; the old one stays voided."],
  prevT:["原单（已作废）","Tiket lama (dibatalkan)","Previous ticket (voided)"], nextT:["重新开的新单","Tiket pengganti","Replacement ticket"],
  L_tag:["已挂红色不合格标签，移到{loc}","Label merah dipasang, dipindah ke {loc}","Red tag on, moved to {loc}"],
  L_rev:["处置：{d}","Disposisi: {d}","Disposition: {d}"], L_cause:["原因（{c}）：{t}","Penyebab ({c}): {t}","Cause ({c}): {t}"], L_fix:["纠正措施：{t}","Koreksi: {t}","Fix: {t}"],
  L_ver:["验证有效，关闭","Efektif, ditutup","Effective; closed"], L_back4:["验证无效，退回第 4 步","Tidak efektif, kembali ke langkah 4","Not effective; back to step 4"],
  L_void:["作废：{w}","Dibatalkan: {w}","Voided: {w}"], L_re:["改派「{s}」：{a} → {b}（{w}）","Dialihkan \"{s}\": {a} → {b} ({w})","Reassigned \"{s}\": {a} → {b} ({w})"],
  L_file:["上传了「{n}」","Mengunggah \"{n}\"","Uploaded \"{n}\""], L_delf:["删除了「{n}」","Menghapus \"{n}\"","Deleted \"{n}\""],
  L_a1:["不合格通知已发给供应商","Notifikasi NG dikirim ke pemasok","NG notice sent to supplier"], L_a2:["收到供应商 8D 报告","Laporan 8D pemasok diterima","Supplier 8D report received"],
  L_a2n:["已催供应商回复 8D","Pemasok diingatkan soal 8D","Chased supplier for the 8D"], L_a3:["8D 审核通过","8D disetujui","8D approved"], L_a3n:["8D 退回供应商重写","8D dikembalikan ke pemasok","8D sent back to supplier"],
  L_a4:["效果验证通过（连续 3 批合格）","Verifikasi lolos (3 lot berturut)","Effect check passed (3 lots in a row)"], L_a4m:["人工确认效果验证通过","Verifikasi dikonfirmasi manual","Effect check confirmed by hand"],
  L_a4w:["连续 3 批合格，待确认","3 lot berturut lolos, menunggu konfirmasi","3 lots in a row passed; to be confirmed"], L_a4n:["效果验证无效，退回供应商重新回复 8D","Verifikasi tidak efektif, 8D diminta ulang ke pemasok","Not effective; supplier must redo the 8D"],
  L_lot:["到货批 {l} IQC 合格（{n}/3）","Lot {l} lolos IQC ({n}/3)","Lot {l} passed IQC ({n}/3)"], L_lotng:["到货批 {l} IQC 不合格，重新计数","Lot {l} NG, hitungan ulang","Lot {l} NG; count restarted"],
  L_b1:["{d} {q} 件已出库","{d}: {q} pcs keluar gudang","{d}: {q} pcs shipped out"], L_b2:["与供应商确认：{q} 件，{a}","Dikonfirmasi pemasok: {q} pcs, {a}","Agreed with supplier: {q} pcs, {a}"],
  L_b3:["数夫扣款单 {n}，{a}","Nota Shufu {n}, {a}","Shufu debit note {n}, {a}"], L_b4:["已在 {p} 付款中扣除","Dipotong pada pembayaran {p}","Deducted in payment run {p}"],
  L_lotre:["已计数批次有变动，重新计数","Lot yang sudah dihitung berubah, hitungan ulang","A counted lot changed; count restarted"],
  recvAt:["{t} 收到","diterima {t}","received {t}"],
  L_closed:["全部结案","Selesai","Fully closed"], L_qclosed:["品质已关单，扣款继续跟踪","QC ditutup, potongan berlanjut","QC closed; the debit is still tracked"], L_qclosed2:["品质已关单，待报废出库","QC ditutup, menunggu afkir keluar gudang","QC closed; scrap still to be shipped out"], L_unlock:["管理员解除锁定","Admin membuka kunci","Unlocked by an admin"],
  L_note:["备注：{t}","Catatan: {t}","Note: {t}"], L_cmt:["评论：{t}","Komentar: {t}","Comment: {t}"], cmtPh:["添加评论","Tambah komentar","Add a comment"], cmtB:["发表","Kirim","Post"],
  // 对话框
  act_taken:["这一步已由其他人处理，页面已更新为最新内容","Langkah ini sudah diproses orang lain; halaman sudah diperbarui","Someone else has already handled this step; the page now shows the latest"],
  act_no:["您没有处理这一步的权限","Anda tidak berwenang memproses langkah ini","You are not allowed to act on this step"],
  act_locked:["此单已锁定，不能修改","Tiket ini terkunci dan tidak bisa diubah","This ticket is locked and cannot be changed"],
  needSev:["请选择严重程度","Pilih tingkat keparahan","Choose the severity"],
  act_bad:["填写内容不完整，未保存","Isian belum lengkap, tidak tersimpan","The form is incomplete; nothing was saved"],
  needAmt:["请填写金额，金额必须大于 0","Isi nilai, harus lebih dari 0","Enter an amount greater than 0"], needQtyC:["请填写数量，数量必须大于 0","Isi jumlah, harus lebih dari 0","Enter a quantity greater than 0"],
  needNo:["请填写数夫扣款单号","Isi no. nota di Shufu","Enter the Shufu debit note number"], amtOk:["确认扣款金额 {a}？提交后不能修改。","Konfirmasi nilai potongan {a}? Setelah dikirim tidak bisa diubah.","Confirm a debit of {a}? It cannot be changed after you submit."],
  needLim:["时限不能为空，已恢复默认值","Batas waktu wajib diisi; dikembalikan ke nilai bawaan","The limit cannot be empty; the default was restored"],
  cfgWait:["流程设置尚未下载到本设备，请先同步","Pengaturan alur belum terunduh ke perangkat ini. Silakan sinkronkan terlebih dahulu","The workflow setup has not been downloaded to this device yet. Please sync first"],
  cfgMerged:["流程设置已保存，其他管理员刚才的修改已保留","Pengaturan tersimpan; perubahan admin lain tetap dipertahankan","Workflow setup saved; the other admin's recent changes were kept"],
  offAcc:["（账号已停用）"," (akun nonaktif)"," (account disabled)"],
  srcGone:["来源检验记录已删除或尚未同步到本设备","Catatan pemeriksaan sumber sudah dihapus atau belum tersinkron ke perangkat ini","The source inspection record was deleted or has not been synced to this device yet"],
  srcOk:["来源记录现已判为合格，请管理员核对后作废","Catatan sumber kini dinilai lolos; admin mohon periksa lalu batalkan","The source record now passes; an admin should check and void this ticket"], srcOkT:["来源已改判合格","Sumber kini lolos","Source now passes"],
  srcChg:["来源检验记录在开单后已修改，内容或数量与本单不同，请打开来源记录核对","Catatan sumber telah diubah setelah tiket dibuka; isi atau jumlahnya berbeda, mohon periksa catatan sumber","The source record was edited after this ticket was opened and no longer matches it; please check it"], srcChgT:["来源已修改","Sumber diubah","Source changed"],
  srcDel:["来源检验记录已删除，请管理员核对本单是否作废","Catatan sumber sudah dihapus; admin mohon periksa apakah tiket ini perlu dibatalkan","The source record was deleted; an admin should check whether to void this ticket"], srcDelT:["来源已删除","Sumber dihapus","Source deleted"],
  noSrcLot:["该单没有关联检验记录，系统无法自动统计批次，请人工确认","Tiket ini tidak terkait dengan catatan pemeriksaan; lot tidak dapat dihitung otomatis, mohon konfirmasi secara manual","This ticket has no linked inspection record, so lots cannot be counted automatically; please confirm manually"],
  autoEsc0:["超过 {n} 倍时限，未设置品质负责人","Lewat {n}× batas; penanggung jawab mutu belum ditentukan","Over {n}× the limit; no quality lead is set"],
  heldOps:["本设备有 {n} 的未上传操作，请相关用户登录后同步","Di perangkat ini terdapat tindakan {n} yang belum diunggah; mohon pengguna terkait masuk lalu menyinkronkan","This device holds actions by {n} that have not been uploaded; please ask them to sign in and sync"],
  outSync:["正在上传未同步的内容…","Mengirim data yang belum tersinkron…","Uploading unsynced changes…"], outLeft:["尚有 {n} 条内容未上传，将保留在本设备，下次在本设备登录时上传，检验记录的记录人仍为您。不合格处理单的操作须由您本人重新登录后才能上传。","Masih ada {n} data yang belum diunggah. Data tetap tersimpan di perangkat ini dan akan diunggah saat ada pengguna yang masuk kembali di perangkat ini; pencatatnya tetap Anda. Tindakan pada tiket NG hanya dapat diunggah setelah Anda sendiri masuk kembali.","{n} items have not been uploaded. They will remain on this device and be uploaded at the next sign-in here, still recorded under your name. Actions on nonconformance tickets can be uploaded only after you sign in again yourself."],
  outOff:["未能退出登录，请检查网络后重试。","Anda belum keluar dari akun. Silakan periksa koneksi, lalu coba lagi.","You are still signed in. Please check your connection and try again."], outGo:["仍要退出","Tetap keluar","Sign out anyway"],
  dlgVoidT:["作废此单？","Batalkan tiket ini?","Void this ticket?"], dlgVoidP:["作废后不计入统计，并锁定。","Tiket tidak dihitung lagi dan dikunci.","It drops out of the stats and is locked."],
  dlgVoidPh:["例如：重复开单","Misal: tiket ganda","e.g. duplicate ticket"], cancel:["取消","Batal","Cancel"], dlgVoidOk:["确定作废","Ya, batalkan","Void it"],
  dlgReT:["改派「{s}」","Alihkan \"{s}\"","Reassign \"{s}\""], 
  dlgReTo:["改派给","Alihkan ke","Reassign to"], why:["理由","Alasan","Reason"], dlgReOk:["确定改派","Alihkan","Reassign"], needWhy:["请填写理由","Isi alasan","Enter a reason"],
  noPeople:["无法读取账号名单（可能处于离线状态）","Daftar akun tidak dapat dibaca (mungkin sedang offline)","Could not load the account list (the device may be offline)"],
  dlgNewT:["手动开不合格处理单","Tiket NG manual","New NG ticket"], dlgNewOk:["开单","Buat","Open ticket"], needNew:["请填写车间 / 供应商 / 类型、不合格内容和数量","Isi area/pemasok/jenis, masalah, dan jumlah","Enter the area / supplier / type, issue and qty"],
  noWait:["待编号","Menunggu nomor","Number pending"],
  opened:["已开单 {n}","Tiket {n} dibuat","Opened {n}"],
  // 设置
  setAuto:["判 NG 自动开单","Tiket otomatis dari NG","Open tickets automatically on NG"], setAutoOn:["打开","Aktif","On"],
  
  
  setLim:["每步时限和升级规则","Batas waktu & eskalasi","Step limits & escalation"], setLimTx:["时限（小时）","Batas (jam)","Limit (hours)"], setLaneLim:["供应商跟进 / 出库时限（小时）","Batas tindak lanjut pemasok / pengeluaran (jam)","Supplier follow-up / shipping limits (hours)"],
  setEscX:["超过时限几倍后升级","Eskalasi setelah kelipatan batas","Escalate after × the limit"], setMgr:["品质负责人","Penanggung jawab mutu","Quality lead"],
  
  setWho:["负责人","PIC","Owners"], setSup:["供应商跟进 / 出库负责人","PIC tindak lanjut pemasok / pengeluaran","Supplier follow-up / shipping owners"],
  
  
  setAdmin:["仅管理员可修改","Hanya admin yang bisa mengubah","Only an admin can edit"],
  addRow:["+ 新增一行","+ Tambah baris","+ Add row"], save:["保存","Simpan","Save"], cfgSaved:["流程设置已保存","Pengaturan tersimpan","Workflow setup saved"],
  th_area:["车间 / 供应商","Area / Pemasok","Area / Supplier"], th_src:["来源","Sumber","Source"], th_s2:["隔离标识","Isolasi & label","Isolate & tag"], th_s3:["评审处置","Review","Review"], th_s4:["原因与纠正","Penyebab & koreksi","Root cause & fix"],
  // 数据分析
  a_mon:["每月开单 / 关单","Tiket dibuka / ditutup per bulan","Opened / closed per month"], a_o:["开单","Dibuka","Opened"], a_c:["关单","Ditutup","Closed"],
  a_step:["各步用时","Waktu per langkah","Time per step"], a_avg:["平均","Rata-rata","Average"], a_limc:["时限","Batas","Limit"], a_ov:["超时","Lewat","Overdue"],
  a_top5:["不合格内容 Top 5","5 masalah teratas","Top 5 issues"], a_dispT:["处置方式","Disposisi","Disposition"], a_srcT:["来源","Sumber","Source"], a_causeT:["原因分类（5M1E）","Kategori penyebab (5M1E)","Cause category (5M1E)"],
  a_avgClose:["平均关单用时","Rata-rata waktu tutup","Avg time to close"], a_lateRate:["超时率","Tingkat lewat batas","Overdue rate"],
  a_opened:["开单数","Tiket dibuka","Opened"], a_closed:["关单数","Tiket ditutup","Closed"],
  
  
  
  a_sup:["供应商评分","Skor pemasok","Supplier score"], sc_rng:["固定按近 3 个月计算，随供应商筛选变化","Selalu 3 bulan terakhir, mengikuti filter pemasok","Always the last 3 months; follows the supplier filter"],
  sc_lots:["来料批次合格","Lot lolos","Lots passed"], sc_ret:["退货","Retur","Returns"], sc_8d:["8D 按时","8D tepat waktu","8D on time"], sc_rep:["重复问题","Masalah berulang","Repeat issues"],
  sc_tot:["总分","Total","Score"], sc_gr:["等级","Peringkat","Grade"], sc_amt:["扣款（参考）","Potongan (info)","Debited (info)"],
  sc_na:["不评级","Tidak dinilai","Not graded"], sc_naT:["近 3 个月来料不足 5 批，不评级","Kurang dari 5 lot dalam 3 bulan terakhir, tidak dinilai","Fewer than 5 lots in the last 3 months; not graded"],
  sc_x:["次","x","x"],
  sc_grade:["A ≥90 优先供货 · B 70–89 维持 · C 60–69 限期整改 · D <60 淘汰","A ≥90 prioritas · B 70–89 tetap · C 60–69 perbaikan · D <60 dihentikan","A ≥90 preferred · B 70–89 keep · C 60–69 fix by deadline · D <60 drop"],
  a_none:["暂无数据","Belum ada data","No data yet"], 
  // 制程检验
  
  inProg:["处理中 {a}/5","Proses {a}/5","In progress {a}/5"], openT:["打开处理单","Buka tiket","Open ticket"],
  min:["分","mnt","m"], hr:["小时","jam","h"], dd:["天","hari","d"]
};
const ncT=(k,v)=>{ const e=NCT[k]; let s=e ? L3(e[0],e[1],e[2]) : k; if(v) for(const x in v) s=s.split("{"+x+"}").join(v[x]); return s; };

/* ── 图标（24 格线条，跟侧边栏同一画法）── */
const NC_IC={
  ncr:'<path d="M8.5 4.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2h-1.5"/><rect x="8.5" y="3" width="7" height="3" rx="1"/><path d="M15.4 13.4a3.4 3.4 0 1 1-1-2.4"/><path d="M14.8 9.4v1.8H13"/>',
  list:'<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>',
  trend:'<path d="M4 19.5h16"/><path d="m4.5 15 4.5-5 3.5 3 6-6.5"/><path d="M15 6.5h3.5V10"/>',
  pie:'<path d="M12 3.5V12h8.5"/><path d="M20.5 12A8.5 8.5 0 1 1 12 3.5"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>',
  rank:'<path d="M11 7h9M11 12h9M11 17h9"/><path d="m4 5.5 3 3m0-3-3 3M4 15.5l3 3m0-3-3 3"/>',
  bars:'<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/>',
  eng:'<circle cx="12" cy="5" r="2"/><path d="m11 6.8-8 14.2M13 6.8 21 21"/><path d="M4.9 12a10 10 0 0 0 14.2 0"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2.1-1.2L14 3.5h-4l-.5 2.1a7 7 0 0 0-2.1 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2.1 1.2l.5 2.1h4l.5-2.1a7 7 0 0 0 2.1-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2Z"/>',
  doc:'<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5Z"/><path d="M14 3.5V8h4M9.5 12.5h5M9.5 16h5"/>',
  tag:'<path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-7 7a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.4"/>',
  gavel:'<path d="m14 5 5 5M11.5 7.5l5 5M12.8 6.2l-6 6 5 5 6-6M3.5 20.5l5.3-5.3"/>',
  search:'<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
  shield:'<path d="M12 3.5 19 6v5.5c0 4.2-3 7.6-7 9-4-1.4-7-4.8-7-9V6z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  check:'<path d="m5.5 12.5 4 4 9-9.5"/>', chev:'<path d="m6 9 6 6 6-6"/>', x:'<path d="M6 6l12 12M18 6 6 18"/>',
  tri:'<path d="M12 3.8 21.2 19.6H2.8L12 3.8Z"/><path d="M12 9.8v4.6M12 17.1v.2"/>',
  swap:'<path d="M4 8h13M13.5 4.5 17 8l-3.5 3.5"/><path d="M20 16H7M10.5 12.5 7 16l3.5 3.5"/>',
  link:'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  mail:'<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/>',
  truck:'<rect x="2.6" y="6" width="12.6" height="10.4" rx="1.4"/><path d="M15.2 9.6h3.6l2.6 2.9v3.9h-6.2"/><circle cx="7" cy="18.6" r="1.7"/><circle cx="17.6" cy="18.6" r="1.7"/>',
  coin:'<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2c-.5-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2.1 0 2.9 5.6 1.5 5.6 4.3 0 1.3-1.2 2.1-2.8 2.1-1.3 0-2.4-.5-2.9-1.5M12 6.3v1.5M12 16.3v1.5"/>',
  calc:'<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8 7.5h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01"/>',
  cam:'<path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h2.2l1.6-2.2h5.2L16.2 7h2.2A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4Z"/><circle cx="12" cy="12.6" r="3.3"/>',
  clip:'<path d="M20 11.5 12.2 19.3a4.6 4.6 0 0 1-6.5-6.5l7.8-7.8a3 3 0 0 1 4.3 4.3l-7.6 7.6a1.5 1.5 0 0 1-2.1-2.1l7-7"/>',
  bell:'<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  pen:'<path d="M11.5 4.5h-5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/><path d="M17.8 3.8a1.9 1.9 0 0 1 2.7 2.7l-7.3 7.3-3.4.7.7-3.4z"/>',
  lock:'<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'
};
const ncSvg=(k,w)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(w||1.6)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+NC_IC[k]+'</svg>';
const NC_STEP_IC=["doc","tag","gavel","search","shield"];
const NC_LANE_IC={a1:"mail",a2:"doc",a3:"search",a4:"shield",b1:"truck",b2:"calc",b3:"coin",b4:"coin",e1:"eng"};

/* ── 时间 / 数字 ── */
const ncPad=n=>String(n).padStart(2,"0");
const ncFmtT=ms=>{ if(!ms) return "—"; const d=new Date(ms); return ncPad(d.getMonth()+1)+"-"+ncPad(d.getDate())+" "+ncPad(d.getHours())+":"+ncPad(d.getMinutes()); };
const ncFmtD=ms=>{ const d=new Date(ms); return d.getFullYear()+"-"+ncPad(d.getMonth()+1)+"-"+ncPad(d.getDate()); };
function ncDur(ms){
  const m=Math.max(0,Math.round(ms/60000)), two=(a,u,b,v)=>a+ncU(u)+(b?" "+b+ncU(v):"");
  if(m<60) return m+ncU("min");
  const h=Math.floor(m/60);
  return h<24 ? two(h,"hr",m%60,"min") : two(Math.floor(h/24),"dd",h%24,"hr");
}
/* 单位：中文写分 / 小时 / 天，英文 m / h / d，印尼语写全（mnt / jam / hari，用户 2026-12-22）—— 印尼语里 h 既可能是天（hari）也可能是小时，会看错 */
const ncU=k=>(LANG==="en"?"":" ")+ncT(k);
const ncDurS=ms=>{ const m=Math.max(0,Math.round(ms/60000)); if(m<60) return m+ncU("min"); const h=m/60; if(h<48) return (Math.round(h*10)/10).toFixed(1)+ncU("hr"); return (Math.round(h/24*10)/10).toFixed(1)+ncU("dd"); };
const ncLimTx=h=>!h ? "—" : h<24||h%24 ? h+ncU("hr") : (h/24)+ncU("dd");
/* 扣款金额用美金（用户 2026-12-22）：整数不带小数，有角分的写两位 */
const ncUsd=n=>{ const c=Math.round((+n||0)*100), d=c%100; return "US$ "+Math.floor(c/100).toString().replace(/\B(?=(\d{3})+(?!\d))/g,",")+(d?"."+String(d).padStart(2,"0"):""); };
const ncNum=v=>{ const n=parseFloat(String(v==null?"":v).replace(/\s/g,"").replace(",",".")); return isFinite(n)?n:0; };
/* 手写的数量：两种符号都有的，后面那个是小数点（1.500,5 = 1500.5）；同一个符号出现两次以上的是千分位；
   只有一个、后面正好三位的（1,500）分不清，回 0 */
const ncQty=v=>{ const s=(/^[\d.,]*\d/.exec(String(v||"").replace(/\s/g,""))||[""])[0], D=s.includes("."), C=s.includes(",");
  if(D&&C){ const c=s.lastIndexOf(",")>s.lastIndexOf(".")?",":".", o=c===","?".":",", p=s.split(o).join("").split(c); return p.length===2 ? +(p[0]+"."+p[1])||0 : +p.join("")||0; }
  const n=(s.match(/[.,]/g)||[]).length; return n>1 ? +s.replace(/\D/g,"")||0 : /^\d{1,3}[.,]\d{3}$/.test(s) ? 0 : ncNum(s); };
/* 手填的美金金额。点和逗号两种写法都收：最后一个符号后面是一两位的，它是小数点（1,234.50 / 1.234,50）；
   其余的必须是三位一组的千分位（4,500 / 4.500 = 四千五）。认不出来的（12.3456、负数）回 0，由页面提示重填 */
const ncUsdNum=v=>{ const s=String(v==null?"":v).replace(/\s|US\$|USD|\$/gi,""), m=/^(\d+|\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:([.,])(\d{1,2}))?$/.exec(s);
  return !m || (m[2]&&m[2]===m[3]) ? 0 : +(m[1].replace(/\D/g,"")+"."+(m[4]||"0")); };
const ncUsdIn=n=>n ? ncUsd(n).slice(4) : "";
/* 小数相加有误差（1.1 + 2.2）：合计按误差比，显示收成 6 位 */
const ncSum=a=>+a.reduce((x,y)=>x+ncNum(y),0).toFixed(6), ncEq=(a,b)=>Math.abs(a-b)<1e-6;
/* 不合格内容按当前语言显示（存的、导出的还是中文原文）：一项一项查译文，后面的件数、备注照抄；查不到的是人写的话，原样 */
const ncDefOne=p=>{ const m=/^([\s\S]*?)( ×\d+(?:\.\d+)?|（[\s\S]*）| …)?$/.exec(p.trim()), a=m[1].trim(), b=m[2]||""; return tr(a)+(LATIN ? b.replace(/^（([\s\S]*)）$/,(x,y)=>" ("+tr(y)+")") : b); };
const ncDefTr=s=>LANG==="zh"||!s ? String(s||"") : (String(s).match(/(?:（[^）]*）|[^；])+/g)||[]).map(p=>p.split("\n").map(ncDefOne).join("\n")).join(LATIN?"; ":"；");
/* 工序：先按车间查；地点不是制程车间的（发泡实验室、手动填的）查词典 */
const ncProcTx=t=>{ const p=t.proc||"", s=tProc(t.where,p); return s===p ? tr(p) : s; };
const ncDefTx=t=>ncDefTr(t.def);

