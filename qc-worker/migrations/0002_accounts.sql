-- 个人账号（用户 2026-11-21）：用户名 + 密码，凭邀请码自己注册，默认观察者，
-- 管理员在「用户管理」里改角色、停用、重置密码。共用口令照旧能登，两套并行。
--
-- 密码只存 PBKDF2 的结果（"pbkdf2-sha256$迭代$盐$哈希"），原文谁也拿不到。
-- ver：改密码 / 重置密码时 +1，令牌里带着这个数，对不上的旧会话一律作废。
-- fails / lock_until：连续输错 5 次锁 15 分钟。
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  username    TEXT NOT NULL,
  uname_key   TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL DEFAULT '',
  pw          TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'viewer',
  disabled    INTEGER NOT NULL DEFAULT 0,
  must_change INTEGER NOT NULL DEFAULT 0,
  ver         INTEGER NOT NULL DEFAULT 1,
  fails       INTEGER NOT NULL DEFAULT 0,
  lock_until  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL DEFAULT 0
);

-- 每条记录谁建的、最后谁改的（服务端按当前会话写，客户端伪造不了）。
-- 值：个人账号写用户名；共用口令写 "@qc" / "@admin"；画图服务写 "@agent"。
-- 用户名不允许 @ 开头，两类不会撞。这一版之前的老记录是空串。
-- 只在服务端查得到，界面上不显示（用户 2026-11-21：「服务器有就行了，能查到就行」）。
ALTER TABLE reports ADD COLUMN created_by TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN updated_by TEXT NOT NULL DEFAULT '';
