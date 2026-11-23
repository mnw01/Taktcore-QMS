-- 用 Facebook 登录（用户 2026-11-23）。
-- facebook_id 是 Facebook 给「这个用户 + 我们这个应用」的固定编号（app-scoped user id），按它认人。
-- 有的人 Facebook 是用手机号注册的，Meta 不给邮箱，所以 email 可能是空的。
-- 用 Facebook 注册的账号跟 Google 注册的一样 pw 是 "!"，直到本人在「修改密码」里设一个密码。
-- 老账号可以在「修改密码」那一页把 Facebook 绑上（只填 facebook_id，不动别的）。
ALTER TABLE users ADD COLUMN facebook_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_users_facebook_id ON users(facebook_id);
