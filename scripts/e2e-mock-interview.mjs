/**
 * 面談で起きる場面の E2E テスト（ローカル模擬GAS専用・架空データのみ）
 *
 * 本番・テストサイトの GAS には一切接続しない。実行前に次の2つを起動しておく:
 *   node scripts/mock-gas.cjs 8788
 *   MOCK_API_URL=http://localhost:8788/exec node scripts/serve.cjs 8787
 * 実行: node scripts/e2e-mock-interview.mjs
 */
import { chromium } from "playwright";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const MOCK = require("./mock-config.cjs");

const SITE = "http://localhost:8787";
const API = "http://localhost:8788/exec";
const MOCK_ROOT = "http://localhost:8788";

let failures = 0;
function check(cond, label, detail = "") {
  console.log(`${cond ? "  OK " : "  NG "} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures += 1;
}

async function api(action, payload = {}) {
  const body = new URLSearchParams({ token: MOCK.token, action });
  Object.entries(payload).forEach(([k, v]) => body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v)));
  const res = await fetch(API, { method: "POST", body });
  const json = JSON.parse(await res.text());
  if (!json.ok) throw new Error(`${action}: ${json.error} ${json.message || ""}`);
  return json.data;
}

async function guardMock() {
  const env = await (await fetch(`${SITE}/env.js`)).text();
  if (!env.includes(API)) {
    throw new Error("serve.cjs が模擬GASにつながっていません（MOCK_API_URL を指定して起動してください）。中止します。");
  }
}

const KEY = "アウトプット力::探求力"; // 最初の行動指針

function blockSel(key) {
  return `.self-assess[data-assess-key="${key}"]`;
}

async function openViewer(browser, roomId) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", r => {
    if (r.url().startsWith(MOCK_ROOT)) requests.push(`${r.method()} ${r.url()}`);
  });
  page.on("pageerror", e => console.log("    [pageerror]", e.message));
  await page.goto(`${SITE}/viewer.html?room=${roomId}`);
  await page.waitForSelector(blockSel(KEY));
  await page.waitForFunction(() => document.getElementById("loadingOverlay")?.hidden !== false);
  return { ctx, page, requests };
}

async function rate(page, key, who, value) {
  const scope = who === "self" ? `${blockSel(key)} .eval-self` : `${blockSel(key)} .supervisor-block[data-supervisor-index="${who}"]`;
  await page.click(`${scope} .rating-dot[data-rating="${value}"]`);
}

async function typeComment(page, key, who, text) {
  const sel = who === "self"
    ? `${blockSel(key)} .self-comment`
    : `${blockSel(key)} .supervisor-block[data-supervisor-index="${who}"] .supervisor-comment`;
  await page.fill(sel, text);
}

async function saveAll(page) {
  await page.click("#saveAllBtn");
  await page.waitForFunction(() => {
    const btn = document.getElementById("saveAllBtn");
    const toast = document.getElementById("saveToast").textContent || "";
    return !btn.disabled && !toast.startsWith("保存中");
  });
  return await page.textContent("#saveToast");
}

// 項目の上司コメントのすぐ下にある「保存」ボタンで保存する
async function saveItem(page, key) {
  const sel = `.self-assess[data-assess-key="${key}"] [data-save-item]`;
  await page.locator(sel).scrollIntoViewIfNeeded();
  await page.click(sel);
  await page.waitForFunction(s => {
    const btn = document.querySelector(s);
    const toast = document.getElementById("saveToast").textContent || "";
    return btn && !btn.disabled && !toast.startsWith("保存中");
  }, sel);
  return await page.textContent("#saveToast");
}

function rowsOf(dump, roomId, itemKey) {
  const [header, ...rows] = dump.assessments;
  const ix = n => header.indexOf(n);
  return rows
    .filter(r => r[ix("room_id")] === roomId && r[ix("item_key")] === itemKey)
    .map(r => ({ role: r[ix("evaluator_role")], sidx: Number(r[ix("supervisor_index")]), name: r[ix("supervisor_name")], rating: Number(r[ix("rating")] || 0), comment: r[ix("comment")] }));
}

async function dump() {
  return await (await fetch(`${MOCK_ROOT}/__dump`)).json();
}

async function main() {
  await guardMock();
  await fetch(`${MOCK_ROOT}/__reset`);
  const browser = await chromium.launch({ headless: true });

  // テスト用の架空ルーム（上司2人）
  const room = await api("createRoom", { employeeName: "架空 社員太郎", gradeTierIndex: 2, gradeRank: "M", managerName: "架空 上司A" });
  const roomId = room.roomId;

  // ---------------------------------------------------------------
  console.log("\n[場面1] 上司Aと上司Bが同じ項目に入力し、ほぼ同時に保存");
  // ---------------------------------------------------------------
  const A = await openViewer(browser, roomId);
  // 上司2人目の枠を用意（「上司を追加」）
  A.page.once("dialog", d => d.accept("架空 上司B"));
  await A.page.click("#addSupervisorAllBtn");
  await A.page.waitForSelector(`${blockSel(KEY)} .supervisor-block[data-supervisor-index="1"]`);
  const B = await openViewer(browser, roomId);
  B.page.once("dialog", d => d.accept("架空 上司B"));
  await B.page.click("#addSupervisorAllBtn");
  await B.page.waitForSelector(`${blockSel(KEY)} .supervisor-block[data-supervisor-index="1"]`);

  await rate(A.page, KEY, 0, 3);
  await typeComment(A.page, KEY, 0, "上司Aのコメント\n改行した2行目");
  await rate(B.page, KEY, 1, 4);
  await typeComment(B.page, KEY, 1, "上司Bのコメント");
  A.requests.length = 0;
  const [toastA, toastB] = await Promise.all([saveAll(A.page), saveAll(B.page)]);
  let rows = rowsOf(await dump(), roomId, KEY);
  const a0 = rows.find(r => r.role === "manager" && r.sidx === 0);
  const b1 = rows.find(r => r.role === "manager" && r.sidx === 1);
  check(a0?.rating === 3 && a0?.comment === "上司Aのコメント\n改行した2行目", "上司Aの点数・コメント（改行含む）が残る", JSON.stringify(a0));
  check(b1?.rating === 4 && b1?.comment === "上司Bのコメント", "上司Bの点数・コメントが残る", JSON.stringify(b1));
  check(/保存済み/.test(toastA) && /保存済み/.test(toastB), "両方の画面に「保存済み」と表示", `A:${toastA} / B:${toastB}`);
  const saveReqs = A.requests.filter(r => r.startsWith("POST"));
  check(saveReqs.length === 1, "保存1回の通信が1回で完了（確認のための再読み込みなし）", saveReqs.join(", "));
  const statusA = await A.page.textContent(`${blockSel(KEY)} .save-status`);
  check(/保存済/.test(statusA), "項目の状態表示が保存済になる", statusA);

  // 同じ欄（上司A の欄）を、古い画面のまま別の画面で書き換えて保存 → 上書きしない
  const A2 = await openViewer(browser, roomId); // A の保存後に開いた画面
  const Bstale = B; // B の画面は A の保存前の上司1欄を持っている
  await typeComment(Bstale.page, KEY, 0, "Bが上司A欄を古い前提で書き換え");
  const toastConflict = await saveAll(Bstale.page);
  rows = rowsOf(await dump(), roomId, KEY);
  check(rows.find(r => r.role === "manager" && r.sidx === 0)?.comment === "上司Aのコメント\n改行した2行目", "古い画面からの保存で上司Aの保存内容を上書きしない", toastConflict);
  const keptDraft = await Bstale.page.inputValue(`${blockSel(KEY)} .supervisor-block[data-supervisor-index="0"] .supervisor-comment`);
  check(keptDraft === "Bが上司A欄を古い前提で書き換え", "競合しても入力した文章は画面に残る");
  const conflictShown = await Bstale.page.locator(`${blockSel(KEY)} .latest-entry.is-conflict`).count();
  check(conflictShown === 1, "競合した欄に、保存済みの最新内容と注意が表示される");
  await A2.ctx.close();
  await A.ctx.close();
  await B.ctx.close();

  // ---------------------------------------------------------------
  console.log("\n[場面2] Aが保存した後、Bが書きかけの状態で「最新の評価を表示」");
  // ---------------------------------------------------------------
  const KEY2 = "アウトプット力::独自性";
  const A3 = await openViewer(browser, roomId);
  const B3 = await openViewer(browser, roomId);
  // B: 自分の欄（上司2）に書きかけ。カーソルを途中に置く
  const bTa = `${blockSel(KEY2)} .supervisor-block[data-supervisor-index="1"] .supervisor-comment`;
  await B3.page.fill(bTa, "Bの書きかけコメント");
  await B3.page.evaluate(sel => {
    const ta = document.querySelector(sel);
    ta.focus();
    ta.setSelectionRange(3, 3);
  }, bTa);
  // A: 上司1欄を入力して保存
  await rate(A3.page, KEY2, 0, 2);
  await typeComment(A3.page, KEY2, 0, "Aが保存した最新コメント");
  await saveAll(A3.page);
  const latestBtn = `${blockSel(KEY2)} [data-show-latest]`;
  await B3.page.locator(latestBtn).scrollIntoViewIfNeeded();
  const topOf = sel => B3.page.evaluate(s => document.querySelector(s).getBoundingClientRect().top, sel);
  const btnTopBefore = await topOf(latestBtn);
  const reqBefore = B3.requests.length;
  await B3.page.click(`${blockSel(KEY2)} [data-show-latest]`);
  await B3.page.waitForSelector(`${blockSel(KEY2)} [data-latest-saved]`);
  const navigations = B3.requests.slice(reqBefore).filter(r => !r.includes("/exec"));
  check(navigations.length === 0, "ページ全体の再読み込みなし");
  const aVisible = await B3.page.inputValue(`${blockSel(KEY2)} .supervisor-block[data-supervisor-index="0"] .supervisor-comment`);
  check(aVisible === "Aが保存した最新コメント", "Bの画面の上司1欄にAの最新コメントが反映", aVisible);
  const aRating = await B3.page.getAttribute(`${blockSel(KEY2)} .supervisor-block[data-supervisor-index="0"] .rating-dot.active`, "data-rating");
  check(aRating === "2", "Bの画面にAの最新の点数が反映", aRating);
  const latestText = await B3.page.textContent(`${blockSel(KEY2)} [data-latest-saved]`);
  check(latestText.includes("Aが保存した最新コメント"), "比較パネルにAの保存済みコメントが表示");
  const draft = await B3.page.inputValue(bTa);
  check(draft === "Bの書きかけコメント", "Bの書きかけコメントが残る", draft);
  const caret = await B3.page.evaluate(sel => document.querySelector(sel).selectionStart, bTa);
  check(caret === 3, "Bの書きかけ欄の入力位置（カーソル位置）が残る", String(caret));
  const btnTopAfter = await topOf(latestBtn);
  check(Math.abs(btnTopAfter - btnTopBefore) < 2, "押したボタン（入力欄のすぐ下）の画面上の位置が変わらない", `${btnTopBefore} → ${btnTopAfter}`);
  const latestBtnText = await B3.page.textContent(latestBtn);
  check(latestBtnText === "最新の評価を表示", "取得後はボタンが元の表示に戻る", latestBtnText);
  const btnOrder = await B3.page.evaluate(s => {
    const block = document.querySelector(s);
    const lastComment = [...block.querySelectorAll(".supervisor-comment")].pop();
    const save = block.querySelector("[data-save-item]");
    return Boolean(lastComment.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING);
  }, blockSel(KEY2));
  check(btnOrder, "「保存」ボタンが上司コメント欄の下にある");
  // B がそのまま（項目の「保存」ボタンで）保存しても A の内容は残る
  await saveItem(B3.page, KEY2);
  rows = rowsOf(await dump(), roomId, KEY2);
  check(rows.find(r => r.sidx === 0 && r.role === "manager")?.comment === "Aが保存した最新コメント" &&
    rows.find(r => r.sidx === 1 && r.role === "manager")?.comment === "Bの書きかけコメント", "続けてBが保存してもAの内容は残り、Bの内容も保存される");

  // 通信失敗 → 入力が残り、再試行できる
  await typeComment(B3.page, KEY2, 1, "通信失敗テストのコメント");
  await fetch(`${MOCK_ROOT}/__fail?n=1`);
  const failToast = await saveAll(B3.page);
  check(/失敗/.test(failToast), "通信失敗時に「失敗」と表示", failToast);
  check((await B3.page.inputValue(bTa)) === "通信失敗テストのコメント", "失敗しても入力した文章は残る");
  const retryToast = await saveItem(B3.page, KEY2);
  rows = rowsOf(await dump(), roomId, KEY2);
  check(/保存済み/.test(retryToast) && rows.find(r => r.sidx === 1 && r.role === "manager")?.comment === "通信失敗テストのコメント", "そのまま再試行すると保存できる", retryToast);
  await A3.ctx.close();
  await B3.ctx.close();

  // ---------------------------------------------------------------
  console.log("\n[場面3] 本人4・上司3と4 → チャートの同じ項目に赤4・青3.5（未入力ケースも）");
  // ---------------------------------------------------------------
  const room3 = await api("createRoom", { employeeName: "架空 社員花子", gradeTierIndex: 2, gradeRank: "L", managerName: "架空 上司A" });
  const items = [
    // 中項目「探求」相当（アウトプット力の1つ目の中項目）: 本人4, 上司3と4
    { itemKey: "アウトプット力::探求力", self: 4, sups: [3, 4] },
    // 考える力の1項目: 本人3, 上司1人だけ 5（もう1人は未入力）
    { itemKey: null, cat: "考える力", self: 3, sups: [5, 0] }
  ];
  const data = await (async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${SITE}/viewer.html?room=${room3.roomId}`);
    const d = await page.evaluate(() => window.GUIDELINE_DATA);
    await page.context().close();
    return d;
  })();
  const firstOf = cat => data.find(d => d.category === cat);
  items[1].itemKey = `考える力::${firstOf("考える力").item}`;
  const rowsToSave = [];
  items.forEach(it => {
    const d = data.find(x => `${x.category}::${x.item}` === it.itemKey);
    const base = { itemKey: it.itemKey, category: d.category, middle: d.middle, item: d.item };
    rowsToSave.push({ ...base, evaluatorRole: "employee", supervisorIndex: 0, supervisorName: "", rating: it.self, comment: "" });
    it.sups.forEach((v, i) => rowsToSave.push({ ...base, evaluatorRole: "manager", supervisorIndex: i, supervisorName: i ? "架空 上司B" : "架空 上司A", rating: v, comment: v ? "" : "" }));
  });
  await api("saveAssessmentBatch", { roomId: room3.roomId, rowsJson: JSON.stringify(rowsToSave) });
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 1200 } });
  const p3 = await ctx3.newPage();
  await p3.goto(`${SITE}/insights.html?room=${room3.roomId}`);
  await p3.waitForFunction(() => window.Chart && Chart.getChart(document.getElementById("radarChart")));
  const chart = await p3.evaluate(() => {
    const c = Chart.getChart(document.getElementById("radarChart"));
    return {
      labels: c.data.labels,
      sets: c.data.datasets.map(ds => ({ label: ds.label, data: ds.data, color: ds.borderColor, pointBg: ds.pointBackgroundColor }))
    };
  });
  const midOutput = firstOf("アウトプット力").middle;
  const midThink = firstOf("考える力").middle;
  const iO = chart.labels.indexOf(midOutput);
  const iT = chart.labels.indexOf(midThink);
  const red = chart.sets.find(s => s.label === "本人評価");
  const blue = chart.sets.find(s => s.label === "上司2人の平均");
  check(Boolean(red && blue), "凡例に「本人評価」「上司2人の平均」", chart.sets.map(s => s.label).join(" / "));
  check(red?.color === "#d63c3c" && blue?.color === "#2563c9", "本人＝赤、上司平均＝青", `${red?.color} / ${blue?.color}`);
  check(red?.data[iO] === 4 && blue?.data[iO] === 3.5, `「${midOutput}」で赤4・青3.5`, `赤${red?.data[iO]} 青${blue?.data[iO]}`);
  check(blue?.data[iT] === 5 && blue?.pointBg[iT] === "#fff", `上司1名だけ入力の「${midThink}」は青5を白抜きで表示（0点で平均しない）`, `青${blue?.data[iT]} 点の塗り${blue?.pointBg[iT]}`);
  const unrated = chart.labels.map((l, i) => i).filter(i => i !== iO && i !== iT);
  check(unrated.every(i => red.data[i] === null && blue.data[i] === null), "未入力の中項目は0点ではなく空欄（線を描かない）");
  const note = await p3.textContent(".chart-note");
  check(note.includes("白抜き"), "チャート下に白抜きの点の説明", note.trim());
  const tableText = await p3.textContent("#itemTableBody");
  check(tableText.includes("5（1名）"), "項目別の表で上司1名分の点数に「（1名）」", "");
  await p3.screenshot({ path: process.env.E2E_SHOT || "e2e-insights.png", fullPage: false });
  await ctx3.close();

  // ---------------------------------------------------------------
  console.log("\n[場面4] 以前の形式のルームを「未分類」から別フォルダへ移動");
  // ---------------------------------------------------------------
  const before = await api("getAssessment", { roomId: "legacy01" });
  const ctx4 = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const p4 = await ctx4.newPage();
  p4.on("pageerror", e => console.log("    [pageerror]", e.message));
  await p4.goto(`${SITE}/top.html`);
  await p4.fill("#authPassword", MOCK.password);
  await p4.press("#authPassword", "Enter");
  await p4.waitForSelector('tbody.folder-group[data-folder=""] .folder-toggle');
  const unsortedText = await p4.textContent('tbody.folder-group[data-folder=""]');
  check(unsortedText.includes("未分類") && unsortedText.includes("テスト 旧形式"), "フォルダ未設定の既存ルームが「未分類」に表示");
  const legacyGrade = await p4.textContent('tbody.folder-group[data-folder=""] tr.room-row:has(td.mono:text-is("legacy01")) td:nth-child(3)');
  check(legacyGrade.trim() === "スタメン", "以前の形式のルームの職級が正しく表示（育成にならない）", legacyGrade.trim());
  p4.once("dialog", d => d.accept("2026年度上期評価"));
  await p4.click("#newFolderBtn");
  await p4.waitForSelector('tbody.folder-group[data-folder="2026年度上期評価"]');
  await p4.check('input.room-check[value="legacy01"]');
  await p4.selectOption("#moveFolderSelect", "2026年度上期評価");
  p4.once("dialog", d => d.accept());
  await p4.click("#moveRoomsBtn");
  await p4.waitForSelector('tbody.folder-group[data-folder="2026年度上期評価"] input.room-check[value="legacy01"]');
  const href = await p4.getAttribute('tbody.folder-group[data-folder="2026年度上期評価"] tr.room-row:has(input[value="legacy01"]) a', "href");
  check(href === `${SITE}/viewer.html?room=legacy01`, "移動後も同じURL", href);
  const after = await api("getAssessment", { roomId: "legacy01" });
  const strip = a => JSON.stringify(a.assessments);
  check(strip(before) === strip(after), "移動の前後で過去の点数・コメントが完全一致");
  check(after.room.updatedAt === before.room.updatedAt, "移動しても更新日時は変わらない");
  // 移動後の URL で開いて、過去の評価が表示されるか
  await p4.goto(href);
  await p4.waitForSelector(blockSel(KEY));
  const legacySelf = await p4.inputValue(`${blockSel(KEY)} .self-comment`);
  check(legacySelf === "旧形式の本人コメント1\n2行目", "移動後のURLで開くと過去のコメントが表示される", JSON.stringify(legacySelf));
  // 以前の形式のルームに追加入力できる
  await rate(p4, KEY, 1 === 1 ? "self" : 0, 5);
  const t4 = await saveAll(p4);
  const legacyRows = rowsOf(await dump(), "legacy01", KEY);
  check(/保存済み/.test(t4) && legacyRows.find(r => r.role === "employee")?.rating === 5 &&
    legacyRows.find(r => r.role === "manager" && r.sidx === 0)?.comment === "旧形式の上司コメント1", "以前の形式のルームに追加入力でき、上司の既存コメントは残る");
  // フォルダを開いた状態で新しいルームを作ると、その中に作成される
  await p4.goto(`${SITE}/top.html`);
  await p4.waitForSelector('tbody.folder-group[data-folder="2026年度上期評価"]');
  const folderSel = await p4.inputValue("#createFolderSelect");
  check(folderSel === "2026年度上期評価", "開いているフォルダが作成先に選ばれている", folderSel);
  await p4.fill("#employeeName", "架空 新規三郎");
  await p4.click("#createRoomBtn");
  await p4.waitForSelector('tbody.folder-group[data-folder="2026年度上期評価"] tr.room-row:has-text("架空 新規三郎")');
  check(true, "新しいルームが開いていたフォルダの中に作成される");
  await p4.screenshot({ path: process.env.E2E_SHOT_TOP || "e2e-top.png", fullPage: true });
  await ctx4.close();

  await browser.close();
  console.log(failures ? `\n失敗 ${failures} 件` : "\nすべて成功");
  process.exit(failures ? 1 : 0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
