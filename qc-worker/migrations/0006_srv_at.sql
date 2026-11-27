-- 增量同步（用户 2026-11-27）：设备只拉「上次以后服务器收到过的」记录，不再每分钟读整个板块的索引。
--
-- srv_at = 服务器收到这一次写入（保存 / 删除）的时间，由服务端写 Date.now()，客户端改不了。
-- 为什么不能直接用 updated_at：updated_at 是**设备自己的钟**。离线录入的记录要等有网才推上来，
-- 带的还是当初录入时的旧时间 —— 用 updated_at > 上次同步时间 去筛，这种晚到的记录会被永远漏掉。
--
-- 老记录这一列是 0：它们只会出现在全量拉取里（新设备第一次同步、每次打开页面的第一轮），
-- 增量拉取本来就只管「上次以后」，用不到它们。所以不用回填。
--
-- 顺序：先执行这条迁移，再上线读写这一列的代码。反过来的话新代码 INSERT srv_at 会全站 500。
-- 加列对旧代码无害（worker.js 每条 SQL 都显式列出列名）。
ALTER TABLE reports ADD COLUMN srv_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_reports_srv_at ON reports(srv_at);
