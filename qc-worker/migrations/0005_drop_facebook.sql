-- 撤掉「用 Facebook 登录」（用户 2026-11-23）：Meta 要公司验证 + 应用审核才让发布，用户决定不做，只留 Google。
-- 0004 加的 facebook_id 删掉（删的时候没有任何账号绑着 Facebook）。
-- 顺序：先上线不再读这一列的代码，再执行这条迁移 —— 反过来的话，旧代码 SELECT facebook_id 会全站 500。
DROP INDEX IF EXISTS idx_users_facebook_id;
ALTER TABLE users DROP COLUMN facebook_id;
