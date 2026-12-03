// 簡易静的サーバー（動作確認用）: node scripts/serve.cjs [port]
//
// 模擬GASにつなぐ場合（本番のGASには接続しない）:
//   MOCK_API_URL=http://localhost:8788/exec node scripts/serve.cjs 8787
//   → /env.js の apiUrl / apiToken / パスワードを模擬環境用に差し替えて配信する（env.js 自体は変更しない）
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const port = Number(process.argv[2] || 8787);
const mockApiUrl = String(process.env.MOCK_API_URL || "").trim();
// ENV_FILE=env.test-site.js のように指定すると、/env.js としてそのファイルを配信する（テスト用GASでの確認用）
const envFile = String(process.env.ENV_FILE || "").trim();
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon"
};

function mockEnvOverride() {
  const mock = require("./mock-config.cjs");
  const o = {
    id: "local-mock",
    label: "ローカル模擬",
    title: "行動指針ビューア（ローカル模擬）",
    storageKey: "rhr-guideline-mock-assessment",
    userNameKey: "rhr-guideline-mock-user-name",
    myGradeKey: "rhr-guideline-mock-my-grade",
    authSessionKey: "rhr_guideline_auth_mock",
    minutesKey: "rhr-guideline-mock-mtg-minutes",
    accessPasswordHash: mock.passwordHash,
    apiUrl: mockApiUrl,
    apiToken: mock.token
  };
  return `\n/* serve.cjs: 模擬GAS接続（本番には接続しません） */\nwindow.APP_ENV = Object.assign({}, window.APP_ENV, ${JSON.stringify(o)});\n`;
}

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = path.join(root, urlPath === "/" ? "index.html" : urlPath);
    if (envFile && urlPath === "/env.js") file = path.join(root, envFile);
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404).end("not found");
        return;
      }
      let out = buf;
      if (mockApiUrl && urlPath === "/env.js") {
        out = Buffer.concat([buf, Buffer.from(mockEnvOverride(), "utf8")]);
      }
      res.writeHead(200, {
        "Content-Type": mime[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store"
      });
      res.end(out);
    });
  })
  .listen(port, () =>
    console.log(
      `serving ${root} on http://localhost:${port}` +
        (mockApiUrl ? ` (API → 模擬GAS ${mockApiUrl})` : "") +
        (envFile ? ` (env.js → ${envFile})` : "")
    )
  );
