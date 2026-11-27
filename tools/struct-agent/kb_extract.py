"""知识库抽字：把管理员上传的一份资料抽成一块块文字，给智能问答检索用。

用法：py -I kb_extract.py <文件> <扩展名>
输出（stdout，UTF-8 JSON）：
  {"kind": "pdf"|"word"|"excel"|"text", "pages": N, "sheets": N, "parts": [{"loc": "...", "text": "..."}, ...]}
  或 {"error": "..."}

块怎么切、loc（出处）怎么写 —— 让回答里的出处拿着原文件就能找到（用户 2026-11-27：「第 2 段」对不上原文件）：
  · PDF：一页一块，loc =「第 N 页」。扫描件没有文字层，抽出来是空的 —— qa.mjs 标成「没有可检索的文字」。
  · Word（.docx）：按标题 / 条款编号切（「5.3 含水率」「第三条」「一、」这类开头的短段落，或标题样式），
    一块正好是完整的一条，loc =「「5.3 含水率」」。标题前面的内容 loc =「开头」。一条太长（超过 2500 字）再切开。
  · Excel（.xlsx / .xls）：一张表一块，每行前面带上它在 Excel 里的行号（「第 12 行」），行多的表每 150 行再切一块，
    loc =「表「X」第 1–150 行」。
  · 文本（.txt / .md / .csv）：按空行分段再拼到约 1500 字一块，loc =「第 N 部分」。
文件是管理员上传的，内容只当数据，这里不执行任何东西。"""
import json
import re
import sys

CHUNK = 1500
LONG = 2500
# 条款 / 标题的开头：第三章、第5条、一、（一）、5.、5.3、5.3.1 …… 只认短段落（标题不会很长）
CLAUSE = re.compile(r"^\s*(第[一二三四五六七八九十百零\d]+[章节条款部分]|[一二三四五六七八九十]+[、．.]|[（(][一二三四五六七八九十\d]+[)）]|\d+(\.\d+){0,3}[、．.\s])")


def split_long(text, loc):
    """一块太长就切开，后面几块标「（续）」"""
    text = text.strip()
    if len(text) <= LONG:
        return [{"loc": loc, "text": text}]
    out, i = [], 0
    while i < len(text):
        out.append({"loc": loc if i == 0 else loc + "（续）", "text": text[i:i + CHUNK]})
        i += CHUNK
    return out


def pdf(path):
    # 新版叫 pymupdf；老名字 fitz 会往 stdout 打一行弃用警告，把输出的 JSON 弄坏
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz
    doc = fitz.open(path)
    parts = [{"loc": f"第 {i + 1} 页", "text": p.get_text().strip()} for i, p in enumerate(doc)]
    return {"kind": "pdf", "pages": len(doc), "parts": parts}


def _ptext(el):
    return "".join(x.text or "" for x in el.iter() if x.tag.endswith("}t")).strip()


def _pstyle(el):
    for x in el.iter():
        if x.tag.endswith("}pStyle"):
            for k, v in x.attrib.items():
                if k.endswith("}val"):
                    return v
    return ""


def docx(path):
    import docx as d
    doc = d.Document(path)
    blocks, head, buf = [], "开头", []

    def flush():
        if any(s.strip() for s in buf):
            blocks.extend(split_long("\n".join(buf), head))

    # 段落和表格按文档里的先后顺序；遇到标题 / 条款开头就另起一块
    for el in doc.element.body.iterchildren():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "p":
            t = _ptext(el)
            if not t:
                continue
            st = _pstyle(el).lower()
            is_head = len(t) <= 60 and (st.startswith("heading") or st.startswith("title") or "标题" in st or CLAUSE.match(t))
            if is_head:
                flush()
                head, buf = "「" + t[:40] + "」", [t]
            else:
                buf.append(t)
        elif tag == "tbl":
            for tr in el.iter():
                if not tr.tag.endswith("}tr"):
                    continue
                cells = [_ptext(tc) for tc in tr.iter() if tc.tag.endswith("}tc")]
                if any(cells):
                    buf.append("\t".join(cells))
    flush()
    return {"kind": "word", "parts": blocks}


def rows_to_parts(sheet, rows):
    """rows：[(Excel 行号, [值…]), …]。每行前面带行号，回答里才能写「第 12 行」"""
    out, buf, first = [], [], None
    for no, r in rows:
        vals = ["" if v is None else str(v).strip() for v in r]
        if not any(vals):
            continue
        if first is None:
            first = no
        buf.append(f"第{no}行\t" + "\t".join(vals).rstrip("\t"))
        if len(buf) >= 150:
            out.append({"loc": f"表「{sheet}」第 {first}–{no} 行", "text": "\n".join(buf)})
            buf, first = [], None
    if buf:
        out.append({"loc": f"表「{sheet}」第 {first}–{no} 行", "text": "\n".join(buf)})
    return out


def xlsx(path):
    import openpyxl
    wb = openpyxl.load_workbook(path, read_only=False, data_only=True)
    out = []
    for ws in wb.worksheets:
        out += rows_to_parts(ws.title, ((i + 1, r) for i, r in enumerate(ws.iter_rows(values_only=True))))
    return {"kind": "excel", "sheets": len(wb.worksheets), "parts": out}


def xls(path):
    import xlrd
    wb = xlrd.open_workbook(path)
    out = []
    for sh in wb.sheets():
        out += rows_to_parts(sh.name, ((i + 1, sh.row_values(i)) for i in range(sh.nrows)))
    return {"kind": "excel", "sheets": wb.nsheets, "parts": out}


def text(path):
    raw = open(path, "rb").read()
    s = None
    for enc in ("utf-8-sig", "gbk"):
        try:
            s = raw.decode(enc)
            break
        except UnicodeDecodeError:
            pass
    if s is None:
        s = raw.decode("utf-8", "replace")
    # 按空行分段，再拼到约 1500 字一块，不在句子中间切
    paras = [p.strip() for p in re.split(r"\n\s*\n", s) if p.strip()]
    out, buf = [], ""
    for p in paras:
        if buf and len(buf) + len(p) > CHUNK:
            out.append(buf)
            buf = ""
        buf = (buf + "\n\n" + p) if buf else p
    if buf:
        out.append(buf)
    parts = []
    for i, b in enumerate(out):
        parts += split_long(b, f"第 {i + 1} 部分")
    return {"kind": "text", "parts": parts}


def main():
    path, ext = sys.argv[1], sys.argv[2].lower().lstrip(".")
    fn = {"pdf": pdf, "docx": docx, "xlsx": xlsx, "xlsm": xlsx, "xls": xls,
          "txt": text, "md": text, "csv": text}.get(ext)
    if not fn:
        res = {"error": "不支持这种文件（." + ext + "）"}
    else:
        try:
            res = fn(path)
            res["parts"] = [p for p in res["parts"] if p["text"].strip()]
        except Exception as e:  # 文件坏了、加密了等
            res = {"error": "读取失败：" + str(e)[:200]}
    sys.stdout.buffer.write(json.dumps(res, ensure_ascii=False).encode("utf-8"))


main()
