/* ── 侧边栏 / 手机抽屉（样式见 #sidenav 那段）─────────────────────────
   点哪项就改 hash，跟原来首页卡片走同一条路由；「不合格日历」= 回首页并滚到
   日历。当前项高亮由 sideSync() 打：showHome / enterModule 各调一次。
   窄屏下侧边栏是抽屉：☰ 打开，点项目 / 点遮罩 / Esc 关上。 */
const SIDE_MQ=matchMedia("(min-width:1280px)");
const SIDE_MINI_KEY="qc-side-mini";
const SIDE_IC={
  home:'<rect x="3.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.4"/>',
  cal:'<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.5h17M8 3v4M16 3v4"/><path d="M8 13.5h2M12 13.5h2M16 13.5h.01M8 17h2M12 17h2"/>',
  tog:'<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
  find:'<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  moon:'<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
  menu:'<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  /* 首页小标题：各板块本月（柱状）/ 近一年合格率（走势），跟各板块数据分析面板的图标同形 */
  bars:'<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/>',
  trend:'<path d="M4 19.5h16"/><path d="m4.5 15 4.5-5 3.5 3 6-6.5"/><path d="M15 6.5h3.5V10"/>',
  /* 结构示意图：三层（面层 / 中层 / 芯） */
  struct:'<rect x="3.5" y="5" width="17" height="3.2" rx="1.2"/><rect x="3.5" y="10.2" width="17" height="3.2" rx="1.2"/><rect x="3.5" y="15.4" width="17" height="4.6" rx="1.2"/>',
  /* 不合格处理：夹板 + 循环箭头 */
  ncr:'<path d="M8.5 4.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-13a2 2 0 0 0-2-2h-1.5"/><rect x="8.5" y="3" width="7" height="3" rx="1"/><path d="M15.4 13.4a3.4 3.4 0 1 1-1-2.4"/><path d="M14.8 9.4v1.8H13"/>',
  bell:'<path d="M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  lang:'<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.3 3.6 8.5S14.4 18.1 12 20.5M12 3.5C9.6 5.9 8.4 8.8 8.4 12s1.2 6.1 3.6 8.5"/>',
  out:'<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  /* 修改密码（钥匙）/ 用户管理（两个人） */
  key:'<circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M18.5 4.5 21 7"/>',
  users:'<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6M17.5 14.2a6.5 6.5 0 0 1 4 5.8"/>',
  doc:'<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5Z"/><path d="M14 3.5V8h4M9.5 12.5h5M9.5 16h5"/>',
  warn:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v5.5M12 16.3v.2"/>',
  ok:'<circle cx="12" cy="12" r="8.5"/><path d="m8.3 12.3 2.5 2.5 5-5.2"/>',
  /* 数据问答：对话框 + 三个点；历史 / 新对话 / 发送是问答面板里用的 */
  ask:'<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 3.5V17H6.5A2.5 2.5 0 0 1 4 14.5z"/><path d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"/>',
  hist:'<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5V8h3.5"/><path d="M12 8v4.3l2.8 1.7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  send:'<path d="M12 19V5.5M6 11l6-6 6 6"/>',
  trash:'<path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5a1 1 0 0 0 1 .9h6.4a1 1 0 0 0 1-.9L17 7"/>',
  /* 数据问答面板（2026-11-27 重做）：顶栏 / 回答头像的星芒、新对话（方框加笔）、复制 */
  spark:'<path d="M11 3.5l1.7 4.6a2 2 0 0 0 1.2 1.2l4.6 1.7-4.6 1.7a2 2 0 0 0-1.2 1.2L11 18.5l-1.7-4.6a2 2 0 0 0-1.2-1.2L3.5 11l4.6-1.7a2 2 0 0 0 1.2-1.2z"/><path d="M18.5 15v4M16.5 17h4"/>',
  pen:'<path d="M11.5 4.5h-5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/><path d="M17.8 3.8a1.9 1.9 0 0 1 2.7 2.7l-7.3 7.3-3.4.7.7-3.4z"/>',
  copy:'<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2"/><path d="M15.5 8.5V6.2a2.2 2.2 0 0 0-2.2-2.2H6.2A2.2 2.2 0 0 0 4 6.2v7.1a2.2 2.2 0 0 0 2.2 2.2h2.3"/>',
  /* 知识库资料（一本书）/ 上传 */
  book:'<path d="M5 5.5A2 2 0 0 1 7 3.5h11.5V17H7a2 2 0 0 0-2 2z"/><path d="M5 19a2 2 0 0 0 2 2h11.5v-4"/><path d="M9 8h6M9 11h4"/>',
  up:'<path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9"/><path d="M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"/>',
  /* 概况卡水印：检验单夹板 / 三角警告 / 仪表盘 */
  /* 图片（问答附图） */
  /* 相机（问答「拍照」） */
  cam:'<path d="M4 8.6A1.6 1.6 0 0 1 5.6 7h2.2l1.6-2.2h5.2L16.2 7h2.2A1.6 1.6 0 0 1 20 8.6v8.8a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.4Z"/><circle cx="12" cy="12.6" r="3.3"/>',
  img:'<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.6" r="1.7"/><path d="m20.5 15.6-4.9-4.9L6.4 19.5"/>',
  clip:'<rect x="5.5" y="4.5" width="13" height="16.5" rx="2"/><path d="M9.5 4.5V3h5v1.5"/><path d="M8.8 10h6.4M8.8 13.5h6.4M8.8 17h4"/>',
  tri:'<path d="M12 3.8 21.2 19.6H2.8L12 3.8Z"/><path d="M12 9.8v4.6M12 17.1v.2"/>',
  /* 完整圆形表盘（原来只画上半圆，做水印时比夹板 / 三角矮一半，用户 2026-10-07 指出） */
  gauge:'<circle cx="12" cy="12" r="8.5"/><path d="M6.4 13.4h1.3M16.3 13.4h1.3M8 8.4l.9.9M16 8.4l-.9.9M12 6.6v1.3"/><path d="m12 13.4 3-3.4"/><circle cx="12" cy="13.4" r="1.1"/><path d="M9.6 17h4.8"/>'
};
/* 水印用细一点的线（跟板块卡片的 micon(id,1.1) 一样） */
const sideSvgThin=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+SIDE_IC[k]+'</svg>';
const sideSvg=k=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+SIDE_IC[k]+'</svg>';
/* 「AI 智能问答」图标（侧边栏 + 问答面板里的）用七彩渐变描边（用户 2026-11-28）。
   面板里几个图标同时在页面上，侧边栏在手机上还会隐藏 —— 每个 svg 用自己的渐变 id，不引用别处的 */
let RAINBOW_N=0;
const sideSvgRainbow=k=>{ const id="rbw"+(++RAINBOW_N);
  /* 用户 2026-11-28 从六套配色里选了 D「极光」：粉 → 紫 → 蓝 → 青 → 绿，星芒整块填色（只描边在 16px 上看不出颜色）。
     颜色用 rgb() 写：构建的 id 检查会把 JS 里的 #十六进制 当成元素 id */
  return '<svg viewBox="0 0 24 24" fill="url(#'+id+')" stroke="url(#'+id+')" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
  '<defs><linearGradient id="'+id+'" gradientUnits="userSpaceOnUse" x1="4" y1="4" x2="20" y2="19">'+
  ["240,101,149","204,93,232","92,124,250","34,184,207","32,201,151"].map((c,i)=>'<stop offset="'+(i/4)+'" stop-color="rgb('+c+')"/>').join("")+
  '</linearGradient></defs>'+SIDE_IC[k]+'</svg>'; };
let SIDE_CUR="home", SIDE_NG=null, SIDE_NG_DAY="", SIDE_NG_BY=null, SIDE_NTC=0, SIDE_TO_CAL=false;
function sideMini(){ try{ return localStorage.getItem(SIDE_MINI_KEY)==="1"; }catch(e){ return false; } }
function sideItem(key, ic, zh, badge, badgeTip, badgeCls){
  return '<button type="button" class="sn-item" data-sn="'+key+'" title="'+esc(tr(zh))+'">'+
    '<span class="sn-ic">'+ic+'</span>'+
    '<span class="sn-tx">'+esc(tr(zh))+'</span>'+
    (badge!=null?'<span class="sn-badge'+(badgeCls?' '+badgeCls:'')+'"'+(badgeTip?' title="'+esc(tr(badgeTip))+'"':'')+'>'+badge+'</span>':'')+
  '</button>';
}
/* QC 本人的能力评分（用户 2026-12-17「每个QC自己这里可以显示自己的分数」）：名字下面角色后面接「· 90分」。
   分数从 /api/me 拿，存本机一份（按用户名），离线打开也显示上次的；没评过分就不显示 */
const MY_SKILL_KEY="qc-my-skill";
function mySkill(){
  if(ROLE!=="qc" || !WHO) return null;
  try{ const o=JSON.parse(localStorage.getItem(MY_SKILL_KEY)||"null"); return o && o.u===WHO.username && o.v!=null ? Number(o.v) : null; }catch(e){ return null; }
}
function sideMySkill(){
  const v=mySkill(); if(v==null) return "";
  /* 中文「88 分」（数字 + 单位，不加「评分」二字；数字和「分」之间空一格，用户 2026-12-17）；印尼语 Skor 88 */
  return ' · <span class="sn-sk">'+esc(tr("{n} 分").replace("{n}",v))+'</span>';
}
async function mySkillRefresh(){
  if(ROLE!=="qc" || !WHO) return;
  let j=null; try{ const r=await fetch("/api/me",{credentials:"same-origin"}); if(r.ok) j=await r.json(); }catch(e){}
  if(!j || !j.user || j.user.username!==WHO.username) return;
  const v=j.user.skill==null ? null : Number(j.user.skill);
  if(v===mySkill()) return;
  try{ localStorage.setItem(MY_SKILL_KEY, JSON.stringify({u:WHO.username, v})); }catch(e){}
  sideSafeRender();
}
function sideRender(){
  const body=$("#snbody"); if(!body) return;
  const wide=SIDE_MQ.matches, mini=wide && sideMini();
  document.body.classList.add("sn-on");
  document.body.classList.toggle("sn-mini", mini);
  $("#sidenav").classList.toggle("mini", mini);
  const role=isAdmin() ? tr("管理员") : isViewer() ? tr("观察者") : tr("检验员 QC");
  const av=isAdmin() ? "AD" : isViewer() ? "VW" : "QC";
  const html=
    '<button type="button" class="sn-item sn-find" data-sn="find" title="'+esc(tr("搜索"))+' (Ctrl+K)"><span class="sn-ic">'+sideSvg("find")+'</span><span class="sn-tx">'+esc(tr("搜索"))+'</span><kbd>Ctrl K</kbd></button>'+
    '<div class="sn-sec">'+esc(tr("概览"))+'</div>'+
    sideItem("home", sideSvg("home"), "首页看板")+
    sideItem("cal", sideSvg("cal"), "不合格日历", SIDE_NG||null, sideNgTip(), "ng")+
    /* 2026-11-26 只给管理员，2026-11-27 起所有角色都能用（用户定）。
       名字和图标（用户 2026-11-27）：「数据问答」改叫「AI 智能问答」，图标跟面板顶栏一样用星芒 */
    sideItem("ask", SIDE_SPARK, "AI 智能问答")+
    '<div class="sn-sec">'+esc(tr("检验"))+'</div>'+
    /* 角标跟公告一样：没有就不显示（用户 2026-10-07：「没必要显示个 0」） */
    MODULES.filter(m=>m.ready).map(m=>sideItem(m.id, micon(m.id), m.zh,
      (SIDE_NG_BY && SIDE_NG_BY[m.id]) || null, sideNgTip(), "ng")).join("")+
    /* 不合格处理放在「检验」组最后（用户 2026-12-22：「直接放在检验里面，不需要单独开一个处理」）。
       角标 = 超时的处理单（ncIndex 算） */
    sideItem("ncr", sideSvg("ncr"), "不合格处理", (NC_SIDE_SHOWN=NC_SIDE_LATE)||null, "超时的不合格单", "ng")+
    /* 测试（用户 2026-12-17：「增加一个测试板块放到工艺上面」）：美标 / 欧标滚压测试，见 ROLL_SPEC */
    '<div class="sn-sec">'+esc(tr("测试"))+'</div>'+
    ROLL_TYPES.map(k=>sideItem(k, rlSvg(k), ROLL_SPEC[k].zh)).join("")+
    '<div class="sn-sec">'+esc(tr("工艺"))+'</div>'+
    sideItem("struct", sideSvg("struct"), "结构示意图")+
    '<div class="sn-sys">'+
      '<div class="sn-sec">'+esc(tr("系统"))+'</div>'+
      sideItem("notice", sideSvg("bell"), "公告", SIDE_NTC||null, "未读公告", "ng")+
      (isAdmin() ? sideItem("users", sideSvg("users"), "用户管理") : "")+
      /* 语言切换放回「系统」组里（用户 2026-11-21：「系统里语言切换还是放回之前的位置」），
         逻辑照旧：显示当前语言，点开菜单选。修改密码 / 退出登录仍是名字那行右边的两个小图标 */
      '<button type="button" class="sn-item" data-sn="lang" aria-haspopup="menu" aria-expanded="false" title="'+L3("语言","Bahasa","Language")+'">'+
        '<span class="sn-ic">'+sideSvg("lang")+'</span>'+
        '<span class="sn-tx">'+L3("中文","Bahasa Indonesia","English")+'</span></button>'+
    '</div>'+
    (WHO
      ? '<div class="sn-me" title="'+esc(WHO.name+" ("+WHO.username+") · "+role)+'"><span class="sn-av">'+esc(sideInitials(WHO.name||WHO.username))+'</span>'+
          '<span class="sn-who"><b>'+esc(WHO.name||WHO.username)+'</b><small>'+esc(role)+sideMySkill()+'</small></span>'
      : '<div class="sn-me" title="'+esc(role)+'"><span class="sn-av">'+av+'</span>'+
          '<span class="sn-who"><b>'+esc(role)+'</b><small>'+esc(isViewer()?tr("只读"):tr("已登录"))+'</small></span>')+
      (WHO ? '<button type="button" class="sn-btn sn-meb" data-sn="pw" title="'+esc(tr("修改密码"))+'" aria-label="'+esc(tr("修改密码"))+'">'+sideSvg("key")+'</button>' : '')+
      '<button type="button" class="sn-btn sn-meb" data-sn="logout" title="'+esc(tr("退出登录"))+'" aria-label="'+esc(tr("退出登录"))+'">'+sideSvg("out")+'</button>'+
    '</div>';
  /* 内容没变就不重画：换一次板块会连着来两三次，每次都换掉按钮，悬停和滑动会跟着断一下 */
  if(html!==SIDE_HTML || !body.firstChild){ body.innerHTML=html; SIDE_HTML=html; }
  else { const lb=body.querySelector('[data-sn="lang"]'); if(lb) lb.setAttribute("aria-expanded","false"); }
  sideMark();
  try{ if(SN_LANG_MENU) SN_LANG_MENU.hidden=true; }catch(e){}   // 侧边栏重画了，菜单对着的那一项已经换掉；try：启动时 let 还没走到
}
/* 语言那一项：地球 + **当前**语言，点开菜单选；后面的小箭头 2026-11-24 去掉（用户 2026-11-21：
   「显示的语言就是当下选择的，而不是反过来」，跟登录页右上角同一个逻辑） */
/* 菜单：放在 #sidenav 里、position:fixed，按按钮位置摆 —— 展开时在这一项上方，
   收起成 64 宽时在按钮右边（侧边栏 overflow:hidden，absolute 会被裁掉） */
let SN_LANG_MENU=null;
function sideLangMenu(on){
  let m=SN_LANG_MENU;
  if(!m){
    m=SN_LANG_MENU=document.createElement("div"); m.className="sn-langmenu"; m.setAttribute("role","menu"); m.hidden=true;
    m.innerHTML=[["zh","中文"],["id","Bahasa Indonesia"],["en","English"]].map(([v,n])=>
      '<button type="button" role="menuitemradio" data-setlang="'+v+'">'+n+'</button>').join("");
    $("#sidenav").appendChild(m);
    m.addEventListener("click",e=>{
      const b=e.target.closest("[data-setlang]"); if(!b) return;
      sideLangMenu(false);
      if(b.dataset.setlang!==LANG){ const sw=$('#langsw [data-lang="'+b.dataset.setlang+'"]'); if(sw) sw.click(); }
    });
    document.addEventListener("click",e=>{ if(!m.hidden && !e.target.closest('.sn-langmenu,#sidenav [data-sn="lang"]')) sideLangMenu(false); });
    document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !m.hidden) sideLangMenu(false); });
  }
  const btn=document.querySelector('#sidenav [data-sn="lang"]');
  m.querySelectorAll("[data-setlang]").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.setlang===LANG)));
  if(on && btn){
    const r=btn.getBoundingClientRect(), mini=$("#sidenav").classList.contains("mini");
    m.hidden=false;
    if(mini){ m.style.left=Math.round(r.right+8)+"px"; m.style.right="auto"; m.style.bottom=Math.round(innerHeight-r.bottom)+"px"; }
    else { m.style.left=Math.round(r.left)+"px"; m.style.right="auto"; m.style.bottom=Math.round(innerHeight-r.top+4)+"px"; }
  } else m.hidden=true;
  if(btn) btn.setAttribute("aria-expanded",String(!m.hidden));
}
/* 头像里的两个字：英文 / 印尼名取前两个词的首字母（Agus Salim → AS），中文取前两个字 */
function sideInitials(s){
  const t=String(s||"").trim(); if(!t) return "?";
  const w=t.split(/\s+/);
  if(/^[A-Za-z]/.test(t)) return (w.length>1 ? w[0][0]+w[1][0] : t.slice(0,2)).toUpperCase();
  return Array.from(t).slice(0,2).join("");
}
function sideSetNotice(n){ if(SIDE_NTC===n) return; SIDE_NTC=n; sideSafeRender(); }
/* 这三个会被 showHome / enterModule / renderHeat / 公告角标调用 —— 侧边栏画不出来
   也不能让进板块、画首页跟着失败，所以吞掉异常 */
/* 选中的底色单独一层，换板块时滑过去（跟顶栏分段标签的 .seg-ind 一个做法）。整条侧边栏只有这一块灰底：
   悬停不再另铺底色，不然鼠标停着的那一项先灰着、滑块又滑过来，看着是两块（用户 2026-12-27）。
   这一层只建一次，侧边栏重画时原样放回去，正在滑的动画不会断。 */
let SIDE_HTML="", SIDE_GO="", SIDE_GO_SET=false;
const SN_IND=document.createElement("i"); SN_IND.className="sn-ind"; SN_IND.setAttribute("aria-hidden","true");
function sideMark(){
  const body=$("#snbody"), key=SIDE_GO||SIDE_CUR; let on=null;
  body.querySelectorAll(".sn-item").forEach(b=>{ const y=b.dataset.sn===key; b.classList.toggle("on",y); if(y) on=b; });
  if(!on || !on.offsetWidth){ SN_IND.remove(); SN_IND.dataset.k=""; return; }      /* 还没有尺寸：先用按钮自己的底色 */
  if(SN_IND.parentNode!==body) body.appendChild(SN_IND);
  const to=on.offsetTop, was=SN_IND.dataset.k, css="left:"+on.offsetLeft+"px;width:"+on.offsetWidth+"px;height:"+on.offsetHeight+"px;transform:translateY("+to+"px)";
  if(was===key && SN_IND.dataset.css===css) return;
  const from=was && was!==key ? new DOMMatrixReadOnly(getComputedStyle(SN_IND).transform).m42 : to;
  SN_IND.style.cssText=css; SN_IND.dataset.css=css; SN_IND.dataset.k=key;
  if(!SN_IND.animate) return;
  SN_IND.getAnimations().forEach(a=>a.cancel());
  if(Math.abs(from-to)>1 && !matchMedia("(prefers-reduced-motion:reduce)").matches)
    SN_IND.animate([{transform:"translateY("+from+"px)"},{transform:"translateY("+to+"px)"}],{duration:200,easing:"cubic-bezier(.4,0,.2,1)"});
}
/* 等浏览器先画出一帧再往下走：滑动 / 弹出先开始，后面读数据、画表再忙也不会卡住它 */
function afterFrame(fn){ let done=false; const go=()=>{ if(!done){ done=true; fn(); } }; requestAnimationFrame(()=>requestAnimationFrame(go)); setTimeout(go,80); }
const SIDE_SPARK=sideSvgRainbow("spark");      /* 只做一份：每次调用渐变 id 都不同，会让上面的比对永远不相等 */
function sideSafeRender(){ try{ sideRender(); }catch(e){ console.error("sideRender", e); } }
function sideSync(key){ SIDE_CUR=key; if(key===SIDE_GO || SIDE_GO_SET) SIDE_GO=""; sideSafeRender(); }
function sideSetNg(n, day, by){
  const byKey=JSON.stringify(by||null);
  if(SIDE_NG===n && SIDE_NG_DAY===day && JSON.stringify(SIDE_NG_BY)===byKey) return;
  SIDE_NG=n; SIDE_NG_DAY=day||""; SIDE_NG_BY=by||null; sideSafeRender();
}
/* 角标的悬停提示写明是哪一天的（往前找过的话不一定是昨天） */
function sideNgTip(){
  const p=SIDE_NG_DAY.split("-"); if(p.length!==3) return "";
  return L3(p[1]+"月"+p[2]+"日不合格份数", "Jumlah NG tanggal "+p[2]+"/"+p[1], "NG reports on "+p[2]+"/"+p[1]);
}
/* 浅色 / 深色：当前值在 <html data-theme>（<head> 里那段小脚本开机就打上，默认浅色），
   切换时改它并记到 localStorage。颜色全走 token，图表、热力图不用重画。 */
const THEME_KEY="qc-theme";
const themeNow=()=>document.documentElement.getAttribute("data-theme")==="dark"?"dark":"light";
function themePaint(){
  const b=$("#sidenav .sn-theme"); if(!b) return;
  const dark=themeNow()==="dark";
  b.innerHTML=sideSvg(dark?"sun":"moon");
  const t=tr(dark?"切换到浅色":"切换到深色"); b.title=t; b.setAttribute("aria-label",t);
}
function themeSet(v){
  document.documentElement.setAttribute("data-theme",v);
  try{ localStorage.setItem(THEME_KEY,v); }catch(e){}
  const m=document.querySelector('meta[name="theme-color"]'); if(m) m.content=getComputedStyle(document.documentElement).getPropertyValue("--cf-canvas").trim();   /* 手机浏览器顶栏，开机那次在 build-standalone.js 的 <head> 里 */
  themePaint();
}
/* 打印一律按浅色出：A4 单据不能因为屏幕是深色就跟着变。打完换回来。 */
let THEME_BEFORE_PRINT=null;
window.addEventListener("beforeprint",()=>{ THEME_BEFORE_PRINT=themeNow(); document.documentElement.setAttribute("data-theme","light"); });
window.addEventListener("afterprint",()=>{ if(THEME_BEFORE_PRINT) document.documentElement.setAttribute("data-theme",THEME_BEFORE_PRINT); THEME_BEFORE_PRINT=null; });
function sideOpen(on){
  $("#sidenav").classList.toggle("open", !!on);
  $("#snshade").hidden=!on;
}
function sideInit(){
  $("#snlogo").innerHTML='<img src="'+CO_MARK+'" alt="">';
  $("#snsub").textContent=tr("品质管理系统");
  $("#sidenav .sn-name").classList.toggle("two", LATIN);
  $("#sidenav").classList.toggle("cjk", !LATIN);
  $("#sidenav .sn-tog").innerHTML=sideSvg("tog");
  /* 单机副本 / artifact 里没有 <head> 那段，这里补打一次（默认浅色） */
  if(!document.documentElement.getAttribute("data-theme")){
    let v="light"; try{ if(localStorage.getItem(THEME_KEY)==="dark") v="dark"; }catch(e){}
    document.documentElement.setAttribute("data-theme",v);
  }
  themePaint();
  /* 原来首页右上角那组（语言 / 公告 / 角色 / 退出）整块搬过来，元素和监听都不变 */
  const corner=$("#home .hcorner"); if(corner) $("#snfoot").appendChild(corner);
  /* 每个板块顶栏最左边插一个 ☰（窄屏才显示，见样式），首页那个写在 HTML 里 */
  ["#back","#iback","#pback","#oback","#ftback","#lback","#stback"].forEach(sel=>{
    const back=$(sel); if(!back) return;
    const b=document.createElement("button");
    b.type="button"; b.setAttribute("data-snmenu",""); b.title=tr("菜单"); b.setAttribute("aria-label",tr("菜单"));
    back.parentNode.insertBefore(b, back);
  });
  document.querySelectorAll("[data-snmenu]").forEach(b=>{ b.innerHTML=sideSvg("menu"); });
  $("#hdtic").innerHTML=sideSvg("home");
  document.querySelectorAll("#home .recent > h2 > .ic[data-ic]").forEach(x=>{ x.innerHTML=sideSvg(x.dataset.ic); });
  const d=new Date(); $("#hddate").textContent=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
  sideRender();
  mySkillRefresh();
  wxInit();
}

