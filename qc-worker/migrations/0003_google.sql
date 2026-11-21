-- 用 Google 账号登录（用户 2026-11-21）。
-- google_sub 是 Google 给每个账号的固定编号（换邮箱也不变），按它认人；email 只用来显示。
-- 用 Google 注册的账号 pw 是 "!"（任何密码都对不上），只能走 Google 登录，
-- 直到本人在「修改密码」里设一个密码（或管理员重置）—— 之后用户名 + 密码也能登，
-- 在国内打不开 Google 时用得上。
ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN google_sub TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub);
