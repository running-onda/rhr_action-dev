/**
 * ローカル専用の模擬 GAS サーバー（本番・テストの GAS / スプレッドシートには一切接続しない）
 *
 * - gas/Code.gs をそのまま読み込み、SpreadsheetApp などを「メモリ上の表」で代用して動かす
 * - 本物の GAS と同じく、CORS プリフライト（OPTIONS）は拒否し、通常の POST / GET には
 *   Access-Control-Allow-Origin: * を返す（ブラウザから見た挙動を本番に近づけるため）
 * - 架空のテストデータ（以前の形式のルームを含む）で起動する
 *
 * 実行: node scripts/mock-gas.cjs [port]        （既定 8788）
 * 環境変数:
 *   MOCK_LATENCY_MS … 各リクエストに足す待ち時間（GAS の遅さを再現。既定 0）
 * テスト用エンドポイント（模擬サーバーのみ）:
 *   GET /__dump  … 全シートの中身を JSON で返す
 *   GET /__reset … 初期データに戻す
 *   GET /__fail?n=1 … 次の n 件の書き込みリクエストを通信失敗（500）にする
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PORT = Number(process.argv[2] || 8788);
const LATENCY = Number(process.env.MOCK_LATENCY_MS || 0);
const MOCK = require("./mock-config.cjs");

// ---------------------------------------------------------------
// メモリ上のスプレッドシート
// ---------------------------------------------------------------
class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    Object.assign(this, { sheet, row, col, numRows, numCols });
  }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const src = this.sheet.data[this.row - 1 + r] || [];
      const line = [];
      for (let c = 0; c < this.numCols; c++) {
        const v = src[this.col - 1 + c];
        line.push(v === undefined || v === null ? "" : v);
      }
      out.push(line);
    }
    return out;
  }
  setValues(values) {
    if (values.length !== this.numRows) throw new Error("setValues: row count mismatch");
    values.forEach((line, r) => {
      if (line.length !== this.numCols) throw new Error("setValues: column count mismatch");
      const rowIdx = this.row - 1 + r;
      while (this.sheet.data.length <= rowIdx) this.sheet.data.push([]);
      line.forEach((v, c) => {
        this.sheet.data[rowIdx][this.col - 1 + c] = v;
      });
    });
    return this;
  }
  setValue(v) {
    return this.setValues([[v]]);
  }
}

class FakeSheet {
  constructor(name, data) {
    this.name = name;
    this.data = data || [];
  }
  getLastRow() {
    return this.data.length;
  }
  getLastColumn() {
    return this.data.reduce((m, r) => Math.max(m, r.length), 0);
  }
  getDataRange() {
    return new FakeRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1));
  }
  getRange(row, col, numRows = 1, numCols = 1) {
    return new FakeRange(this, row, col, numRows, numCols);
  }
  appendRow(row) {
    this.data.push(row.slice());
    return this;
  }
  deleteRow(rowNum) {
    this.data.splice(rowNum - 1, 1);
  }
}

class FakeSpreadsheet {
  constructor() {
    this.sheets = new Map();
  }
  getSheetByName(name) {
    return this.sheets.get(name) || null;
  }
  insertSheet(name) {
    const sh = new FakeSheet(name, []);
    this.sheets.set(name, sh);
    return sh;
  }
}

let ss = null;

// ---------------------------------------------------------------
// 架空の初期データ
// ---------------------------------------------------------------
function loadGuidelineItems() {
  const src = fs.readFileSync(path.join(ROOT, "guideline-data.js"), "utf8");
  const sandbox = { window: {} };
  new Function("window", src)(sandbox.window);
  return sandbox.window.GUIDELINE_DATA.map(d => ({
    itemKey: `${d.category}::${d.item}`,
    category: d.category,
    middle: d.middle,
    item: d.item
  }));
}

function seed() {
  ss = new FakeSpreadsheet();
  const items = loadGuidelineItems();
  const d = s => new Date(s);

  // 以前の形式: rooms シートが初期8列だけ（職級ティア列・フォルダ列なし）
  const rooms = ss.insertSheet("rooms");
  rooms.data = [
    ["room_id", "employee_name", "grade_index", "grade_name", "manager_name", "status", "created_at", "updated_at"],
    ["legacy01", "テスト 旧形式", 2, "スタメン", "架空 上司一郎", "active", d("2026-05-10T10:00:00+09:00"), d("2026-05-20T15:30:00+09:00")],
    ["legacy02", "テスト 旧形式二", 1, "ファーム", "架空 上司一郎", "active", d("2026-05-11T10:00:00+09:00"), d("2026-05-21T11:00:00+09:00")]
  ];

  const assessments = ss.insertSheet("assessments");
  assessments.data = [
    ["pk", "room_id", "item_key", "category", "middle", "item", "evaluator_role", "supervisor_index", "supervisor_name", "rating", "comment", "updated_at"]
  ];
  const pushRow = (roomId, it, role, sidx, name, rating, comment, at) => {
    assessments.data.push([
      [roomId, it.itemKey, role, String(sidx)].join("||"),
      roomId, it.itemKey, it.category, it.middle, it.item, role, sidx, name, rating, comment, d(at)
    ]);
  };
  // legacy01: 本人と上司1人目だけ（旧形式）。3項目に入力済み
  pushRow("legacy01", items[0], "employee", 0, "", 4, "旧形式の本人コメント1\n2行目", "2026-05-20T15:00:00+09:00");
  pushRow("legacy01", items[0], "manager", 0, "架空 上司一郎", 3, "旧形式の上司コメント1", "2026-05-20T15:10:00+09:00");
  pushRow("legacy01", items[1], "employee", 0, "", 3, "旧形式の本人コメント2", "2026-05-20T15:01:00+09:00");
  pushRow("legacy01", items[1], "manager", 0, "架空 上司一郎", 4, "", "2026-05-20T15:11:00+09:00");
  pushRow("legacy01", items[4], "employee", 0, "", 5, "", "2026-05-20T15:02:00+09:00");
  // legacy02: 上司2人分
  pushRow("legacy02", items[2], "employee", 0, "", 2, "旧形式二の本人", "2026-05-21T10:00:00+09:00");
  pushRow("legacy02", items[2], "manager", 0, "架空 上司一郎", 3, "上司1", "2026-05-21T10:10:00+09:00");
  pushRow("legacy02", items[2], "manager", 1, "架空 上司二郎", 4, "上司2", "2026-05-21T10:20:00+09:00");

  ss.insertSheet("members").data = [["email", "name", "role"]];
  ss.insertSheet("settings").data = [["key", "value"]];
}

// ---------------------------------------------------------------
// Code.gs をメモリ上のスプレッドシートで動かす
// ---------------------------------------------------------------
function loadGas() {
  const code = fs.readFileSync(path.join(ROOT, "gas", "Code.gs"), "utf8");
  const ContentService = {
    MimeType: { JSON: "application/json", JAVASCRIPT: "application/javascript" },
    createTextOutput(text) {
      const out = {
        text,
        mime: "text/plain",
        setMimeType(m) {
          out.mime = m;
          return out;
        }
      };
      return out;
    }
  };
  const SpreadsheetApp = { openById: () => ss };
  const LockService = { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) };
  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: k => ({ API_TOKEN: MOCK.token, SPREADSHEET_ID: "mock-spreadsheet" })[k] || null
    })
  };
  const DriveApp = { getFileById: () => ({ getName: () => "RHR_行動指針_評定API", setName() {} }) };
  const ScriptApp = { getScriptId: () => "mock-script" };
  const factory = new Function(
    "ContentService", "SpreadsheetApp", "LockService", "PropertiesService", "DriveApp", "ScriptApp",
    `${code}\nreturn { doGet, doPost };`
  );
  return factory(ContentService, SpreadsheetApp, LockService, PropertiesService, DriveApp, ScriptApp);
}

function parseQs(qs) {
  const out = {};
  new URLSearchParams(qs || "").forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

let failNext = 0;
const WRITE_ACTIONS = new Set(["saveAssessment", "saveAssessmentBatch", "deleteRoom", "updateRoomGrade", "createRoom", "createFolder", "moveRooms"]);

function dumpSheets() {
  const out = {};
  ss.sheets.forEach((sh, name) => {
    out[name] = sh.data.map(r => r.map(v => (v instanceof Date ? v.toISOString() : v)));
  });
  return out;
}

seed();

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__dump") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify(dumpSheets()));
      return;
    }
    if (url.pathname === "/__reset") {
      seed();
      failNext = 0;
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" }).end("reset");
      return;
    }
    if (url.pathname === "/__fail") {
      failNext = Number(url.searchParams.get("n") || 1);
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" }).end(`fail next ${failNext}`);
      return;
    }

    // 本物の GAS はプリフライトに CORS ヘッダーを返さない
    if (req.method === "OPTIONS") {
      res.writeHead(405).end();
      return;
    }

    let body = "";
    req.on("data", c => (body += c));
    req.on("end", () => {
      setTimeout(() => {
        const gas = loadGas(); // 毎回読み直す（Code.gs を編集したらそのまま反映）
        const query = parseQs(url.search);
        let out;
        try {
          if (req.method === "GET") {
            out = gas.doGet({ parameter: query });
          } else {
            const type = String(req.headers["content-type"] || "");
            const parameter = { ...query };
            if (type.includes("application/x-www-form-urlencoded")) Object.assign(parameter, parseQs(body));
            const action = parameter.action || (() => {
              try { return JSON.parse(body).action; } catch { return ""; }
            })();
            if (failNext > 0 && WRITE_ACTIONS.has(action)) {
              failNext -= 1;
              res.writeHead(500, { "Access-Control-Allow-Origin": "*" }).end("simulated failure");
              return;
            }
            out = gas.doPost({ parameter, postData: { contents: body, type: type.split(";")[0] } });
          }
        } catch (e) {
          res.writeHead(500, { "Access-Control-Allow-Origin": "*" }).end(String(e && e.stack || e));
          return;
        }
        res.writeHead(200, {
          "Content-Type": `${out.mime}; charset=utf-8`,
          "Access-Control-Allow-Origin": "*"
        });
        res.end(out.text);
      }, LATENCY);
    });
  })
  .listen(PORT, () => console.log(`mock GAS (in-memory, fictional data) on http://localhost:${PORT}/exec`));
