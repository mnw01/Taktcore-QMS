/* ── 角色：QC / 管理员 ─────────────────────────────────────────────────
   两个登录口令，服务端登录时把角色写进那张 HMAC 签名的 cookie，同时下发一份
   **可读的** `qc_role` 副本给前端。前端只拿副本决定显示哪些按钮 ——
   **它不是权限**：改了它最多让自己多看见几个按钮，点下去服务端照样 403。
   真正的闸门在 worker.js：qc 角色不能删记录、不能写基础资料 / 标准表。

   读不到就当 qc（从严），免得 cookie 没下发时反而把管理功能露给现场。 */
function readCookie(name){
  const raw=document.cookie||"";
  for(const part of raw.split(/;\s*/)){
    const i=part.indexOf("=");
    if(i>0 && part.slice(0,i)===name) return decodeURIComponent(part.slice(i+1));
  }
  return null;
}
const _role = readCookie("qc_role");
const ROLE = _role==="admin" ? "admin" : _role==="viewer" ? "viewer" : "qc";
const isAdmin = () => ROLE==="admin";
/* 个人账号（2026-11-21）：服务端发一张可读的 qc_who =「用户名|姓名」，只用来在侧边栏
   显示是谁、决定给不给「修改密码」。共用口令登录的没有这张，WHO 是 null。 */
const WHO=(()=>{
  const v=readCookie("qc_who"); if(!v) return null;
  const i=v.indexOf("|"); if(i<1) return null;
  return {username:v.slice(0,i), name:v.slice(i+1)};
})();
/* 同一个浏览器的另一个窗口换了人登录：cookie 已经是别人的，这个窗口画的还是原来那位，再操作就记到新登录的人名下。
   切回这个窗口、发请求之前（api）都核对一次，不一样就重新载入（没写完的先存进本机，2026-12-29）。
   退出登录后没有 cookie 的不算，交给 401 那条路 */
let WHO_SWAP=false;
function whoSwapped(){
  if(WHO_SWAP) return true;
  const v=readCookie("qc_who"), now=v ? v.slice(0,Math.max(0,v.indexOf("|"))) : "";
  if(!WHO || !now || now===WHO.username) return false;
  WHO_SWAP=true;
  toast(L3("已在其他窗口换人登录，正在重新载入。","Akun sudah diganti di jendela lain, memuat ulang.","Another account signed in in another window. Reloading."));
  Promise.resolve(saveFlush()).catch(()=>{}).then(()=>setTimeout(()=>location.reload(), 1200));
  return true;
}
document.addEventListener("visibilitychange",()=>{ if(!document.hidden) whoSwapped(); });
window.addEventListener("focus",whoSwapped);
/* 观察者：只看不写。前端这一层只管别把「点了会写」的东西摆出来 ——
   真正的闸门在 worker.js 路由最前面那句「viewer 且非 GET → 403」。
   只读是靠**复用锁定态**实现的：paintLockUI 给表单根节点强制加 .locked
   （白得全套只读 CSS 和照片仍可看大图），lockGate 也认这个角色。 */
const isViewer = () => ROLE==="viewer";
/* 管理员专属的按钮：一改就影响所有人的（基础资料 / 标准表 / 覆盖式导入），
   加上删除（服务端会清空内容并把 R2 里的照片真删掉，救不回来）。
   实验室标准表 2026-11-29 起所有人能看（用户：「把实验室标准表也开放吧，但是只有管理员能删除修改保存，
   QC和观察者不显示这些按钮」）：标签不再藏，藏的是「+ 新增品号」「保存」；表格里的输入框和 ✕
   由 labRenderStd 按角色决定画不画，服务端 labstd 本来就只收管理员写的（ADMIN_TYPES） */
const ADMIN_ONLY=["#del","#ldel","#idel","#odel","#pdel","#ftdel","#rldel",
                  "#lstd-add","#lstd-close","#ld-import","#imatbtn","#pmatbtn","#oimpbtn","#psettab",
                  /* 装柜「+ 新柜」也只给管理员（用户 2026-11-16）：柜都由管理员
                     「导入计划表」建好、同步到各台，QC 在记录表里点开导入的柜填就行；
                     小工老是乱按「新柜」，冒出一堆空柜。 */
                  "#onew",
                  /* 导出也按角色收（用户 2026-12-18）：实验室「导出数据」、结构图「下载」只给管理员。
                     这几样都是浏览器拿已同步到本机的数据现生成的，服务端没有对应接口可拦 ——
                     看记录、看图本来就要读这些数据，所以只能前端收按钮 + 处理函数里再判一次角色。 */
                  "#lcsv","#st-dl",
                  /* 结构图「新窗口打开」也只给管理员（用户 2026-12-18）。观察者 / QC 在手机上改看图片版，见 stPaint */
                  "#st-open"];
/* 制程「导出明细」只对观察者关（用户 2026-12-18），QC 和管理员照旧能导 */
const canExportIpqc = () => !isViewer();
/* 观察者还要再收掉「新建」——六个板块记录表卡片头上那颗 .recnew。
   剩下的写操作由 .locked 那套 CSS + lockGate 兜住，见 paintLockUI。 */
const VIEWER_HIDE=["#new","#inew","#pnew","#onew","#ftnew","#lnew","#rlnew","#iprec-csv"];
function applyRole(){
  if(isViewer()) VIEWER_HIDE.forEach(sel=>{ const n=$(sel); if(n) n.hidden=true; });
  if(isAdmin()) return;
  ADMIN_ONLY.forEach(sel=>{ const n=$(sel); if(n) n.hidden=true; });
}

