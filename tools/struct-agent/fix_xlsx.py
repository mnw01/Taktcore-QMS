"""修工艺单 xlsx 里写错的表格范围标记，再交给 skill 的 parse_sheet.py。

parse_sheet.py 用 openpyxl 的只读模式（read_only=True）读表，只读模式完全照每张表
xml 开头的 <dimension ref="..."/> 来读。有些软件导出的 xlsx 把它写成 ref="A1"，于是
整张表只读到一个格子 —— 2026-11-13 三份工艺单（02904 / 02910 / 008）就是这样失败的：
主表原样只读到 1 格，去掉这个标记后读出 394 / 383 / 371 格。

去掉标记不改任何数据：openpyxl 没有这个标记时就按表里实际有的行读。
用法：py -I fix_xlsx.py src.xlsx   （原地改写；没有要修的就不动文件）
"""
import io, re, sys, zipfile

SHEET = re.compile(r"xl/worksheets/sheet\d+\.xml$")
DIM = re.compile(rb"<dimension\b[^>]*/>")


def main(path):
    src = open(path, "rb").read()
    zin = zipfile.ZipFile(io.BytesIO(src))
    if not any(SHEET.match(n) and DIM.search(zin.read(n)[:4096]) for n in zin.namelist()):
        print("fix_xlsx: 没有范围标记，不用改")
        return
    out = io.BytesIO()
    fixed = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
        for it in zin.infolist():
            data = zin.read(it.filename)
            if SHEET.match(it.filename):
                data, n = DIM.subn(b"", data, count=1)
                fixed += n
            zout.writestr(it, data)
    open(path, "wb").write(out.getvalue())
    print(f"fix_xlsx: 去掉了 {fixed} 张表的范围标记")


if __name__ == "__main__":
    main(sys.argv[1])
