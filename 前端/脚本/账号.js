/* ── 个人账号：修改密码 / 用户管理（2026-11-21）──────────────────────────
   两样都要联网：密码和用户列表只在服务端，不进本地库、不走同步。
   权限在 worker.js（/api/users* 只认管理员、/api/password 只认个人账号），
   这里只管不把入口摆给不该看的人（入口在侧边栏「系统」那组，见 sideRender）。 */
const ROLE_ZH={viewer:"观察者", qc:"检验员 QC", admin:"管理员"};
let ACCT_Q="";
$("#acq").addEventListener("input",e=>{ ACCT_Q=e.target.value; acctPaintUsers(); const tw=$("#acbody .ac-tw"); if(tw) tw.scrollTop=0; });
let ACCT_VIEW="", ACCT_USERS=[], ACCT_TEMP=null, ACCT_META={ownerSet:false, meOwner:false}, ACCT_SHOW_OFF=false, ACCT_ROLE_F="";
async function acctApi(path, body){
  /* 没有回音（断网、超时）：r.ok 是 false、why 是原因；服务器回了错误：r.status 有数 */
  try{
    return await fetchFor(path, body===undefined ? {} : {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body)},
      async r=>{ let j={}; try{ j=await r.json(); }catch(e){ if(e && e.name==="AbortError") throw e; } return {r,j}; });
  }catch(e){ return { r:{ok:false,status:0}, j:{}, why:e }; }
}
const acctWhy=res=>netWhy(res.r.status ? res.r : res.why);
function acctClose(){ $("#acctwrap").hidden=true; $("#acbody").innerHTML=""; $("#acbody").classList.remove("ac-ulist"); ACCT_VIEW=""; ACCT_TEMP=null; }
function acctOpen(view){
  ACCT_VIEW=view; ACCT_TEMP=null; ACCT_SHOW_OFF=false; ACCT_ROLE_F=""; ACCT_Q="";
  const q=$("#acq"); q.value=""; q.hidden=view!=="users";
  q.placeholder=tr("搜索姓名 / 用户名 / 邮箱"); q.setAttribute("aria-label", tr("搜索姓名 / 用户名 / 邮箱"));
  $("#acbody").classList.remove("ac-ulist");
  $("#acctwrap").classList.toggle("wide", view==="users");
  $("#actitle").textContent=tr(view==="users" ? "用户管理" : "修改密码");
  $("#acx").setAttribute("aria-label", tr("关闭"));
  $("#acctwrap").hidden=false;
  if(view==="users") acctUsers(); else acctPw();
}
$("#acx").addEventListener("click",acctClose);
$("#acctwrap").addEventListener("click",e=>{ if(e.target.id==="acctwrap") acctClose(); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !$("#acctwrap").hidden) acctClose(); });

const acField=(id,label,ac,hint)=>'<div class="ac-f"><label for="'+id+'">'+esc(tr(label))+'</label>'+
  '<input id="'+id+'" data-ac="'+id+'" type="password" autocomplete="'+ac+'">'+
  (hint ? '<p class="ac-hint">'+esc(tr(hint))+'</p>' : '')+'</div>';
async function acctPw(){
  const b=$("#acbody");
  /* 先问一下有没有密码：用 Google 注册的人还没有，这一页就变成「设置密码」，不要旧密码 */
  b.innerHTML='<p class="ac-lede">'+esc(tr("正在加载…"))+'</p>';
  const got=await acctApi("/api/me"), me=got.r.ok ? got.j.user : null;
  if(ACCT_VIEW!=="pw") return;
  if(!me){ b.innerHTML='<p class="ac-err">'+esc(got.r.ok ? netWhy({status:500}) : acctWhy(got))+'</p>'; return; }
  const noPw=!me.hasPassword;
  if(noPw) $("#actitle").textContent=tr("设置密码");
  /* 那个隐藏的用户名框是给浏览器 / 密码管理器认「这是哪个账号的密码」用的 */
  b.innerHTML='<form id="acpwf">'+
    '<input type="text" autocomplete="username" value="'+esc(me.username||"")+'" hidden>'+
    (noPw ? '<p class="ac-lede">'+esc(tr("当前账号通过 Google 登录。设置密码后，也可使用用户名和密码登录。用户名："))+
              '<b>'+esc(me.username||"")+'</b></p>'
          : acField("acold","当前密码","current-password"))+
    acField("acnew","新密码","new-password","至少 6 位")+
    acField("acnew2","确认新密码","new-password")+
    '<div class="ac-err" id="acerr"></div>'+
    '<div class="ac-row"><button type="submit" class="ac-btn">'+esc(tr("保存"))+'</button></div></form>';
  /* 这几个框是上面拼出来的，按 data-ac 找（构建的 id 检查只认写死在 HTML 里的 id） */
  const q=n=>b.querySelector('[data-ac="'+n+'"]');
  (q("acold")||q("acnew")).focus();
  $("#acpwf").addEventListener("submit",async e=>{
    e.preventDefault();
    const err=$("#acerr"), btn=b.querySelector(".ac-btn");
    err.textContent="";
    if(q("acnew").value!==q("acnew2").value){ err.textContent=tr("两次输入的新密码不一致。"); return; }
    btn.disabled=true;
    const res=await acctApi("/api/password",{old:q("acold") ? q("acold").value : "", new:q("acnew").value});
    btn.disabled=false;
    if(res.r.ok){
      b.innerHTML='<p class="ac-ok">'+esc(tr("密码已修改，其他设备需使用新密码重新登录。"))+'</p>'+
        '<div class="ac-row"><button type="button" class="ac-btn" id="acdone">'+esc(tr("完成"))+'</button></div>';
      $("#acdone").addEventListener("click",acctClose);
      return;
    }
    err.textContent = res.j.error==="bad_password" ? tr("当前密码不正确。")
                    : res.j.error==="weak_password" ? tr("新密码至少 6 位。")
                    : netFail(L3("密码未修改。","Kata sandi belum diubah.","The password was not changed."), res.r.status ? res.r : res.why);
  });
}

async function acctUsers(){
  const b=$("#acbody");
  b.innerHTML='<p class="ac-lede">'+esc(tr("正在加载…"))+'</p>';
  const res=await acctApi("/api/users");
  if(ACCT_VIEW!=="users") return;
  if(!res.r.ok){ b.innerHTML='<p class="ac-err">'+esc(netFail(tr("无法读取用户列表。"), res.r.status ? res.r : res.why))+'</p>'; return; }
  ACCT_USERS=res.j.users||[];
  ACCT_META={ownerSet:!!res.j.ownerSet, meOwner:!!res.j.meOwner};
  acctPaintUsers();
}
/* 服务端拒绝时说清楚原因；其余按服务器出错、连不上、没有网分开说 */
function acctErr(res){
  const e=res && res.j && res.j.error;
  if(e==="owner") return tr("主管理员账号仅限本人修改");
  if(e==="owner_only") return tr("仅主管理员可调整管理员");
  if(e==="self") return tr("不可修改本人角色");
  return netFail(L3("保存失败。","Gagal menyimpan.","Could not save."), res.r.status ? res.r : res.why);
}
function acctFmt(t){
  if(!t) return "—";
  const d=new Date(t), p=n=>String(n).padStart(2,"0");
  return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+" "+p(d.getHours())+":"+p(d.getMinutes());
}
function acctPaintUsers(){
  if(ACCT_VIEW!=="users") return;
  const me=WHO ? WHO.username.toLowerCase() : "";
  /* 停用的账号默认收在最底下「已停用（N）」里，点开才显示（用户 2026-11-22：只停用、不删除，
     但别让停用的号占着列表）。序号先给正常账号连续编，停用的接在后面 —— 正常账号最后一个序号就是现有人数 */
  /* 角色筛选（用户 2026-12-01：「用户管理角色后面加个筛选」）：表头「角色」旁的下拉，
     只筛行、不动数据；序号在筛出来的行里重新连续编 */
  /* 搜索：姓名 / 用户名 / 邮箱里含这串字（不分大小写），跟角色筛选叠加 */
  const qq=ACCT_Q.trim().toLowerCase();
  const pick=ACCT_USERS.filter(u=>(!ACCT_ROLE_F || u.role===ACCT_ROLE_F) &&
    (!qq || [u.name,u.username,u.email].some(x=>String(x||"").toLowerCase().includes(qq))));
  const live=pick.filter(u=>!u.disabled), offs=pick.filter(u=>u.disabled);
  const rowOf=(u,i,hide)=>{
    const self=String(u.username).toLowerCase()===me;
    /* 主管理员（服务端规则，这里只管按钮摆不摆）：主管理员那一行只有他自己能动；
       管理员的任免、停用、重置只有主管理员能做 —— 别的管理员看到的是锁着的 */
    const guard=ACCT_META.ownerSet && !ACCT_META.meOwner;
    const locked=self || (guard && (u.owner || u.role==="admin"));
    const lockTip=self ? tr("不可修改本人角色") : u.owner ? tr("主管理员账号仅限本人修改") : tr("仅主管理员可调整管理员");
    const roles=(guard && u.role!=="admin") ? ["viewer","qc"] : ["viewer","qc","admin"];
    const opts=roles.map(r=>'<option value="'+r+'"'+(u.role===r?' selected':'')+'>'+esc(tr(ROLE_ZH[r]))+'</option>').join("");
    return '<tr data-uid="'+esc(u.id)+'"'+(u.disabled?' class="off"':'')+(hide?' hidden':'')+'>'+
      '<td class="sq">'+(i+1)+'</td>'+
      '<td class="nm"><b>'+esc(u.name||"—")+'</b>'+
        (u.owner?'<span class="ac-chip me">'+esc(tr("主管理员"))+'</span>':'')+
        (self?'<span class="ac-chip me">'+esc(tr("本人"))+'</span>':'')+
        (u.disabled?'<span class="ac-chip off">'+esc(tr("已停用"))+'</span>':'')+
        (u.must_change?'<span class="ac-chip pw">'+esc(tr("待改密码"))+'</span>':'')+
        (u.google?'<span class="ac-chip pw">Google</span>':'')+
        '<small>'+esc(u.username)+(u.email?' · '+esc(u.email):'')+'</small></td>'+
      '<td><select data-acrole aria-label="'+esc(tr("角色"))+'"'+(locked?' disabled title="'+esc(lockTip)+'"':'')+'>'+opts+'</select>'+
        '<span class="ac-saved" hidden>'+esc(tr("已保存"))+'</span></td>'+
      '<td class="sk">'+acctSkillCell(u)+'</td>'+
      '<td class="tm">'+acctFmt(u.last_seen)+'</td>'+
      '<td class="tm">'+acctFmt(u.created_at)+'</td>'+
      '<td class="ops">'+(locked ? '' :
        '<button type="button" class="ac-lnk" data-acreset>'+esc(tr("重置密码"))+'</button>'+
        '<button type="button" class="ac-lnk'+(u.disabled?'':' danger')+'" data-acoff>'+esc(tr(u.disabled?"启用":"停用"))+'</button>')+
      '</td></tr>';
  };
  const rows=live.map((u,i)=>rowOf(u,i,false)).join("")+
    (offs.length
      ? '<tr class="ac-offhd"><td colspan="7"><button type="button" class="ac-offtog" data-acofftog aria-expanded="'+ACCT_SHOW_OFF+'">'+
          '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'+
          esc(tr("已停用（{n}）").replace("{n}",offs.length))+'</button></td></tr>'+
        offs.map((u,i)=>rowOf(u,live.length+i,!ACCT_SHOW_OFF)).join("")
      : '')+
    (pick.length ? '' : '<tr class="ac-none"><td colspan="7">'+esc(tr(qq ? "没有符合条件的用户。" : "没有该角色的用户。"))+'</td></tr>');
  const temp=ACCT_TEMP ? '<div class="ac-temp">'+esc(tr("临时密码"))+' · '+esc(ACCT_TEMP.name)+P_COLON+'<code>'+esc(ACCT_TEMP.temp)+'</code><br>'+
    esc(tr("请将临时密码告知本人。使用临时密码登录后须设置新密码。该密码仅显示一次。"))+'</div>' : '';
  const body=$("#acbody"), old=body.querySelector(".ac-tw");
  const keep=old ? [old.scrollTop, old.scrollLeft] : null;
  body.classList.toggle("ac-ulist", ACCT_USERS.length>0);
  body.innerHTML=temp+
    (ACCT_USERS.length
      ? '<div class="ac-tw"><table><thead><tr><th class="sq">'+esc(tr("序号"))+'</th><th>'+esc(tr("姓名 / 用户名 · 邮箱"))+'</th><th class="rl">'+esc(tr("角色"))+acctRoleFilter()+'</th><th>'+esc(tr("评分"))+'</th><th>'+
          esc(tr("最近使用"))+'</th><th>'+esc(tr("注册时间"))+'</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>'
      : '<p class="ac-lede">'+esc(tr("暂无注册用户。"))+'</p>');
  /* 底部原来有一句说明（默认角色 / 可调整角色、停用、重置密码），用户 2026-11-26 要求删掉 */
  const tw=body.querySelector(".ac-tw");
  if(tw && keep){ tw.scrollTop=keep[0]; tw.scrollLeft=keep[1]; }   // 改角色 / 停用后重画，别跳回顶上
}
/* 能力评分格：只有 QC 有（用户 2026-12-17「用户管理QC增加一个血条显示评分能力」，
   定为管理员手动打总分 + 系统统计的近 30 天检验份数做参考） */
function acctSkillCell(u){
  if(u.role!=="qc") return '<span class="na-role">—</span>';
  const v=u.skill==null ? null : Number(u.skill);
  const lv=v==null ? "" : v>=80 ? "lv-ok" : v<60 ? "lv-low" : "";
  return '<button type="button" class="ac-sk" data-acskill title="'+esc(tr("点击评分"))+'"><span class="ac-skin">'+
      '<span class="ac-skbar"><i class="'+lv+'" style="width:'+(v==null?0:v)+'%"></i></span>'+
      (v==null ? '<b class="na">'+esc(tr("未评分"))+'</b>' : '<b>'+v+'</b>')+
    '</span></button>'+
    '<small>'+esc(tr("近 30 天检验 {n} 份").replace("{n}",ipn(u.jobs30||0)))+'</small>';
}
/* 表头「角色」旁的筛选下拉（用户 2026-12-01：选项后面不带人数） */
function acctRoleFilter(){
  return '<select data-acrolef aria-label="'+esc(tr("按角色筛选"))+'">'+
    ["","viewer","qc","admin"].map(r=>'<option value="'+r+'"'+(ACCT_ROLE_F===r?' selected':'')+'>'+
      esc(tr(r ? ROLE_ZH[r] : "全部"))+'</option>').join("")+'</select>';
}
$("#acbody").addEventListener("change",async e=>{
  const fs=e.target.closest("[data-acrolef]");
  if(fs){ ACCT_ROLE_F=fs.value; acctPaintUsers(); const tw=$("#acbody .ac-tw"); if(tw) tw.scrollTop=0; return; }
  const s=e.target.closest("[data-acrole]"); if(!s) return;
  const row=s.closest("tr"), u=ACCT_USERS.find(x=>x.id===row.dataset.uid); if(!u) return;
  const prev=u.role; s.disabled=true;
  const res=await acctApi("/api/users/"+encodeURIComponent(u.id),{role:s.value});
  s.disabled=false;
  if(!res.r.ok){ s.value=prev; uiAlert(acctErr(res)); return; }
  u.role=s.value;
  const f=row.querySelector(".ac-saved"); if(f){ f.hidden=false; setTimeout(()=>{ f.hidden=true; },1600); }
});
$("#acbody").addEventListener("click",async e=>{
  if(e.target.closest("[data-acofftog]")){ ACCT_SHOW_OFF=!ACCT_SHOW_OFF; acctPaintUsers(); return; }
  const sk=e.target.closest("[data-acskill]");
  if(sk){
    const u=ACCT_USERS.find(x=>x.id===sk.closest("tr").dataset.uid); if(!u) return;
    const val=await uiDialog({kind:"prompt", msg:tr("为「{n}」评分（0–100 的整数）。留空表示清除评分。").replace("{n}",u.name||u.username),
      value:u.skill==null?"":String(u.skill), placeholder:"0–100", ok:tr("保存")});
    if(val==null) return;
    const t=String(val).trim(), n=t==="" ? null : Number(t);
    if(n!==null && !(Number.isInteger(n) && n>=0 && n<=100)){ uiAlert(tr("评分须为 0–100 的整数。")); return; }
    if(n===(u.skill==null?null:Number(u.skill))) return;
    sk.disabled=true;
    const res=await acctApi("/api/users/"+encodeURIComponent(u.id),{skill:n});
    if(!res.r.ok){ sk.disabled=false; uiAlert(acctErr(res)); return; }
    u.skill=n; acctPaintUsers();
    return;
  }
  const rb=e.target.closest("[data-acreset]"), ob=e.target.closest("[data-acoff]");
  if(!rb && !ob) return;
  const u=ACCT_USERS.find(x=>x.id===e.target.closest("tr").dataset.uid); if(!u) return;
  const nm=u.name||u.username;
  if(rb){
    if(!(await uiConfirm(tr("确定重置「{n}」的密码？该用户的当前登录将失效，需使用临时密码重新登录。").replace("{n}",nm),{ok:tr("重置密码"),danger:true}))) return;
    rb.disabled=true;
    const res=await acctApi("/api/users/"+encodeURIComponent(u.id)+"/reset",{});
    if(!res.r.ok){ rb.disabled=false; uiAlert(acctErr(res)); return; }
    ACCT_TEMP={name:nm, temp:res.j.temp}; u.must_change=true;
    acctPaintUsers();   // 临时密码在表格上方那块，不跟表格滚，不用往回滚
    return;
  }
  const off=!u.disabled;
  if(off && !(await uiConfirm(tr("确定停用「{n}」？该用户将立即退出且无法登录，之后可重新启用。").replace("{n}",nm),{ok:tr("停用"),danger:true}))) return;
  ob.disabled=true;
  const res=await acctApi("/api/users/"+encodeURIComponent(u.id),{disabled:off});
  if(!res.r.ok){ ob.disabled=false; uiAlert(acctErr(res)); return; }
  u.disabled=off; acctPaintUsers();
});

