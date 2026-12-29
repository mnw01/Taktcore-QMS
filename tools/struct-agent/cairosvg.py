"""cairosvg 的替身：用本机 Chrome 把 SVG 出成 PNG / PDF，不用装 GTK / cairo。

skill 的 build_structure.py 只调 svg2png / svg2pdf 两个函数，这里同名同参数实现，
放在它旁边，import cairosvg 先找到的就是这个。画图程序本身一个字不改。

字体：图上写死 "Noto Sans CJK SC"（云端 Linux 的叫法）。Windows 自带的 Noto Sans SC
是同一套字形（思源黑体的简体子集），排在后面兜底。2026-10-27 拿 801 示例跟云端出的
那张并排比过，字体、排版、颜色一致。
"""
import math, os, re, subprocess, tempfile

CHROME = os.environ.get("CHROME_PATH", r"C:\Program Files\Google\Chrome\Application\chrome.exe")


def _prep(svg):
    s = svg.decode("utf-8") if isinstance(svg, (bytes, bytearray)) else svg
    s = s.replace('font-family="Noto Sans CJK SC"', 'font-family="Noto Sans CJK SC, Noto Sans SC, Microsoft YaHei"')
    s = s.replace('font-family="DejaVu Sans"', 'font-family="DejaVu Sans, Segoe UI, Arial"')
    m = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', s)
    return s, float(m.group(1)), float(m.group(2))


def _html(s, w, h):
    return ('<!doctype html><html><head><meta charset="utf-8">'
            # 图里只有文字、线条和图片：脚本、内嵌页面一律不许加载（spec 里的字来自别人传的工艺单，2026-12-29）
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: file:; font-src data: file:; style-src \'unsafe-inline\'">'
            '<style>'
            f'@page{{size:{w}px {h}px;margin:0}}html,body{{margin:0;padding:0;background:#fff}}'
            f'svg{{display:block;width:{w}px;height:{h}px}}</style></head><body>{s}</body></html>')


def _chrome(args, html):
    with tempfile.TemporaryDirectory() as d:
        page = os.path.join(d, "page.html")
        with open(page, "w", encoding="utf-8") as f:
            f.write(html)
        cmd = [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
               "--user-data-dir=" + os.path.join(d, "prof"), "--virtual-time-budget=3000", *args,
               "file:///" + page.replace("\\", "/")]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)


def svg2png(bytestring=None, write_to=None, output_width=None, **_):
    s, w, h = _prep(bytestring)
    scale = (output_width / w) if output_width else 1
    _chrome([f"--force-device-scale-factor={scale}", f"--window-size={math.ceil(w)},{math.ceil(h)}",
             "--screenshot=" + os.path.abspath(write_to)], _html(s, w, h))


def svg2pdf(bytestring=None, write_to=None, **_):
    s, w, h = _prep(bytestring)
    _chrome(["--no-pdf-header-footer", "--print-to-pdf=" + os.path.abspath(write_to)], _html(s, w, h))
