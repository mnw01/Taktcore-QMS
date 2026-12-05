-- 操作记录（用户 2026-12-05：「哪个用户新增、修改了报告记录，是否都能查到」）。
--
-- 原来只有 reports 上的 created_by / created_at / updated_by 三列：谁建的查得到，但「谁改的」
-- 只剩**最后一个**人，中间每一次修改、谁锁定 / 解锁的都被盖掉了；照片的上传 / 删除、
-- 用户管理（改角色、停用、改姓名、重置密码）完全不记人。
--
-- 这张表只追加、不改不删：每一次真写进库的操作记一行。
--   at      服务器时间（毫秒），客户端改不了。不是设备的钟。
--   actor   谁做的。跟 reports.created_by 同一套写法：个人账号写用户名；共用口令写 "@viewer"；
--           画图 / 问答服务写 "@agent"。注册、改自己密码这类没有会话的，写这个账号自己的用户名。
--   role    做的时候是什么角色（admin / qc / viewer / agent）
--   action  report.create / report.update / report.lock / report.unlock / report.delete /
--           photo.put / photo.delete / photo.copy /
--           user.register / user.google_join / user.update / user.reset_password / user.change_password
--   target  记录编号（report.* / photo.*）或用户 id（user.*）
--   detail  JSON：板块、品号、PO、照片格子、改了哪些字段（旧值 → 新值）等。不存报告内容本身。
--
-- 不记的：被挡回去的写入（stale / clock_skew / 403）、照片补传时服务器已有那张（kept / gone）、
--         画图服务每 2 分钟一次的心跳（structagent）、登录（users.last_seen 只记最后一次）。
--
-- 顺序：先执行这条迁移、后上线代码，或反过来都行 —— worker 写这张表出任何错都吞掉，
-- 不会因为记不上操作记录把保存弄失败。但迁移没执行之前的操作不会有记录。
CREATE TABLE IF NOT EXISTS audit_log (
  id      INTEGER PRIMARY KEY,
  at      INTEGER NOT NULL,
  actor   TEXT NOT NULL DEFAULT '',
  role    TEXT NOT NULL DEFAULT '',
  action  TEXT NOT NULL,
  target  TEXT NOT NULL DEFAULT '',
  detail  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target, at);
CREATE INDEX IF NOT EXISTS idx_audit_actor  ON audit_log(actor, at);
