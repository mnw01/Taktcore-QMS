"""知识库抽字：把管理员上传的一份资料抽成一段段文字，给数据问答检索用。

用法：py -I kb_extract.py <文件> <扩展名>
输出（stdout，UTF-8 JSON）：{"parts": [{"loc": "第 3 页", "text": "..."}, ...]} 或 {"error": "..."}

  · PDF：一页一段（pymupdf）。扫描件没有文字层，抽出来是空的 —— 由 qa.mjs 标成「没有可检索的文字」。
  · Word（.docx）：段落和表格按顺序拼起来，约 1500 字一段（Word 没有固定页码）。
  · Excel（.xlsx / .xls）：一张表一段，行内用 Tab 隔开；行多的表每 150 行再切一段。
  · 文本（.txt / .md / .csv）：UTF-8，读不了再试 GBK，约 1500 字一段。
文件是管理员上传的，内容只当数据，这里不执行任何东西。"""
import json
import sys

CHUNK = 1500


def chunks(text, label):
    text = text.strip()
    out, i, n = [], 0, 1
    while i < len(text):
        out.append({"loc": f"{label} {n}", "text": text[i:i + CHUNK]})
        i += CHUNK
        n += 1
    return out


def pdf(path):
    # 新版叫 pymupdf；老名字 fitz 会往 stdout 打一行弃用警告，把输出的 JSON 弄坏
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz
    doc = fitz.open(path)
    return [{"loc": f"第 {i + 1} 页", "text": p.get_text().strip()} for i, p in enumerate(doc)]


def docx(path):
    import docx as d
    doc = d.Document(path)
    body = []
    # 段落和表格按文档里的先后顺序
    for el in doc.element.body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            t = "".join(x.text or "" for x in el.iter() if x.tag.endswith("}t"))
            if t.strip():
                body.append(t)
        elif tag == "tbl":
            for tr in el.iter():
                if not tr.tag.endswith("}tr"):
                    continue
                cells = []
                for tc in tr.iter():
                    if tc.tag.endswith("}tc"):
                        cells.append("".join(x.text or "" for x in tc.iter() if x.tag.endswith("}t")).strip())
                if any(cells):
                    body.append("\t".join(cells))
    return chunks("\n".join(body), "第") if body else []


def rows_to_parts(sheet, rows):
    out, buf, part = [], [], 1
    for r in rows:
        vals = ["" if v is None else str(v).strip() for v in r]
        if any(vals):
            buf.append("\t".join(vals).rstrip("\t"))
        if len(buf) >= 150:
            out.append({"loc": f"表「{sheet}」第 {part} 段", "text": "\n".join(buf)})
            buf, part = [], part + 1
    if buf:
        out.append({"loc": f"表「{sheet}」" + (f"第 {part} 段" if part > 1 else ""), "text": "\n".join(buf)})
    return out


def xlsx(path):
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=False, data_only=True)
    out = []
    for ws in wb.worksheets:
        out += rows_to_parts(ws.title, ws.iter_rows(values_only=True))
    return out


def xls(path):
    import xlrd
    wb = xlrd.open_workbook(path)
    out = []
    for sh in wb.sheets():
        out += rows_to_parts(sh.name, (sh.row_values(i) for i in range(sh.nrows)))
    return out


def text(path):
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "gbk"):
        try:
            return chunks(raw.decode(enc), "第")
        except UnicodeDecodeError:
            pass
    return chunks(raw.decode("utf-8", "replace"), "第")


def main():
    path, ext = sys.argv[1], sys.argv[2].lower().lstrip(".")
    fn = {"pdf": pdf, "docx": docx, "xlsx": xlsx, "xlsm": xlsx, "xls": xls,
          "txt": text, "md": text, "csv": text}.get(ext)
    if not fn:
        res = {"error": "不支持这种文件（." + ext + "）"}
    else:
        try:
            res = {"parts": [p for p in fn(path) if p["text"].strip()]}
        except Exception as e:  # 文件坏了、加密了等
            res = {"error": "读取失败：" + str(e)[:200]}
    sys.stdout.buffer.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))


main()
