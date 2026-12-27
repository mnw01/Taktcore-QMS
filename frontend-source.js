/* 把 前端/ 下的小文件按固定顺序拼成一整份前端源文件。
   构建（build-standalone.js）、隔离检查（check-isolation.js）和各测试都从这里取，不各自读文件。

   顺序就是下面三张表的顺序，不能随意调整：样式后写的压过先写的；脚本是同一个大函数里的
   连续片段，先声明的先执行。所以同一个板块的代码会分成几个文件，中间隔着公共部分。

   新增文件：放进对应目录，并在表里加一行。表里有而目录里没有、目录里有而表里没有，都会报错中断。 */
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "前端");

const STYLES = [
  "公共-配色",
  "首页-基础",
  "公共-工具栏与主按钮",
  "公告",
  "智能问答",
  "账号",
  "公共-公告按钮与批次选择",
  "公共-同步状态图标",
  "成品-报告纸面",
  "公共-确认框与看图",
  "成品-湿度标准与检验项目",
  "公共-提示条",
  "成品-手机排版",
  "公共-记录表表头与按钮",
  "成品-打印",
  "成品-记录表",
  "公共-记录表与筛选栏",
  "公共-各板块共用部件",
  "来料",
  "制程",
  "阻燃",
  "装柜",
  "实验室",
  "阻燃-报告",
  "公共-界面视觉系统",
  "测试板块",
  "不合格处理",
  "结构示意图",
  "公共-条形图手机版",
  "首页-不合格日历",
  "公共-页面宽度",
  "公共-界面风格",
  "侧边栏-外框与底色",
  "公共-下拉列表",
  "侧边栏",
  "首页-顶栏与看板",
  "公共-搜索提示弹窗",
];

const PAGES = [
  "侧边栏",
  "首页",
  "公告",
  "智能问答",
  "账号",
  "成品",
  "来料",
  "制程",
  "装柜",
  "阻燃",
  "实验室",
  "测试板块",
  "结构示意图",
  "公共-选择文件",
  "不合格处理",
  "公共-浮层",
];

const SCRIPTS = [
  "公共-接收旧地址设置",
  "成品-检验项目定义",
  "公共-板块清单",
  "公共-板块规则",
  "实验室-板块规则",
  "来料-板块规则",
  "装柜-板块规则",
  "制程-板块规则",
  "成品-板块规则",
  "阻燃-板块规则",
  "测试板块-板块规则",
  "结构示意图-板块规则",
  "公告-板块规则",
  "不合格处理-板块规则",
  "公共-小工具与确认框",
  "公共-语言切换",
  "公共-角色权限",
  "公共-本地数据库与保存",
  "成品-当前报告与照片格",
  "公共-照片与看图",
  "成品-录入",
  "公共-记录表与锁定",
  "成品-记录表与数据分析",
  "来料-物料资料",
  "来料-检验项目与依据",
  "来料-检验报告",
  "来料-录入与照片",
  "来料-记录表",
  "来料-数据分析-统计",
  "公共-月度趋势图",
  "公共-SPC控制图",
  "公共-记录表高度",
  "来料-数据分析-画面",
  "公共-产品资料与型号下拉",
  "制程-工序与不良项目",
  "制程-检验要求SIP",
  "制程-录入",
  "制程-记录表与数据分析",
  "装柜-录入",
  "装柜-记录表与数据分析",
  "装柜-导入计划与打印",
  "公共-空白报告清理与删除",
  "阻燃-录入与报告",
  "阻燃-数据分析",
  "阻燃-按钮与记录表",
  "阻燃-留样清单",
  "测试板块-标准与计算",
  "测试板块-录入",
  "测试板块-记录表与数据分析",
  "测试板块-打印",
  "结构示意图-图纸与查看",
  "结构示意图-生成任务",
  "不合格处理-文字与图标",
  "不合格处理-流程规则",
  "不合格处理-设置与推导",
  "不合格处理-读写与自动开单",
  "不合格处理-列表与详情",
  "不合格处理-数据分析",
  "不合格处理-流程设置与对话框",
  "不合格处理-按钮与入口",
  "首页-不合格日历与最近报告",
  "账号",
  "公告",
  "智能问答-界面与通知通道",
  "智能问答-知识库",
  "智能问答-提问与附件",
  "公告-发布与删除",
  "公共-页面切换",
  "侧边栏",
  "首页-天气",
  "侧边栏-收起展开与日期框",
  "公共-切换淡入",
  "公共-搜索面板",
  "首页-数据看板",
  "同步-状态与新版刷新",
  "同步-上传与下载",
  "同步-本地照片清理",
  "同步-排队与执行",
  "实验室-录入",
  "实验室-测试照片",
  "语言词典-印尼语",
  "语言词典-英语",
  "语言词典-填入",
  "实验室-按钮与标准表",
  "实验室-记录表",
  "实验室-数据分析",
  "公共-读取xlsx",
  "实验室-导入历史数据",
  "实验室-报告信息",
  "公共-公司标志与打印",
  "实验室-检验报告",
  "公共-启动",
];

function readFrontend() {
  const title = "页面/网页标题.html";
  const styles = STYLES.map((n) => "样式/" + n + ".css");
  const pages = PAGES.map((n) => "页面/" + n + ".html");
  const scripts = SCRIPTS.map((n) => "脚本/" + n + ".js");
  const listed = [title, ...styles, ...pages, ...scripts];

  const onDisk = ["样式", "页面", "脚本"].flatMap((d) =>
    fs.readdirSync(path.join(DIR, d)).filter((f) => /\.(css|html|js)$/.test(f)).map((f) => d + "/" + f));
  const missing = listed.filter((f) => !onDisk.includes(f));
  const extra = onDisk.filter((f) => !listed.includes(f));
  const twice = listed.filter((f, i) => listed.indexOf(f) !== i);
  if (missing.length) throw new Error("前端/ 缺少文件：" + missing.join("、"));
  if (extra.length) throw new Error("前端/ 有文件没有写进 frontend-source.js 的顺序表：" + extra.join("、"));
  /* 各板块规则要紧跟在「公共-板块规则」后面连成一段：后面的脚本一加载就按它们算出「哪些类型 / 数据键要同步」，排晚了会漏登记 */
  const at = SCRIPTS.indexOf("公共-板块规则"), late = SCRIPTS.filter((n) => n.endsWith("板块规则")).filter((n, i) => SCRIPTS[at + i] !== n);
  if (late.length) throw new Error("frontend-source.js：板块规则要紧跟在「公共-板块规则」后面，位置不对：" + late.join("、"));
  if (twice.length) throw new Error("frontend-source.js 的顺序表里重复：" + twice.join("、"));

  const read = (f) => {
    const t = fs.readFileSync(path.join(DIR, f), "utf8");
    /* 拼接是首尾直接相连，这三样混进来会改变产物或把两行粘在一起 */
    if (t.startsWith("\uFEFF")) throw new Error("前端/" + f + " 开头带 BOM，请存成不带 BOM 的 UTF-8");
    if (t.includes("\r")) throw new Error("前端/" + f + " 是 CRLF 换行，请改成 LF");
    if (!t.endsWith("\n")) throw new Error("前端/" + f + " 末尾缺少换行");
    return t;
  };
  const join = (files) => files.map(read).join("");

  return read(title) +
    "<style>\n" + join(styles) + "</style>\n" +
    join(pages) +
    '<script>\n(function(){\n"use strict";\n' + join(scripts) + "})();\n</script>\n";
}

module.exports = { readFrontend };
