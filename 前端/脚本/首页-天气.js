/* ── 首页顶栏：巴淡岛实时天气（用户 2026-11-20）──────────────────────────
   数据：Open-Meteo（免费、不要账号和密钥、允许浏览器跨域直接调）。请求里只有工厂所在的
   巴淡岛经纬度，不带任何用户 / 记录数据。
   · 15 分钟刷一次，页面在后台（document.hidden）时不刷，切回来过期了再刷；
   · 上一次的结果存 localStorage，打开页面先显示它（标着更新时间），慢网下不空着；
   · 拿不到（断网 / 接口挂了）又没有缓存就整块不显示，不报错。
   图标是自己画的 SVG（太阳 / 月亮 / 云 / 雨 / 雷 / 雾），不外链图片。 */
const WX_URL="https://api.open-meteo.com/v1/forecast?latitude=1.0456&longitude=104.0305"+
  "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,precipitation_probability,uv_index,weather_code,wind_speed_10m,wind_direction_10m"+
  "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max&timezone=Asia%2FJakarta&forecast_days=1";
const WX_KEY="qc-wx", WX_TTL=15*60*1000;
let WX_TIMER=null, WX_BUSY=false;
/* WMO 天气代码 → [图标, 中文, 印尼语]；英语按中文名查 WX_EN */
const WX_EN={"晴":"Clear","晴间少云":"Mostly clear","多云":"Partly cloudy","阴":"Overcast","雾":"Fog","毛毛雨":"Drizzle",
  "小雨":"Light rain","中雨":"Moderate rain","大雨":"Heavy rain","雨夹雪":"Sleet","雷阵雨":"Thunderstorm"};
function wxKind(code, day){
  const c=+code;
  if(c===0) return [day?"sun":"moon","晴","Cerah"];
  if(c===1) return [day?"sun":"moon","晴间少云","Cerah berawan"];
  if(c===2) return [day?"suncloud":"mooncloud","多云","Berawan sebagian"];
  if(c===3) return ["cloud","阴","Mendung"];
  if(c===45||c===48) return ["fog","雾","Berkabut"];
  /* 雨按大小画 1 / 2 / 3 道雨滴（用户 2026-11-20） */
  if(c>=51&&c<=57) return ["rain1","毛毛雨","Gerimis"];
  if(c===61||c===80) return ["rain1","小雨","Hujan ringan"];
  if(c===63||c===81) return ["rain2","中雨","Hujan sedang"];
  if(c===65||c===82||c===66||c===67) return ["rain3","大雨","Hujan lebat"];
  if(c>=71&&c<=77||c===85||c===86) return ["rain2","雨夹雪","Hujan es"];
  if(c>=95) return ["storm","雷阵雨","Hujan petir"];
  return ["cloud","多云","Berawan"];
}
/* 照用户给的样子（Windows 天气那种）：饱满的云 + 后面露出一个橙色太阳。云用几个圆拼，
   上白下浅蓝的渐变，底下垫一层深一点的同形状当阴影，看着有厚度。
   颜色写 rgb()：构建里那道 id 检查会把 "#ffb020" 这种字面量当成 id 选择器。 */
let WX_SVG_N=0;
function wxSvg(kind){
  const u="wx"+(++WX_SVG_N);           /* 渐变 id 每张图各一份，同页两张图不会互相借 */
  const sunDisc=(cx,cy,r)=>'<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="url(#'+u+'s)"/>';
  const rays=(cx,cy,r1,r2)=>'<g stroke="rgb(255,170,30)" stroke-width="2.6" stroke-linecap="round">'+
    [0,45,90,135,180,225,270,315].map(a=>{ const t=a*Math.PI/180;
      return '<line x1="'+(cx+Math.cos(t)*r1).toFixed(1)+'" y1="'+(cy+Math.sin(t)*r1).toFixed(1)+
             '" x2="'+(cx+Math.cos(t)*r2).toFixed(1)+'" y2="'+(cy+Math.sin(t)*r2).toFixed(1)+'"/>'; }).join("")+'</g>';
  const moon=(dx,dy,s)=>'<path transform="translate('+dx+' '+dy+') scale('+s+')" d="M27 7a14 14 0 1 0 14 19A11 11 0 0 1 27 7z" fill="url(#'+u+'m)"/>';
  const puffs='<circle cx="15" cy="30" r="8"/><circle cx="25" cy="23" r="11"/><circle cx="36" cy="30" r="7"/><rect x="15" y="27" width="21" height="11"/>';
  const cloud=(dx,dy,s)=>'<g transform="translate('+dx+' '+dy+') scale('+s+')">'+
    '<g style="fill:var(--wx-sh,rgb(120,150,195));opacity:var(--wx-sho,.45)" transform="translate(0 1.6)">'+puffs+'</g>'+
    '<g fill="url(#'+u+'c)">'+puffs+'</g></g>';
  const drops=n=>'<g stroke="rgb(52,132,224)" stroke-width="2.8" stroke-linecap="round">'+
    ({1:[24],2:[20,28],3:[16,24,32]}[n]||[16,24,32]).map(x=>'<line x1="'+x+'" y1="41" x2="'+(x-2)+'" y2="46"/>').join("")+'</g>';
  const bolt='<path d="M25 36l-6 8h5l-2 6 8-10h-5l3-4z" fill="rgb(255,192,33)" stroke="rgb(214,140,0)" stroke-width=".9" stroke-linejoin="round"/>';
  const fog='<g stroke="rgb(150,172,205)" stroke-width="2.8" stroke-linecap="round"><line x1="7" y1="42" x2="35" y2="42"/><line x1="13" y1="47" x2="41" y2="47"/></g>';
  const defs='<defs><radialGradient id="'+u+'s" cx=".38" cy=".35" r=".75"><stop offset="0" stop-color="rgb(255,226,90)"/><stop offset="1" stop-color="rgb(255,140,20)"/></radialGradient>'+
    '<linearGradient id="'+u+'c" x1="0" y1="12" x2="0" y2="38" gradientUnits="userSpaceOnUse"><stop offset="0" style="stop-color:var(--wx-c1,rgb(255,255,255))"/><stop offset=".55" style="stop-color:var(--wx-c2,rgb(232,240,252))"/><stop offset="1" style="stop-color:var(--wx-c3,rgb(176,200,236))"/></linearGradient>'+
    '<linearGradient id="'+u+'m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="rgb(255,244,190)"/><stop offset="1" stop-color="rgb(240,190,60)"/></linearGradient></defs>';
  /* 每种图案在 50 高的框里**垂直居中**（中心 y≈25），顶栏里图标才跟旁边的温度数字在一条线上
     （用户 2026-11-20：原来只有云的那几种画得偏下，跟数字错开）。 */
  const up=(s,d)=>'<g transform="translate(0 '+d+')">'+s+'</g>';
  const body={
    sun:       rays(24,24,14,19)+sunDisc(24,24,11),
    moon:      moon(-6,2,1),
    suncloud:  sunDisc(31,16,11)+cloud(-2,4,1),
    mooncloud: moon(2,-4,.9)+cloud(-2,4,1),
    cloud:     cloud(-1,-2,1.05),
    rain1:     up(cloud(-1,-2,1)+drops(1),-3),
    rain2:     up(cloud(-1,-2,1)+drops(2),-3),
    rain3:     up(cloud(-1,-2,1)+drops(3),-3),
    storm:     up(cloud(-1,-2,1)+bolt,-3),
    fog:       up(cloud(-1,-3,1)+fog,-3)
  }[kind]||cloud(-1,-2,1.05);
  return '<svg viewBox="0 0 48 50" aria-hidden="true">'+defs+body+'</svg>';
}
function wxDir(deg){
  const zh=["北","东北","东","东南","南","西南","西","西北"], id=["U","TL","T","TG","S","BD","B","BL"];
  const i=Math.round(((+deg%360)+360)%360/45)%8;
  return L3(zh[i], id[i], ["N","NE","E","SE","S","SW","W","NW"][i]);
}
function wxPaint(w){
  const wrap=$("#hdwxw"); if(!wrap) return;
  if(!w || !w.current){ wrap.hidden=true; return; }
  const c=w.current, dly=w.daily||{};
  const [ic,zh,idn]=wxKind(c.weather_code, c.is_day!==0);
  const name=L3(zh,idn,WX_EN[zh]||idn), t=Math.round(c.temperature_2m);
  const svg=wxSvg(ic);
  $("#hdwxic").innerHTML=svg;
  $("#hdwxt").textContent=t+"℃";
  $("#hdwx").setAttribute("aria-label",L3("巴淡岛天气：","Cuaca Batam: ","Batam weather: ")+name+" "+t+"℃");
  const hi=(dly.temperature_2m_max||[])[0], lo=(dly.temperature_2m_min||[])[0];
  /* 降雨概率 / 紫外线只显示「现在」的值（current），不带「今天最高」，晚上紫外线也照样显示（0）
     ——用户 2026-11-20 定的。原来用的是 daily 最高值，晚上还显示紫外线 4。
     旧缓存里没有 current 这两项就不显示这两行（wxFetch 发现旧格式会马上重取）。 */
  const pp=c.precipitation_probability==null ? null : Math.round(c.precipitation_probability)+"%";
  const uv=c.uv_index==null ? null : Math.round(c.uv_index);
  /* 「更新于」写**数据本身的时间**（current.time），不是浏览器收到的时间：
     用户 2026-11-21 早上 8 点电脑上显示「更新于 08:18」却是夜间图标、紫外线 0（天亮前的数据），
     手机同时是毛毛雨。收到时间会骗人（睡眠前发出、醒来才处理完的请求），数据时间不会。 */
  const at=new Date(wxDataAt(w)), hm=String(at.getHours()).padStart(2,"0")+":"+String(at.getMinutes()).padStart(2,"0");
  const row=(k,v)=>v==null||v==="" ? "" : '<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>';
  $("#hdwxpop").innerHTML=
    '<div class="wh"><span class="ic">'+svg+'</span><div><b>'+t+'℃</b><span>'+esc(L3("巴淡岛 Batam · ","Batam · ","Batam · ")+name)+'</span></div></div>'+
    '<dl>'+
      row(L3("体感","Terasa seperti","Feels like"), Math.round(c.apparent_temperature)+"℃")+
      row(L3("湿度","Kelembapan","Humidity"), Math.round(c.relative_humidity_2m)+"%")+
      row(L3("风","Angin","Wind"), wxDir(c.wind_direction_10m)+" "+Math.round(c.wind_speed_10m)+" km/h")+
      (hi!=null&&lo!=null ? row(L3("今天","Hari ini","Today"), Math.round(lo)+"℃ ~ "+Math.round(hi)+"℃") : "")+
      (pp!=null ? row(L3("降雨概率","Peluang hujan","Chance of rain"), pp) : "")+
      (c.precipitation ? row(L3("当前降水","Curah hujan","Precipitation"), c.precipitation+" mm") : "")+
      /* BMKG 接下来 3 小时的预计降水量（/api/wx 才有），0 不显示；标签不写「3 小时」（用户 2026-11-30） */
      (c.precip_3h>0 ? row(L3("预计降水","Prakiraan hujan","Rain forecast"), c.precip_3h+" mm") : "")+
      (uv!=null ? row(L3("紫外线","Indeks UV","UV index"), uv) : "")+
    '</dl>'+
    '<div class="wf">'+esc(L3("更新于 ","Diperbarui ","Updated ")+hm)+
      (w.src ? '<br>'+esc(L3("来源：","Sumber: ","Source: ")+wxSrcText(w)) : esc(" · Open-Meteo"))+'</div>';
  wrap.hidden=false;
}
/* 详情底部的数据来源（用户 2026-11-30 换来源）：走服务器 /api/wx 时按它回的 src 照实写在第二行
   （「机场实测」= 巴淡岛杭纳丁机场 WIDD）；直接调 Open-Meteo 的（旧缓存 / 服务器不通时的后备）照旧一行 */
function wxSrcText(w){
  const s=w && w.src;
  if(!s) return "Open-Meteo";
  const name={ metar: L3("机场实测","Bandara Hang Nadim","Hang Nadim Airport"), bmkg:"BMKG", om:"Open-Meteo" };
  const out=[];
  [s.now, s.hilo, s.rain, s.extra].forEach(k=>{ if(k && name[k] && out.indexOf(name[k])<0) out.push(name[k]); });
  return out.join(" · ") || "Open-Meteo";
}
/* 数据本身对应的时刻（毫秒）。current.time 是巴淡岛当地时间、不带时区（"2026-11-21T08:15"），
   减去接口给的 utc_offset_seconds 换成绝对时间；旧缓存没有就退回收到时间 at */
function wxDataAt(w){
  if(w && w.dataAt) return w.dataAt;
  return (w && w.at) || Date.now();
}
const WX_STALE=45*60*1000;   /* 数据（不是收到时间）超过 45 分钟就算旧，接口本身 15 分钟一格 */
let WX_SEQ=0;
async function wxFetch(force){
  /* 上一个请求卡住超过 30 秒（比如电脑睡眠时发出的）不再挡着新的，直接作废它 */
  if(WX_BUSY && Date.now()-WX_BUSY < 30000) return;
  let cached=null;
  try{ cached=JSON.parse(localStorage.getItem(WX_KEY)||"null"); }catch(e){}
  /* 旧格式缓存（2026-11-20 之前存的，current 里没有降雨概率 / 紫外线）当过期，马上重取 */
  const oldShape=!(cached && cached.current && "precipitation_probability" in cached.current);
  const now=Date.now();
  /* 服务器那一轮有哪家没拉到（没有 Open-Meteo = 缺降雨概率 / 紫外线；今天最低最高不是 BMKG = BMKG 没拉到），
     3 分钟后就再问，不等 15 分钟（服务器那边也只缓存 2 分钟） */
  const part=cached && cached.src && (!cached.src.extra || cached.src.hilo!=="bmkg");
  const fresh=cached && !oldShape && now-(cached.at||0) < (part ? 3*60*1000 : WX_TTL) &&
    /* 收到不久、但数据本身已经旧了：隔 2 分钟再试一次（不每分钟狂刷） */
    !(now-wxDataAt(cached) > WX_STALE && now-(cached.at||0) > 2*60*1000);
  if(!force && fresh) return;
  const seq=++WX_SEQ;
  WX_BUSY=now;
  const ac=new AbortController(), to=setTimeout(()=>ac.abort(),20000);
  try{
    /* 先问自己的服务器（机场实测 + BMKG + Open-Meteo 合好的，见 qc-worker/src/weather.js）；
       服务器不通 / 还是老版本（没有这个接口）/ 三家都没拉到，退回原来直接调 Open-Meteo */
    let j=null;
    try{
      const r=await fetch("/api/wx",{signal:ac.signal, cache:"no-store", credentials:"same-origin"});
      if(r.ok){ j=await r.json(); if(!j || !j.current || !j.dataAt || !j.src) j=null; }
    }catch(e){ if(ac.signal.aborted) throw e; }
    if(!j){
      const r=await fetch(WX_URL,{signal:ac.signal, cache:"no-store", credentials:"omit", referrerPolicy:"no-referrer"});
      if(!r.ok) throw new Error("wx "+r.status);
      j=await r.json();
      if(!j || !j.current) throw new Error("wx shape");
    }
    if(seq!==WX_SEQ) return;   /* 已经有更新的请求发出去了，这个结果不要 */
    const t=Date.parse(String(j.current.time||"")+":00Z");
    const dataAt=j.dataAt || (isNaN(t) ? Date.now() : t-(+j.utc_offset_seconds||0)*1000);
    /* 新拿到的比手上的还旧（乱序 / 节点数据没更新），不覆盖 */
    /* 只跟同一来源比：机场半小时一份，Open-Meteo 是 15 分钟一格的「现在」，换来源那一下机场的时间常常更早，
       跨来源比会一直卡在旧来源上 */
    const srcOf=x=>((x && x.src)||{}).now||"om";
    if(cached && cached.dataAt && dataAt < cached.dataAt && !oldShape && srcOf(cached)===srcOf(j)) return;
    const w={at:Date.now(), dataAt, current:j.current, daily:j.daily, src:j.src||null};
    try{ localStorage.setItem(WX_KEY, JSON.stringify(w)); }catch(e){}
    wxPaint(w);
  }catch(e){ /* 断网 / 接口不通：留着上一次的，没有就不显示 */ }
  finally{ clearTimeout(to); if(seq===WX_SEQ) WX_BUSY=false; }
}
function wxInit(){
  if(!$("#hdwxw")) return;
  let cached=null;
  try{ cached=JSON.parse(localStorage.getItem(WX_KEY)||"null"); }catch(e){}
  /* 缓存超过 6 小时就不拿出来显示了，免得早上看到昨晚的天气 */
  if(cached && Date.now()-wxDataAt(cached) < 6*3600*1000) wxPaint(cached);
  wxFetch(false);
  clearInterval(WX_TIMER);
  WX_TIMER=setInterval(()=>{ if(!document.hidden) wxFetch(false); }, 60*1000);
  document.addEventListener("visibilitychange",()=>{ if(!document.hidden) wxFetch(false); });
  /* 触屏没有悬停：点一下开 / 关详情，点别处关 */
  $("#hdwx").addEventListener("click",e=>{ e.stopPropagation(); $("#hdwxw").classList.toggle("open"); });
  document.addEventListener("click",e=>{ if(!e.target.closest("#hdwxw")) $("#hdwxw").classList.remove("open"); });
}
