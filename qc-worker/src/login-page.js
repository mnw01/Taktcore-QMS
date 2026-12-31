/* 没登录时看到的两张页面：登录页（GATE）和隐私说明（PRIVACY），以及换域名用的新旧地址、登录页图片的取用。
   图片本身在 login-art.js。这里只有页面，登录接口在 accounts.js / google-login.js。 */

import { LOGIN_ART } from "./login-art.js";

/* ── passcode gate page ──────────────────────────────────────────────── */

/* 公司标志（房子 + 叶子，96px PNG），跟前端源文件里的 CO_MARK 是同一张（test.mjs 校验两边一致）。
   登录卡片上的图和浏览器标签页图标都用它（用户 2026-11-20：标签页图标换成公司 logo）。 */
const CO_MARK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAOgElEQVR4Ae3BeWycdXoH8O/ze38znnvGdhLHR3w7du5N4oQjDrkcKkrKuYBYAiwLpSqsVPeQVVnqHyutVPWvtqpEtatlKZTNbhMIJGHXMQTI0S3COckmIaePGd9jjz2253hn3vd9ymYbNTS2GXtm7KHy50Pjg+2YNzmBeVMSmDclgXlTEpg3JYF5UxKYNyWBeVMSmDclgXlTEsgwjMwikTFUNXr6xEcjI4E1G7cUFpciM0hkAGZWVfWjd//t3IkWXdfaL53f9cyfllTUIAMIZABd047sf/PsiRZd1wD4fVcPvPFPvs4OZsw5gbkWj8cP7/v52eOHDV0zZ1nceYXMPDzQs/+nf+9rv4K5JjB3mDkajR7e9/qZ482GoZuzLNufeOnZv/hR8dJVAEb8vQfeeq39+peYUwJzR4vHjux/8+yxw4aum7Ms9U+9fNd99y9YuOjRF/9qSdVKZh7qbvv1np95O9qYGXNEaWpswFyIxdSP3n3zzPFmw9CzLLadT/3Z+k3bhRAAWW32kprVvb720cBAODjUee1iQfkylzubiDDrlKbGBsy6SDh0ZP9bZ443G7pusdl3Pvny2nu3KkLBLVarrXjpyv4eb3CoPzIe7LxyPr90qTs7l4gwu5SmxgbMrkg49PGBX5w53mzousXu3Pro8+s2bZeKxO2IbHZHYXnNQG9XcKg/Ehrr6fItKix1Z+cQEWaR0tTYgFkUjUY+PbjnzLHfGLputTu3PvJcbV29lBITsTuc+aVVfT3esYA/NOL3tV9bXFLp9uQQEWaL0tTYgNkSjYSPvP/22WPNuqZZ7c7tj79QW7dDSonJ2R3OJZXL/b2+4NBAeHTYe+1iQVmNy5NDRJgVSlNjA2ZFJBw61vze6U8O6rpmc7i2Pvrcunu3S2nClIjIZncUlFcP9nUHB/si46PdXd5FReVuTzYRIf2UpsYGpF80Ej52+P1TR/brumZzuLY8/Oz6uh1SmpAAIrI7XHklFf6+7tHAQGjY39PlzSsscWcvIEK6KU2NDUgvjqmxj97fc/qT93VNszpcWx95tnbzTiklpsPpdBeV1/h7u4KDA6ERv/fqhaLKFU63h4iQTgJpFovFPtr/5tnjzbqmWe3OrQ8/u+6e7YqiYPoWLMr/4+/9+ZKlK4koMNBz4K3XfJ3tSDOlqbEBaaOq0U8/eOf0pwcNXbPanVseea62bofJZMaMEJHd4Swoq/b3dQeH+kPBQV9HW35xuTs7F2mjNDU2ID20eOyT3xxo/fA/2DCyrPZtjz2/YfNOKSWS43C6CsurB3p8waH+cHDI2369oLzG5fYQ0kIgPTQtfnjfGydbfmXoutli3fb4C+s31SuKglRYsCj/T57/YUHFcgBD3W3v/fQfenydSA+lqbEBqaaq0U8O7T396QeGoZkt1h3ffbG2boeUEilCRDabo6R6VZ+vfTQwEAmN+dqu5ReXubNzkWoCqaaq6tHDB08eec8wNGnK2vHESxs271SERKotWJj34HM/LKpcDma/79rBt3/S7etkpJhASmma9vGhva3Nv9S1uDSZdzz50obN9UIIENIhL6/g0Rf/enFZNYBB37X33vjn3i4vwEgdpamxASkSj8U+PrDn1CcHDF0zW6w7n3p5Q129EALpZLXZy5ev6/W2jQYGwsFAZ9vVgrJqlzsbKaI0NTYgFaLRyNHmgyePvKfHYxarfft3f7Chrl4IAghpZrXZ8itq/N3eYGAgHBzydbQXlFY53R4iQtKUpsYGJC0WU4+1HGpt2avHVYvNse3xF2rr6hVFAQizwuFwLS5d2t/VOTbsDwUHuzrbC0qrXG4PiJAcpamxAcmJqerRlgOtLfv0uGq1O7c++vyGzTsVRcHscjrdRZUren3tY8ODoRG/r6M9v6TS5fYQEZKgNDU2IAmRSPjY4YMnP3xHi0WtdueWR56rrauXUmIu2OyOgvJqf1/X6FB/KDjY7evML650uT1EhJlSmhobMFOqGj3x4QetH+7TYlGrw7Vp19Mb77tfShPmCBE5ne5FSyr8fd2jQwOhEX9Ptze/pNLl8oAIM6I0NTZgJjimxo63HPr88F4tHrU6XFse3r3xvj+S0oSEGYbh7+8ZGewfGwmMjQTGRkfNWRbDMPp7fKPDg2MjgbGRQCQSsTucRISEuVyexaVV/t6u0YB/PDDQ5e1YXFzpcnuICNMnMSMxVT3acqi1ZZ8Wj1rszvseemb9pnopJaYjFlMP73296+oFgAESJvMTr/5dlsXyy3/5UTwcBhjAgsKyH/zNjxVpIiIkbHF+0a5nXvngF695r5wfaP/y0Nv/+tDzrxYWlRARpklg+mIx9WjLodaWvVosYnW4Nu16ev2mepPJhOli1qLhuBqNqdF4LKqOj+qGLoUCTYvHojE1GlOjsfAYpo+IFuYV3P/kS4VVK0nQQOflg//+Wre3A9MnME3xWOxo84HWlr1aLGq1O7c8vPuerQ+YzWbMFIMB8FfAuIkBZkaSCIVLSh94+uXi6tVENND+5YG3Xuvp8mGaBKbDMIxPmt//vGWvFotabI7ND+2urdsppUQyGMyMW3RDJxAAvgnJKSwq3bX71aKqlUTk915+9/V/7O3xYTqUpsYGJEbX9Y9//V7r4V/pWsxic2x77PvrN+0wmUyYKWbubL/GEHZ3rt2dm724qOY7G7PMWb6OG1lWp92da3fn5hVXLFuzQQiFiDAjNrtjcenSvu6O8eHB8OiQt/16UcUyp8uNxEgkhplDofFTH72ja7Esi63uod21dfWKoiAJ0mR68KmXmA3ckpWVxcD3Xvlb3CKEUKSJiDBTRFRQWPzg7lcO7/mJ98r5Qe+1y+c+LywqZmYkQCJxzIYeJ6LsJZV1Ox5E0nRdv3Tu5MhgL24SQll99xYhlC9af6vHwrjJ7nSv37RdShOSU1hYUrvz0c4r5wkAG0iYxDQxszArX9F1HcnR4rEvTjR7r11gZvo9UVC5zOVwtbbsDY+NMDOAhflL1t+7jZmJCMlgNpusBAJAREiYwEwQUoTZYGYAzGwYOm5iNpgZNzEzpoH/AEAspg4NDsTjcSRH4v8Rw2BN08ZDYz5fR1dfu2bEd9TtMplMSIJEZiAi3EIAETEzACLCN2FmVVV9XR3dfZ1DowNjkWH8Hrlt2cwGkiMxd6TJXLN+86IllSB8xZxl8WTnmk3m72x+QFUjuCln4WISgogwEWYOh0Od3htXOy8GQwGGgf/FalzVNA3JkZg7UspN9btwG2YGcP9ju3EbZsZEotFIe+f1Kx2/GwkNgRnpITGnmBl3YGZMSdO03t6uc1dah0b7wYx0kvhWYcbw8NCFK2d8fW1xQ0X6SXx7xONxr/fG+aung+EAEiClVISC5Eh8S4TDoYtXzl7tvBjXVSRGCqlIieRIZDxmDgZHTp/7r65AO7OBhCmKVBQFyZHIbMw8PDz02emjg6N9DAMTkWQiIeK6iq+zm12KoiA5ApltJBj4/MwJ/2gvw8BEzNJSvHApscAdHA6nlBLJEchg4XDo9LnP+oM+gDERu8W1puou/1hPzIjga4ggPK5sIoHkCGQqXde/uHiqO9CBSbgtuRtWbO7suT4WGcYdTIo5x7MQSRPISMxGZ+eNtq7LzAYm4rEuvLd2u6+7fSDYjYk4rW6H04mkCWSkSCRy/vLJuBHDRHLt+XUb6zu729r6L2NChEW5BWZzFpImkHmYua3tWjAawERyrHn3bNg6ONh/ueMcgzERi2Itzi8VQiBpEpknEglf77rEzPg/iGxm+92194XHx89dbjVYxyQ8rtzchXlIBYHM093jHQkN4g5Z0nLPmm0maTp16T+j+jgmoSimqtLlZrMZqSCQYZi5s+s67mASWWuX3r0gd9FnZ46NhkcwuTxPQWF+CVJEIMOMj40OjwfwdURUU7qmrGzp+S/P+Ed7AcYkLGbbqur1FosFKSKQYUaCw2F1DLchUGFuWXXViu4e742uL5kNTEIRsrp4zaJF+UgdgQwzPBJgYtzGafOsXXGXqqpfXGmNaSomQ5SXU7SseqWiKEgdgUxCRCPBITDjFinMqyrWudzuS1fPBkNDAGMSee7Cu9beZ7FYkVISmYXGIkHcpmDBkpLSKp+vw9ffhknRQmf+xjWb3S4PUk0iozBHYxGAAAZgt7hWVq/XtPjFG2djuopJ5LkL71m/xe3JQRpIZBKddT2uE4EZgpTKouW5uQsvXf4iMObHRBQylRZUrFt1r93uQHpIZBJDN8D4gxz7oqrK5aHQ+A3vZWYDd7Cbncsq1lZXrTCZTEgbiUyiaxpuEqRUlSyz22wXLp4LRgL4OoVk/oLi1cs2LMhZIBQF6SSRSXRDx01uR3ZpWVUkEmnvucps4H8QwC57Tk3p6orSpVkWC9JPIvMQqKJwuTkrq7PDOzzuxy12k7OqbEVV+TK73YHZIpF5rCZXaUkFDKOjp42ZATgs7rL8pZUVy5xOlxACs0gi8xQXlDsczrGx0cDIgMPiLi+oqayocTpdRIRZJzETDICZiQipZsCoLK0GOBwaX7pkVVlZpcPpZGYkhzFDEjPA4JuQasy8wJ3n8eQAlLc4P29xAQBmxjcx2CAQvgFj+iSmL9jT9cGenzCzEAKpQ0IUVq0uKiyTUjIzQEiAYfDlS2fbfndKEQKT0w1jeNDPzETEzEiYRMKISAgBIDQ80PrxQaQcI/vC6e//5Y+ZDYCQGDUaObL358O9XgbjmxABYCKBhEkkzGq3L9+49dLp3xqsg5FiBEGifPlal9vDDCIkyGQyFZRVj40MMjO+EcHlzq1cWcvMSAyND7YjMQyOqbG+/m5NiyMNpDTlLy40m7MwTZFwqH+gTzc0JMDjyc3JziUiJEYiYQTKMptLisuJCGnAzGDG9Flt9rLSChAhAcyM6ZCYFiIAzIw0IcKMMABmpIHAvCkJzJuSwLwpCcybksC8KQnMm5LAvCkJzJvSfwP2m2kBBzcwtAAAAABJRU5ErkJggg==";

/* 浏览器标签页图标：CO_MARK 削圆角的那张，跟前端源文件里的 CO_ICON 同一张（test.mjs 校验） */
const CO_ICON = "data:image/png;base64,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";

/* ── 换域名（用户 2026-12-20：买了 prestova.app，系统换到这个根域名上，不带 qc.）──────────────
   旧地址 qc.prestova.workers.dev 不关（wrangler.toml 里 workers_dev = true）：
     · 接口在旧地址照常能用 —— 各台设备本机没上传的记录要从旧地址传上来（浏览器的本机数据按网址隔离，
       新地址读不到旧地址存的东西）；画图服务的配置文件里写的也还是旧地址。
     · 页面在旧地址打开时：本机没有待上传的记录 → 跳到新地址；有 → 留在旧地址，传完再跳。
       已登录的走应用里的 moveMaybe（前端源文件），没登录的走登录页脚本（这一页，body 的 data-move）。
     · 跳之前先问一下新地址的 /api/health：新地址还没通（自定义域名没建好、证书没签好）就不跳，
       大家照常在旧地址用。
     · 跳的时候把语言、深浅色这几个本机设置带过去（地址 # 后面的 qcmv=，新地址读完就从地址栏抹掉）。
   前端源文件里有同样的 MOVE_FROM / MOVE_TO，test.mjs 核对两边一致。 */
export const MOVE_FROM = "qc.prestova.workers.dev";
export const MOVE_TO = "https://prestova.app";

/* 「Continue with Google」按钮：Google 官方的四色 G */
const GOOGLE_BTN = `<a class="gbtn" href="/api/oauth/google/start"><svg viewBox="0 0 48 48" aria-hidden="true">` +
  `<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>` +
  `<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>` +
  `<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>` +
  `<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>` +
  `</svg>Continue with Google</a>`;

export const GATE = `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Prestova · Quality Management System</title>
<meta name="apple-mobile-web-app-title" content="Prestova QMS">
<link rel="icon" type="image/png" href="${CO_ICON}"><link rel="apple-touch-icon" href="${CO_MARK}">
<script>
/* 从旧地址跳过来的：把带过来的几项本机设置存下，再把它从地址栏抹掉（见 worker.js「换域名」）。
   只认这几个键、只认这几个值，别的一律不存 —— 谁都能拼一个这样的链接。 */
try{ if(location.hash.indexOf("#qcmv=")===0){
  const o=JSON.parse(decodeURIComponent(location.hash.slice(6)))||{};
  const OK={"qc-lang":["zh","id","en"],"qc-gate-lang":["en","zh","id"],"qc-theme":["light","dark"],"qc-side-mini":["0","1"]};
  Object.keys(OK).forEach(k=>{ if(OK[k].indexOf(o[k])>=0) localStorage.setItem(k,o[k]); });
  history.replaceState(null,"",location.pathname+location.search);
} }catch(e){}
/* 跟主应用同一个开关（localStorage qc-theme，同源所以读得到），默认浅色 */
try{document.documentElement.setAttribute("data-theme",localStorage.getItem("qc-theme")==="dark"?"dark":"light")}catch(e){}
</script>
<style>
/* 2026-10-07 跟主应用新界面对齐：内容区的格子底、白卡片、公司 logo；
   深色是 Claude 面板那套暖灰。这一页是 worker 独立发的一段 HTML，拿不到主应用的
   样式表，所以值写一遍 —— 改这里的时候记得跟前端源文件里「界面风格：照 Cloudflare
   控制台」那段 token 一起改。按钮 2026-12-27 由蓝改成素色：浅色跟主应用一样深灰，
   深色时它和「使用 Google 继续」那条用同一个浅灰 #f2f2f2（用户要两条一样；Google 品牌规范只准白 / #131314 / #f2f2f2 三种底，所以不用主应用的米灰）。
   字体：主应用内联了 Inter，这一页没有（48KB 不值得为一个登录框带上），
   用系统无衬线，Windows 上是 Segoe UI，观感接近。 */
:root{
  color-scheme:light;
  --canvas:#fbfbfb; --grid:rgba(15,23,41,.055);
  --card:#ffffff; --card-line:rgba(10,10,10,.1);
  --ink:#18181b; --ink-2:#525252; --ink-3:#737373;
  --field:#ffffff; --field-line:rgba(10,10,10,.14);
  --accent:#005FB8; --accent-fill:#262624; --accent-on:#ffffff; --accent-hv:1.1; --no:#b0342a;
  --sh:0 1px 2px rgba(0,0,0,.05);
}
:root[data-theme="dark"]{
  color-scheme:dark;
  --canvas:#262624; --grid:rgba(235,225,205,.05);
  --card:#30302e; --card-line:#3e3d39;
  --ink:#e3e1d9; --ink-2:#bcbab1; --ink-3:#8e8c85;
  --field:#262624; --field-line:#4a4844;
  --accent:#4CC2FF; --accent-fill:#f2f2f2; --accent-on:#1f1f1f; --accent-hv:.95; --no:#e08c82;
  --sh:none;
}
*{box-sizing:border-box}
/* 2026-11-21 改版（用户：「登录页面重新设计一下，去看看其他大型网站是怎么做的」）。
   照 GitHub / Microsoft / Atlassian / Cloudflare 这类登录页的共同做法：
     · 电脑上左右分栏：左边品牌区（公司标志、系统名、各检验板块），右边一栏表单；
     · 一次只做一件事：主页面就是「登录」，注册、口令登录是下面的文字链接，不再是三个切换栏；
     · 第三方登录（Google）放最上面，下面一条「or」分隔线再是用户名密码；
     · 字号跟原来一样（用户：「字体大小不变」），只有每一页的大标题是新加的。
   手机上左边那栏收成表单上方的一行标志 + 公司名。 */
/* 品牌区配色：深墨蓝底 + 公司标志的米色（不随浅色 / 深色主题变 —— 它本来就是深底）。
   用户嫌第一版「太土」（蓝渐变 + 格子 + 板块清单），这一版走高端家居品牌的路子：
   衬线大标题、米色斜体、一张床垫剖面图（像工艺单上的结构示意，逐层细线标注）。 */
:root{ --main:#ffffff;
  --b-bg:#e8ecf1; --b-bg-2:#f8fafc; --b-ink:#14233a; --b-ink-2:rgba(20,35,58,.66);
  --b-sand:#8c6a36; --b-sand-2:#b39567; --b-line:rgba(20,35,58,.12); --b-sh:.16; --b-grid:rgba(20,35,58,.06) }
/* 深色：左边用暖调炭灰，比右边那块（应用原来的 #262624）深一档，同一个色调 */
:root[data-theme="dark"]{ --main:#262624;
  --b-bg:#1b1b19; --b-bg-2:#2f2e2b; --b-ink:#ece8df; --b-ink-2:rgba(236,232,223,.62);
  --b-sand:#dcc59b; --b-sand-2:#c9b48c; --b-line:rgba(220,197,155,.16); --b-sh:.42; --b-grid:rgba(255,255,255,.045) }
body{margin:0;min-height:100vh;background:var(--main);color:var(--ink);font-size:14px;letter-spacing:-.01em;
     font-family:"Segoe UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB",system-ui,-apple-system,sans-serif}
.shell{min-height:100vh;display:grid;grid-template-columns:minmax(400px,44%) 1fr}

/* ── 左：品牌区 ── */
.brand{position:relative;overflow:hidden;display:flex;flex-direction:column;gap:40px;
  padding:44px 52px 32px;color:var(--b-ink);
  background:radial-gradient(900px 620px at 0% 0%,var(--b-bg-2) 0%,transparent 62%),
             radial-gradient(700px 520px at 100% 100%,rgba(227,207,168,.07) 0%,transparent 60%),var(--b-bg)}
/* 格子底（用户 2026-11-21「像这样加个底格子」）：16px 方格细线（跟系统里的格子一样大），从上往下淡出 */
.brand::before{content:"";position:absolute;inset:0;pointer-events:none;
  background-image:linear-gradient(to right,var(--b-grid) 1px,transparent 1px),linear-gradient(to bottom,var(--b-grid) 1px,transparent 1px);
  background-size:16px 16px;-webkit-mask-image:linear-gradient(to bottom,#000 30%,transparent);mask-image:linear-gradient(to bottom,#000 30%,transparent)}
.brand > *{position:relative}
.b-top{display:flex;align-items:center;gap:14px}
.logo{flex:0 0 52px;width:52px;height:52px;border-radius:12px;box-shadow:0 0 0 1px var(--b-line)}
.b-co{display:block;font-size:15px;font-weight:600;line-height:1.3;letter-spacing:.01em}
.b-mid{margin-top:auto;max-width:31em}
.b-eyebrow{display:flex;align-items:center;gap:12px;margin:0 0 22px;font-size:11px;font-weight:600;
  letter-spacing:.22em;text-transform:uppercase;color:var(--b-sand)}
.b-eyebrow::before{content:"";width:28px;height:1px;background:var(--b-sand)}
.b-claim{margin:0 0 22px;font-family:Georgia,"Times New Roman","Noto Serif","Songti SC",serif;font-size:44px;
  font-weight:400;line-height:1.08;letter-spacing:-.015em}
.b-claim em{display:block;font-style:italic;color:var(--b-sand)}
.b-lede{margin:0;font-size:14.5px;line-height:1.65;color:var(--b-ink-2);max-width:27em}
/* 床垫剖面图：每层颜色、弹簧袋、海绵气孔都画在 SVG 里，标注线和字用米色 */
.b-art{margin:0 0 auto;max-width:540px}
.b-art svg{display:block;width:100%;height:auto}
/* 产品图（用户 2026-11-21 给的床垫分层图，去掉了标志，切成 7 层）：图片都到齐后，各层从压在一起
   慢慢拉开到原图的位置（--d 是合拢时每层要往下挪多少）。系统设了减少动态效果就直接显示原图 */
.b-art .ly{transform-box:view-box}
.b-art:not(.go) .ly{opacity:0}
.b-art.go .ly{animation:lyRise 1.5s cubic-bezier(.22,.8,.2,1) .1s both}
@keyframes lyRise{from{transform:translateY(var(--d))}}
@media (prefers-reduced-motion:reduce){ .b-art .ly{animation:none} }
.b-bot{display:flex;justify-content:space-between;gap:16px;padding-top:18px;border-top:1px solid var(--b-line);
  font-size:12px;color:var(--b-ink-2)}
.b-bot p{margin:0}
.b-bot a{color:var(--b-sand);text-decoration:none}
.b-bot a:hover{text-decoration:underline}
.m-copy a{color:inherit}

/* ── 右：表单 ── */
.main{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:40px 24px}
.box{width:min(380px,100%)}
.m-head{display:none}
h2{margin:0 0 6px;font-size:22px;font-weight:600;letter-spacing:-.02em;line-height:1.3}
.sub2{margin:0 0 24px;font-size:13.5px;color:var(--ink-3);line-height:1.5}
label{display:block;font-size:13px;font-weight:500;color:var(--ink-2);margin-bottom:6px}
input,select{width:100%;height:40px;padding:0 12px;font-size:16px;border:1px solid var(--field-line);
  border-radius:8px;background:var(--field);color:var(--ink);font-family:inherit}
select{margin-bottom:16px}
input:focus,select:focus{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);
  outline-offset:1px;border-color:var(--accent)}
button{width:100%;height:40px;margin-top:20px;font-size:14px;font-weight:600;color:var(--accent-on);
       background:var(--accent-fill);border:1px solid var(--accent-fill);border-radius:8px;cursor:pointer;font-family:inherit}
button:hover:not(:disabled){filter:brightness(var(--accent-hv))}
button:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);outline-offset:2px}
button:disabled{opacity:.6;cursor:default}
.err{margin-top:10px;font-size:13px;color:var(--no);min-height:1.2em}
.err:empty{margin:0;min-height:0}
.f + .f{margin-top:14px}
.hint{margin:6px 0 0;font-size:12px;color:var(--ink-3);line-height:1.45}
.lead{margin:0 0 20px;font-size:13.5px;color:var(--ink-2);line-height:1.5}
/* 表单下面那几行：「还没有账号？注册」这种 */
.foot{margin-top:22px;padding-top:18px;border-top:1px solid var(--card-line);display:grid;gap:8px;
  font-size:13px;color:var(--ink-3);line-height:1.5}
.lnk{display:inline;width:auto;height:auto;margin:0;padding:0;background:none;border:0;border-radius:3px;
  color:var(--accent-fill);font-size:inherit;font-weight:600;cursor:pointer}
.lnk:hover:not(:disabled){filter:none;text-decoration:underline}
[hidden]{display:none!important}
.copy{margin:0;font-size:12px;color:var(--ink-3);text-align:center}
.m-copy{display:none;margin-top:28px}
/* 用 Google 登录：彩色 G，浅色主题白底、深色主题浅灰底（都是 Google 品牌规范里的样子）。
   服务端没配好 Google 时 body 的 data-google 是空的，整块藏起来。 */
body:not([data-google="1"]) .gwrap{display:none}
.gbtn{display:flex;align-items:center;justify-content:center;gap:10px;height:40px;border-radius:8px;
  border:1px solid #dadce0;background:#fff;color:#1f1f1f;font-size:14px;font-weight:500;text-decoration:none}
.gbtn:hover{background:#f7f8f8}
:root[data-theme="dark"] .gbtn{background:var(--accent-fill);border-color:var(--accent-fill)}
:root[data-theme="dark"] .gbtn:hover{filter:brightness(var(--accent-hv))}
.gbtn:focus-visible{outline:2px solid color-mix(in srgb,var(--accent) 45%,transparent);outline-offset:2px}
.gbtn svg{width:18px;height:18px;flex:0 0 18px}
.or{display:flex;align-items:center;gap:12px;margin:18px 0 16px;font-size:12px;color:var(--ink-3)}
.or::before,.or::after{content:"";flex:1;height:1px;background:var(--card-line)}
.who{font-weight:600;color:var(--ink)}
/* 右上角语言：地球 + 当前语言 + 小箭头，点开一个小菜单（各语言用它自己的文字写）。
   用户嫌上一版 EN / 中文 / ID 分段按钮不好看，改成大网站常见的这种。 */
.main{position:relative}
.lang{position:absolute;top:16px;right:18px;z-index:3}
.lang-btn{display:flex;align-items:center;gap:7px;width:auto;height:32px;margin:0;padding:0 10px;border:0;border-radius:8px;
  background:transparent;color:var(--ink-2);font-size:13px;font-weight:500}
.lang-btn:hover:not(:disabled){filter:none;color:var(--ink);background:color-mix(in srgb,var(--ink) 6%,transparent)}
.lang-btn svg{width:16px;height:16px;flex:0 0 16px}
.lang-btn .chev{width:11px;height:11px;flex-basis:11px;opacity:.7;transition:transform .15s}
.lang-btn[aria-expanded="true"] .chev{transform:rotate(180deg)}
.lang-menu{position:absolute;top:38px;right:0;min-width:190px;padding:5px;border-radius:10px;background:var(--card);
  border:1px solid var(--card-line);box-shadow:0 12px 32px -10px rgba(0,0,0,.28)}
.lang-menu button{display:flex;align-items:center;justify-content:space-between;width:100%;height:34px;margin:0;padding:0 12px;
  border:0;border-radius:7px;background:transparent;color:var(--ink);font-size:13.5px;font-weight:500;text-align:left}
.lang-menu button:hover:not(:disabled){filter:none;background:color-mix(in srgb,var(--ink) 6%,transparent)}
.lang-menu button[aria-checked="true"]{font-weight:600}
.lang-menu button[aria-checked="true"]::after{content:"";width:14px;height:14px;background:var(--accent);
  -webkit-mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 14 14%27%3E%3Cpath d=%27M3 7.5l2.6 2.6L11 4.6%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/14px no-repeat;
  mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 14 14%27%3E%3Cpath d=%27M3 7.5l2.6 2.6L11 4.6%27 fill=%27none%27 stroke=%27%23000%27 stroke-width=%271.8%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/14px no-repeat}

/* 右边表单不再居中，靠左、离中线留 clamp(48px,6vw,112px)（用户 2026-11-21「中间空太多了」）。
   左边内容曾经一起往中线靠，用户又要回原位（靠左），只保留右边这一半。只管电脑（≥901）。 */
@media (min-width:901px){
  .main{align-items:flex-start;padding-left:clamp(48px,6vw,112px)}
}
/* 左右之间一条细线（浅色时左右都是浅底，靠它分开） */
.brand{box-shadow:inset -1px 0 0 var(--b-line)}
.b-art .sh{opacity:var(--b-sh)}

/* 电脑上整页固定一屏（用户：「一页展示完」）：页面本身不滚，左边产品图按剩下的高度缩放，
   标题和间距跟着屏幕高度收；右边表单太长（注册）时只在右边那一栏里滚。
   屏幕矮到 560 以下就不锁了，照常整页滚，免得内容被裁掉。 */
@media (min-width:901px) and (min-height:560px){
  body{overflow:hidden}
  .shell{height:100vh;height:100dvh;min-height:0}
  .brand{gap:clamp(14px,3vh,36px);padding:clamp(22px,4.5vh,44px) 52px clamp(16px,3vh,30px)}
  .b-mid{margin-top:0}
  .b-eyebrow{margin-bottom:clamp(10px,2vh,22px)}
  .b-claim{font-size:clamp(28px,4.8vh,44px);margin-bottom:clamp(10px,2vh,22px)}
  /* 左右各占一半、床垫在左栏里左右留得一样宽（用户 2026-12-08「就不能一直保持床垫左边像右边一样宽？中线向右移一点」）：
     原来笔记本上左栏 44%、图封顶 540 宽贴左边，右侧空得比左侧多；大屏上图封顶 860 后也偏左。
     现在图框占满左栏（扣掉左右边距），床垫按可用高度缩放、在框里居中；框到 860 宽封顶后整个框居中。 */
  .shell{grid-template-columns:50% 1fr}
  .b-art{flex:1 1 0;min-height:0;margin:0;display:flex;width:100%;max-width:860px;align-self:center}
  .b-art svg{width:100%;height:100%}
  /* 居中用 margin:auto 而不用 justify-content:center —— 表单比一屏高时上面不会被裁到滚不上去 */
  .main{overflow-y:auto;justify-content:flex-start}
  .box{margin-block:auto}
}

/* 大屏（27 寸 1920×1080 这类，用户 2026-12-08「27寸的屏幕登陆页感觉没有16寸的那么协调」）：
   原来产品图封顶 540×440、表单 380 宽，屏幕一大全缩在左上角和中间，四周大片空白。
   字号不动（用户定过「字号不能放大，只能拉宽」），只放开图、拉宽表单、按屏宽加边距：
   表单 440 宽，离中线的距离跟着屏宽走；左边距放宽。
   不在 1600 一下跳过去（用户 2026-12-08 同意改成平滑过渡）：1600 宽时每一项都正好等于笔记本那一档的值，
   往上按屏宽直线变大，到 1920 宽时到达大屏的值，再往上照大屏的算法。下面每个式子在 1600 / 1920 两头都对得上
   （左栏一半宽、产品图怎么放，现在所有电脑屏幕都一样，写在上面那段里）：
     左边距 52 → 4.2vw（80.6） ：8.95vw - 91.2px
     表单左距 6vw（96）→ 9vw   ：24vw - 288px
     表单宽 380 → 440          ：18.75vw + 80px */
@media (min-width:1600px) and (min-height:560px){
  .brand{padding-left:min(calc(8.95vw - 91.2px),4.2vw,108px);padding-right:min(calc(8.95vw - 91.2px),4.2vw,108px)}
  .main{padding-left:min(calc(24vw - 288px),9vw,240px)}
  .box{width:min(clamp(380px,calc(18.75vw + 80px),440px),100%)}
}

/* 平板 / 手机：不分栏，品牌区收成表单上方一行 */
@media (max-width:900px){
  .shell{grid-template-columns:1fr}
  .brand{display:none}
  /* 整块竖直居中，再整体往下压一点：上边距大、下边距小，看起来偏下（原来贴顶，用户 2026-11-21：
     「手机登录页面太靠上了」，居中后又说「还要往下，要看起来偏下」）。
     内容比屏幕高时（注册表单）min-height 跟着撑开，不会被裁 */
  .main{justify-content:center;min-height:100vh;min-height:100dvh;padding:88px 20px 20px}
  .m-head{display:flex;align-items:center;gap:12px;width:min(380px,100%);margin:0 0 28px}
  .m-head .logo{flex-basis:40px;width:40px;height:40px;border-radius:10px;box-shadow:0 0 0 1px var(--card-line)}
  .m-head b{display:block;font-size:14px;font-weight:600;line-height:1.3}
  .m-head span{display:block;font-size:12px;color:var(--ink-3)}
  .m-copy{display:block}
  /* 手机：语言切换放到表单下面、版权行上面居中（放顶上会贴着公司名，用户 2026-11-21 嫌挤），
     菜单往上弹 */
  .m-head{order:0} .box{order:1} .lang{order:2} .m-copy{order:3}
  .lang{position:relative;top:auto;right:auto;align-self:center;margin:26px 0 0}
  .lang-menu{top:auto;bottom:38px;right:auto;left:50%;transform:translateX(-50%)}
  .m-copy{margin-top:14px}
}
</style></head><body data-google="" data-move="">
<div class="shell">
  <aside class="brand">
    <div class="b-top">
      <img class="logo" alt="Prestova Home Living" src="${CO_MARK}">
      <span class="b-co">PT. Prestova Home Living Indonesia</span>
    </div>
    <div class="b-mid">
      <p class="b-eyebrow">Quality Management System</p>
      <h1 class="b-claim">Crafted for comfort.<em>Verified for quality.</em></h1>
      <p class="b-lede">Inspection, testing and compliance records for every stage of production — from incoming materials to the loaded container.</p>
    </div>
    <figure class="b-art" aria-hidden="true">
      <svg viewBox="0 0 852.0 671.2" preserveAspectRatio="xMidYMid meet"><image class="ly" data-src="/login-art/l7.webp?v=b56cb0c879" x="0.0" y="360.2" width="852" height="311" style="--d:0px"/><image class="ly" data-src="/login-art/l6.webp?v=b56cb0c879" x="1.1" y="265.6" width="844" height="259" style="--d:8.7px"/><image class="ly" data-src="/login-art/l5.webp?v=b56cb0c879" x="1.1" y="196.6" width="844" height="205" style="--d:44.1px"/><image class="ly" data-src="/login-art/l4.webp?v=b56cb0c879" x="0.6" y="147.3" width="846" height="163" style="--d:74.2px"/><image class="ly" data-src="/login-art/l3.webp?v=b56cb0c879" x="0.6" y="99.7" width="846" height="146" style="--d:107.9px"/><image class="ly" data-src="/login-art/l2.webp?v=b56cb0c879" x="1.1" y="59.1" width="845" height="123" style="--d:141.5px"/><image class="ly" data-src="/login-art/l1.webp?v=b56cb0c879" x="1.7" y="0.0" width="849" height="127" style="--d:169.9px"/></svg>
    </figure>
    <div class="b-bot">
      <p>© {YEAR} PT. Prestova Home Living Indonesia</p>
      <p>Batam · Indonesia · <a href="/privacy">Privacy</a></p>
    </div>
  </aside>

  <main class="main">
    <div class="lang" id="lang">
      <button type="button" class="lang-btn" id="langbtn" aria-haspopup="menu" aria-expanded="false" aria-label="Language"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.4 3.6 5.3 3.6 8.5s-1.2 6.1-3.6 8.5M12 3.5C9.6 5.9 8.4 8.8 8.4 12s1.2 6.1 3.6 8.5"/></svg><span id="langcur">English</span><svg class="chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg></button>
      <div class="lang-menu" id="langmenu" role="menu" hidden>
        <button type="button" role="menuitemradio" data-lang="en">English</button>
        <button type="button" role="menuitemradio" data-lang="zh">中文</button>
        <button type="button" role="menuitemradio" data-lang="id">Bahasa Indonesia</button>
      </div>
    </div>
    <div class="m-head">
      <img class="logo" alt="" src="${CO_MARK}">
      <div><b>PT. Prestova Home Living Indonesia</b><span>Quality Management System</span></div>
    </div>
    <div class="box">

  <form data-pane="in" id="fin" hidden>
    <h2>Sign in</h2>
    <p class="sub2">Welcome back. Sign in to continue.</p>
    <div class="gwrap">${GOOGLE_BTN}<div class="or">or</div></div>
    <div class="f"><label for="iu">Username</label>
      <input id="iu" autocomplete="username" autocapitalize="none" spellcheck="false"></div>
    <div class="f"><label for="ip">Password</label>
      <input id="ip" type="password" autocomplete="current-password"></div>
    <button type="submit">Sign in</button>
    <div class="err"></div>
    <p class="hint" id="mvnote" hidden>This device has records that are not uploaded yet. Sign in here first. After they upload, the system moves to the new address by itself.</p>
    <div class="foot">
      <span>No account yet? <button type="button" class="lnk" data-tab="reg">Create an account</button></span>
      <span>Forgot your password? Contact an administrator to reset it.</span>
      <span>Read-only access? <button type="button" class="lnk" data-tab="pc">Sign in with the Viewer Passcode</button></span>
    </div>
  </form>

  <form data-pane="reg" id="freg" hidden>
    <h2>Create your account</h2>
    <p class="sub2">An invite code from your supervisor is required.</p>
    <div class="gwrap">${GOOGLE_BTN}<div class="or">or create a username and password</div></div>
    <div class="f"><label for="ru">Username</label>
      <input id="ru" autocomplete="username" autocapitalize="none" spellcheck="false">
      <p class="hint">2–32 letters or digits, no spaces. You sign in with this.</p></div>
    <div class="f"><label for="rn">Full name</label>
      <input id="rn" autocomplete="name"></div>
    <div class="f"><label for="rp">Password</label>
      <input id="rp" type="password" autocomplete="new-password">
      <p class="hint">At least 6 characters.</p></div>
    <div class="f"><label for="rp2">Confirm password</label>
      <input id="rp2" type="password" autocomplete="new-password"></div>
    <div class="f"><label for="ri">Invite code</label>
      <input id="ri" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    <button type="submit">Create account</button>
    <div class="err"></div>
    <div class="foot">
      <span>New accounts start as QC Inspector. An administrator can change your role.</span>
      <span>Already have an account? <button type="button" class="lnk" data-tab="in">Sign in</button></span>
    </div>
  </form>

  <form data-pane="pc" id="f" hidden>
    <h2>Viewer Passcode</h2>
    <p class="sub2">Read-only access. Request the passcode from an administrator.</p>
    <label for="p">Passcode</label>
    <input id="p" name="p" type="password" autocomplete="current-password">
    <button type="submit">Enter</button>
    <div class="err"></div>
    <div class="foot">
      <span>Have your own account? <button type="button" class="lnk" data-tab="in">Sign in</button></span>
    </div>
  </form>

  <form data-pane="join" id="fjoin" hidden>
    <h2>Finish creating your account</h2>
    <p class="lead">Signed in with Google as <span class="who" id="jemail"></span>.
      Enter the invite code from your supervisor to finish.</p>
    <div class="f"><label for="jn">Full name</label>
      <input id="jn" autocomplete="name"></div>
    <div class="f"><label for="ji">Invite code</label>
      <input id="ji" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
    <button type="submit">Create account</button>
    <div class="err"></div>
    <div class="foot">
      <span><button type="button" class="lnk" id="jback">Cancel</button></span>
    </div>
  </form>

  <form data-pane="chg" id="fchg" hidden>
    <h2>Set a new password</h2>
    <p class="lead">Your password was reset. Set a new password to continue.</p>
    <div class="f"><label for="co">Current password</label>
      <input id="co" type="password" autocomplete="current-password">
      <p class="hint">The temporary password from your administrator.</p></div>
    <div class="f"><label for="cn">New password</label>
      <input id="cn" type="password" autocomplete="new-password">
      <p class="hint">At least 6 characters.</p></div>
    <div class="f"><label for="cn2">Confirm new password</label>
      <input id="cn2" type="password" autocomplete="new-password"></div>
    <button type="submit">Save and continue</button>
    <div class="err"></div>
    <div class="foot">
      <span><button type="button" class="lnk" id="cout">Sign out</button></span>
    </div>
  </form>

    </div>
    <p class="copy m-copy">© {YEAR} PT. Prestova Home Living Indonesia · <a href="/privacy">Privacy</a></p>
  </main>
</div>
<script>
const $=s=>document.querySelector(s);
/* 登录页语言（用户 2026-11-21：「登录页增加中文、印尼语切换，默认英语」）。
   页面上的字都写英文，这里按英文原句查表换成中文 / 印尼语 —— 跟应用里的 DOM 词典同一个思路，
   原句存在节点上，切回英文时还原。在这里选了哪种语言，顺手把应用自己的语言（qc-lang）也设成一样，
   登进去就是同一种语言（2026-12-21 应用加了英语，选英文也跟着设）。 */
const GL_KEY="qc-gate-lang";
const WS=new RegExp(String.fromCharCode(92)+"s+","g");   /* 「连续空白」的正则，用 fromCharCode 拼反斜杠，理由见 applyLang */
const DICT={
  "Quality Management System":["品质管理系统","Sistem Manajemen Mutu"],
  "Crafted for comfort.":["为舒适而造。","Dibuat untuk kenyamanan."],
  "Verified for quality.":["为品质把关。","Teruji untuk kualitas."],
  "Inspection, testing and compliance records for every stage of production — from incoming materials to the loaded container.":
    ["从来料到装柜，每一道工序的检验、测试与合规记录。","Catatan pemeriksaan, pengujian, dan kepatuhan untuk setiap tahap produksi — dari bahan masuk hingga kontainer dimuat."],
  "Privacy":["隐私","Privasi"],
  "Sign in":["登录","Masuk"],
  "Welcome back. Sign in to continue.":["欢迎回来，请登录。","Selamat datang kembali. Silakan masuk."],
  "Continue with Google":["使用 Google 继续","Lanjutkan dengan Google"],
  "or":["或","atau"],
  "Username":["用户名","Nama pengguna"],
  "Password":["密码","Kata sandi"],
  "No account yet?":["尚未注册账号？","Belum punya akun?"],
  "Create an account":["注册账号","Buat akun"],
  "Forgot your password? Contact an administrator to reset it.":["忘记密码？请联系管理员重置。","Lupa kata sandi? Hubungi administrator untuk mengatur ulang."],
  "Read-only access?":["仅需查看？","Hanya melihat?"],
  "Sign in with the Viewer Passcode":["使用观察者口令登录","Masuk dengan kode akses pengamat"],
  "Viewer Passcode":["观察者口令","Kode akses pengamat"],
  "Read-only access. Request the passcode from an administrator.":["仅可查看，不可修改。请向管理员索取口令。","Akses hanya untuk melihat. Silakan minta kode akses kepada administrator."],
  "Incorrect passcode.":["口令不正确。","Kode akses salah."],
  "Create your account":["注册账号","Buat akun Anda"],
  "An invite code from your supervisor is required.":["注册需要邀请码，请向主管索取。","Anda memerlukan kode undangan dari atasan."],
  "or create a username and password":["或设置用户名和密码","atau buat nama pengguna dan kata sandi"],
  "2–32 letters or digits, no spaces. You sign in with this.":["2–32 个字母或数字，不含空格，用于登录。","2–32 huruf atau angka, tanpa spasi. Digunakan untuk masuk."],
  "Full name":["姓名","Nama lengkap"],
  "At least 6 characters.":["至少 6 位。","Minimal 6 karakter."],
  "Confirm password":["确认密码","Ulangi kata sandi"],
  "Invite code":["邀请码","Kode undangan"],
  "Create account":["注册","Buat akun"],
  "New accounts start as QC Inspector. An administrator can change your role.":["新注册账号的默认角色为检验员（QC），管理员可调整角色。","Akun baru otomatis menjadi Inspektur QC. Administrator dapat mengubah peran Anda."],
  "Already have an account?":["已有账号？","Sudah punya akun?"],
  "QC Inspector":["检验员 QC","Inspektur QC"],
  "Viewer":["观察者","Pengamat"],
  "Administrator":["管理员","Administrator"],
  "Passcode":["口令","Kode akses"],
  "Enter":["进入","Masuk"],
  "Have your own account?":["已有个人账号？","Punya akun sendiri?"],
  "Finish creating your account":["完成注册","Selesaikan pembuatan akun"],
  "Signed in with Google as":["已通过 Google 账号","Masuk dengan Google sebagai"],
  ". Enter the invite code from your supervisor to finish.":[" 登录。请填写主管提供的邀请码以完成注册。",". Masukkan kode undangan dari atasan untuk menyelesaikan."],
  "Cancel":["取消","Batal"],
  "Set a new password":["设置新密码","Buat kata sandi baru"],
  "Your password was reset. Set a new password to continue.":["您的密码已重置，请设置新密码后继续。","Kata sandi Anda telah direset. Buat kata sandi baru untuk melanjutkan."],
  "Current password":["当前密码","Kata sandi saat ini"],
  "The temporary password from your administrator.":["管理员提供的临时密码。","Kata sandi sementara dari administrator."],
  "New password":["新密码","Kata sandi baru"],
  "Confirm new password":["确认新密码","Ulangi kata sandi baru"],
  "Save and continue":["保存并继续","Simpan dan lanjutkan"],
  "Sign out":["退出登录","Keluar"],
  /* 报错 */
  "Network error. Try again.":["网络错误，请重试。","Kesalahan jaringan. Coba lagi."],
  "This account has been disabled. Contact an administrator.":["该账号已被停用，请联系管理员。","Akun ini telah dinonaktifkan. Hubungi administrator."],
  "Incorrect username or password.":["用户名或密码错误。","Nama pengguna atau kata sandi salah."],
  "The passwords do not match.":["两次输入的密码不一致。","Kedua kata sandi tidak sama."],
  "Incorrect invite code.":["邀请码不正确。","Kode undangan salah."],
  "Username must be 2–32 letters or digits (. _ - allowed), no spaces.":["用户名须为 2–32 个字母或数字（可使用 . _ -），不可包含空格。","Nama pengguna harus 2–32 huruf atau angka (boleh . _ -), tanpa spasi."],
  "That username is already taken.":["该用户名已被占用。","Nama pengguna sudah digunakan."],
  "Enter your full name.":["请填写姓名。","Silakan isi nama lengkap Anda."],
  "Password must be at least 6 characters.":["密码至少 6 位。","Kata sandi minimal 6 karakter."],
  "Could not create the account.":["注册失败。","Gagal membuat akun."],
  "Too many attempts. Please try again later.":["尝试次数过多，请稍后再试。","Terlalu banyak percobaan. Silakan coba lagi nanti."],
  "The current password is incorrect.":["当前密码不正确。","Kata sandi saat ini salah."],
  "New password must be at least 6 characters.":["新密码至少 6 位。","Kata sandi baru minimal 6 karakter."],
  "Could not change the password.":["修改密码失败。","Gagal mengganti kata sandi."],
  "The request timed out. Click Cancel and continue with Google again.":["等待超时，请点击「取消」后重新使用 Google 登录。","Waktu tunggu habis. Klik Batal, lalu lanjutkan kembali dengan Google."],
  "Google sign-in was cancelled.":["已取消 Google 登录。","Masuk dengan Google dibatalkan."],
  "This Google account's email is not verified.":["该 Google 账号的邮箱未验证。","Email akun Google ini belum diverifikasi."],
  "Google sign-in is not available right now.":["暂时无法使用 Google 登录。","Masuk dengan Google sedang tidak tersedia."],
  "Google sign-in failed. Try again.":["Google 登录失败，请重试。","Masuk dengan Google gagal. Coba lagi."],
  "Google sign-in expired. Try again.":["Google 登录已过期，请重试。","Sesi Google kedaluwarsa. Coba lagi."],
  "This device has records that are not uploaded yet. Sign in here first. After they upload, the system moves to the new address by itself.":
    ["本设备尚有未上传的记录，请先在此登录。上传完成后，系统将自动转到新地址。",
     "Perangkat ini masih memiliki catatan yang belum diunggah. Silakan masuk di sini terlebih dahulu. Setelah terunggah, sistem akan otomatis beralih ke alamat baru."]
};
let GL="en";
try{ const g=localStorage.getItem(GL_KEY); if(g==="zh"||g==="id") GL=g; }catch(_){}
const t=s=>{ if(GL==="en") return s; const d=DICT[s]; return d ? d[GL==="zh"?0:1] : s; };
/* 输错锁定那句带分钟数，按语言拼 */
const tLocked=n=> GL==="zh" ? "输入错误次数过多，请 "+n+" 分钟后再试。"
               : GL==="id" ? "Terlalu banyak percobaan salah. Coba lagi dalam "+n+" menit."
               : "Too many failed attempts. Please try again in "+n+" min.";
function applyLang(){
  document.documentElement.lang = GL==="zh" ? "zh-CN" : GL;
  document.title = (GL==="zh" ? "荣升家居" : "Prestova")+" · "+t("Quality Management System");      /* 跟应用里的标题一样 */
  const w=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode:n=>
    (n.parentElement && /^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  for(let n=w.nextNode(); n; n=w.nextNode()){
    if(n.__en==null) n.__en=n.nodeValue;
    /* 注意：这段脚本在 worker.js 的模板字符串里，反斜杠会被吃掉（反斜杠 + s 到浏览器就只剩 s），
       所以空白不用正则写，用 trim / split 处理 */
    const raw=n.__en, key=raw.trim().split(WS).join(" ");
    if(!key || !DICT[key]) continue;
    const lead=raw.slice(0, raw.length-raw.trimStart().length), trail=raw.slice(raw.trimEnd().length);
    n.nodeValue = (lead?" ":"") + t(key) + (trail?" ":"");
  }
  document.querySelectorAll("[data-lang]").forEach(b=>b.setAttribute("aria-checked", String(b.dataset.lang===GL)));
  const cur=document.getElementById("langcur"); if(cur) cur.textContent = GL==="zh" ? "中文" : GL==="id" ? "Bahasa Indonesia" : "English";
  /* 报错文字是上一种语言的，清掉，免得混着两种语言 */
  document.querySelectorAll(".err").forEach(e=>{ e.textContent=""; });
}
/* 菜单开关：点按钮开 / 关，点别处或按 Esc 关 */
const langBtn=document.getElementById("langbtn"), langMenu=document.getElementById("langmenu");
const langOpen=on=>{ langMenu.hidden=!on; langBtn.setAttribute("aria-expanded",String(on)); };
langBtn.addEventListener("click",e=>{ e.stopPropagation(); langOpen(langMenu.hidden); });
document.addEventListener("click",e=>{ if(!langMenu.hidden && !e.target.closest("#lang")) langOpen(false); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape" && !langMenu.hidden){ langOpen(false); langBtn.focus(); } });
document.querySelectorAll("[data-lang]").forEach(b=>b.addEventListener("click",()=>{
  langOpen(false);
  GL=b.dataset.lang;
  try{
    localStorage.setItem(GL_KEY,GL);
    if(GL==="zh") localStorage.setItem("qc-lang","zh");
    if(GL==="id") localStorage.setItem("qc-lang","id");
    if(GL==="en") localStorage.setItem("qc-lang","en");
  }catch(_){}
  applyLang();
}));
applyLang();
/* 换域名（见 worker.js 顶上「换域名」）：旧地址的登录页才有 data-move。
   本机没有待上传的记录、新地址也通了 → 直接跳到新地址去登录；
   有待上传的 → 留在这儿，显示一句提示，登录进应用后会先上传再跳。
   读本机数据库出错、新地址不通 → 什么都不做，照常在旧地址登录。
   Google 登录的半路上（?gerr= / ?google=join）不跳，免得把注册打断。 */
(function(){
  const to=document.body.getAttribute("data-move");
  if(!to) return;
  const q=new URLSearchParams(location.search);
  if(q.get("gerr") || q.get("google")) return;
  /* 本机待上传条数：-1 = 读不出来。判断跟应用里的「N 条待同步」一样 */
  const pending=()=>new Promise(res=>{
    let r;
    try{ r=indexedDB.open("prestova-ir"); }catch(_){ res(0); return; }
    /* 本机根本没有这个库：别替应用建一个空库，中止掉就行（中止后库不会留下） */
    r.onupgradeneeded=()=>{ try{ r.transaction.abort(); }catch(_){} };
    r.onerror=()=>res(r.error && r.error.name==="AbortError" ? 0 : -1);
    r.onsuccess=()=>{
      const d=r.result;
      try{
        if(!d.objectStoreNames.contains("meta")){ d.close(); res(0); return; }
        const g=d.transaction("meta","readonly").objectStore("meta").getAll();
        g.onsuccess=()=>{ const n=(g.result||[]).filter(m=>(m.updatedAt||0)!==(m.syncedAt||0) || m.photoPending).length; d.close(); res(n); };
        g.onerror=()=>{ d.close(); res(-1); };
      }catch(_){ try{ d.close(); }catch(__){} res(-1); }
    };
  });
  const ready=()=>fetch(to+"/api/health",{cache:"no-store",credentials:"omit"})
    .then(r=>r.ok ? r.json() : null).then(j=>!!j && j.app==="prestova-qc").catch(()=>false);
  const prefs=()=>{
    const o={};
    ["qc-lang","qc-gate-lang","qc-theme","qc-side-mini"].forEach(k=>{ try{ const v=localStorage.getItem(k); if(v!=null) o[k]=v; }catch(_){} });
    return "#qcmv="+encodeURIComponent(JSON.stringify(o));
  };
  Promise.all([pending(), ready()]).then(([n,ok])=>{
    if(n===0 && ok){ location.replace(to+"/"+prefs()); return; }
    if(n>0) $("#mvnote").hidden=false;
  }).catch(()=>{});
})();
/* 左边产品图：左栏看得见（电脑）才下载 7 张分层图，都到齐后加 .go 开始展开动画；手机上不下载 */
(function(){
  const art=document.querySelector(".b-art"); if(!art || !matchMedia("(min-width:901px)").matches) return;
  const imgs=[...art.querySelectorAll("image[data-src]")]; let left=imgs.length;
  const done=()=>{ if(--left===0) art.classList.add("go"); };
  imgs.forEach(im=>{
    const pre=new Image(); pre.onload=pre.onerror=()=>{ im.setAttribute("href",im.dataset.src); done(); };
    pre.src=im.dataset.src;
  });
})();
const TAB_KEY="qc-gate-tab";
function show(t){
  document.querySelectorAll("[data-pane]").forEach(p=>{ p.hidden = p.dataset.pane!==t; });
  document.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-selected", String(b.dataset.tab===t)));
  if(t!=="chg" && t!=="join"){ try{ localStorage.setItem(TAB_KEY,t); }catch(_){} }
  const first=document.querySelector('[data-pane="'+t+'"] input, [data-pane="'+t+'"] select');
  if(first && t!=="pc") first.focus(); else if(t==="pc") $("#p").focus();
}
document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>show(b.dataset.tab)));
async function post(url, body){
  const r=await fetch(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  let j={}; try{ j=await r.json(); }catch(_){}
  return {r, j};
}
/* 每个表单一样的套路：按钮变灰、清掉上次的错，跑 fn；fn 返回字符串就是要显示的错 */
function wire(form, fn){
  form.addEventListener("submit",async ev=>{
    ev.preventDefault();
    const b=form.querySelector('button[type="submit"]'), e=form.querySelector(".err");
    b.disabled=true; e.textContent="";
    try{ const msg=await fn(); if(msg) e.textContent=msg; }
    catch(_){ e.textContent=t("Network error. Try again."); }
    b.disabled=false;
  });
}
const v=id=>document.getElementById(id).value;
wire($("#fin"), async()=>{
  const {r,j}=await post("/api/login",{username:v("iu").trim(),password:v("ip")});
  if(r.ok){ if(j.mustChange){ show("chg"); return ""; } location.replace("/"); return ""; }
  if(r.status===429) return tLocked(Math.max(1,Math.ceil((j.retryAfter||60)/60)));
  if(j.error==="disabled") return t("This account has been disabled. Contact an administrator.");
  return t("Incorrect username or password.");
});
wire($("#freg"), async()=>{
  if(v("rp")!==v("rp2")) return t("The passwords do not match.");
  const {r,j}=await post("/api/register",{invite:v("ri"),username:v("ru").trim(),name:v("rn").trim(),password:v("rp")});
  if(r.ok){ location.replace("/"); return ""; }
  return ({bad_invite:t("Incorrect invite code."),
           bad_username:t("Username must be 2–32 letters or digits (. _ - allowed), no spaces."),
           username_taken:t("That username is already taken."),
           bad_name:t("Enter your full name."),
           bad_password:t("Password must be at least 6 characters.")})[j.error] || t("Could not create the account.");
});
wire($("#f"), async()=>{
  const {r}=await post("/api/login",{passcode:v("p"),role:"viewer"});
  if(r.ok){ location.replace("/"); return ""; }
  return r.status===429 ? t("Too many attempts. Please try again later.") : t("Incorrect passcode.");
});
wire($("#fchg"), async()=>{
  if(v("cn")!==v("cn2")) return t("The passwords do not match.");
  const {r,j}=await post("/api/password",{old:v("co"),new:v("cn")});
  if(r.ok){ location.replace("/"); return ""; }
  if(j.error==="bad_password") return t("The current password is incorrect.");
  if(j.error==="weak_password") return t("New password must be at least 6 characters.");
  return t("Could not change the password.");
});
$("#cout").addEventListener("click",async()=>{
  try{ await fetch("/api/logout",{method:"POST"}); }catch(_){}
  show("in");
});
/* Google 账号第一次进来：填邀请码（和姓名）建号 */
wire($("#fjoin"), async()=>{
  const {r,j}=await post("/api/oauth/google/join",{invite:v("ji"),name:v("jn").trim()});
  if(r.ok){ location.replace("/"); return ""; }
  return ({bad_invite:t("Incorrect invite code."), bad_name:t("Enter your full name."),
           disabled:t("This account has been disabled. Contact an administrator."),
           expired:t("The request timed out. Click Cancel and continue with Google again.")})[j.error]
         || t("Could not create the account.");
});
$("#jback").addEventListener("click",()=>{ show("in"); });
let start="in"; try{ const t=localStorage.getItem(TAB_KEY); if(t==="reg"||t==="pc") start=t; }catch(_){}
const qs=new URLSearchParams(location.search);
const gerr=qs.get("gerr"), gjoin=qs.get("google")==="join";
if(gerr || gjoin) history.replaceState(null,"","/");
show(start);
if(gerr){
  show("in");
  $("#fin .err").textContent=({
    disabled:t("This account has been disabled. Contact an administrator."),
    denied:t("Google sign-in was cancelled."),
    unverified:t("This Google account's email is not verified."),
    off:t("Google sign-in is not available right now.")})[gerr] || t("Google sign-in failed. Try again.");
}
if(gjoin){
  fetch("/api/oauth/google/pending").then(r=>r.ok?r.json():null).then(j=>{
    if(!j){ show("in"); $("#fin .err").textContent=t("Google sign-in expired. Try again."); return; }
    $("#jemail").textContent=j.email||"";
    $("#jn").value=j.name||"";
    show("join");
    $("#ji").focus();
  }).catch(()=>{});
}
/* 被管理员重置过密码、已经登进来的会话：服务端给的还是这一页，直接显示改密码 */
fetch("/api/me").then(r=>r.ok?r.json():null).then(j=>{ if(j && j.user && j.user.mustChange) show("chg"); }).catch(()=>{});
</script></body></html>`;

/* ── 隐私说明（公开页，不用登录）──────────────────────────────────────
   Google 要求「用 Google 登录」的应用正式发布前，在品牌页填一个隐私权政策链接。
   内容只写这套系统实际做的事；不放任何个人邮箱（公开网页）。 */
export const PRIVACY = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Privacy · Prestova Quality Management System</title>
<link rel="icon" type="image/png" href="${CO_ICON}">
<style>
:root{--ink:#18181b;--ink-2:#525252;--bg:#ffffff;--line:rgba(10,10,10,.1);--accent:#005FB8}
@media (prefers-color-scheme:dark){:root{--ink:#e3e1d9;--ink-2:#bcbab1;--bg:#262624;--line:#3e3d39;--accent:#4CC2FF}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 "Segoe UI",system-ui,-apple-system,sans-serif}
main{max-width:680px;margin:0 auto;padding:48px 20px 64px}
h1{font-size:26px;line-height:1.3;margin:0 0 6px;letter-spacing:-.01em}
.sub{color:var(--ink-2);margin:0 0 32px;font-size:14px}
h2{font-size:16px;margin:28px 0 6px}
p,li{color:var(--ink-2)} ul{padding-left:20px}
a{color:var(--accent)}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--ink-2)}
</style></head><body><main>
<h1>Privacy Notice</h1>
<p class="sub">Prestova Quality Management System · PT. Prestova Home Living Indonesia · Last updated 21 November 2026</p>
<p>This system is an internal tool used by employees of PT. Prestova Home Living Indonesia to record quality inspections. It is not a public service.</p>
<h2>What we collect</h2>
<ul>
<li>Account details you enter when you register: username, full name and a password (stored only as a one-way hash).</li>
<li>If you choose “Continue with Google”: your name, email address and Google account ID, received from Google when you sign in. We do not access your Gmail, contacts, files or any other Google data.</li>
<li>Which account created or last changed each inspection record, and basic request logs (time, approximate location and device type) kept by our hosting provider for security.</li>
</ul>
<h2>How we use it</h2>
<p>Only to let you sign in, to control what each account may see or change, and to keep a record of who created or changed inspection data.</p>
<h2>Sharing</h2>
<p>We do not sell or share this information. It is stored with our hosting provider (Cloudflare) and is visible only to the system’s administrators.</p>
<h2>Your choices</h2>
<p>Ask an administrator of the system to correct your details or to disable your account.</p>
<footer>© {YEAR} PT. Prestova Home Living Indonesia · <a href="/">Back to sign in</a></footer>
</main></body></html>`;

/* 版权行的年份：发页面时按雅加达时间填当年（2027-01-01，原来写死 2026） */
export const withYear = (html, now = Date.now()) => html.replaceAll("{YEAR}", new Date(now + 7 * 3600e3).getUTCFullYear());

/* 登录页产品图：base64 → 字节，解一次就缓存在内存里 */
const LOGIN_ART_CACHE = new Map();
export function loginArtBytes(name) {
  let b = LOGIN_ART_CACHE.get(name);
  if (!b) {
    const s = atob(LOGIN_ART[name]); b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    LOGIN_ART_CACHE.set(name, b);
  }
  return b;
}
