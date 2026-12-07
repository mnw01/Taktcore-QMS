/* 注入到每个 HTML 响应：碰到登录页就自动登录再回来。
   真正的测试逻辑在 demo 页自己的 bootstrap 里。 */
(function () {
  /* 登录用 参考资料/serve-test.mjs 启动时建的检验员测试账号 harnessqc / test1234（本机测试值）。
     检验员 / 管理员共用口令 2026-11-23 起停用，后端只认个人账号。 */
  if (document.getElementById("f") && document.getElementById("p")) {
    fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "harnessqc", password: "test1234" }),
    }).then((r) => {
      if (r.ok) location.replace("/");
      else document.title = "DEMO:login-failed-" + r.status;
    });
  }
})();
