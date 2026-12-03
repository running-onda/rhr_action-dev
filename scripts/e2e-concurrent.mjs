/**
 * 複数評価者の同時入力・保存 E2E テスト
 * - テスト専用ルームを新規作成して実施（既存データには一切触れない）
 * - ブラウザA: 本人評価を入力し個別保存
 * - ブラウザB: Aの保存前に読み込んだ古い状態から上司評価を入力し「すべてを保存」
 * - 検証: Bの保存でAの本人評価が消えないこと / 双方にポーリングで相互反映されること
 * 実行: node scripts/serve.cjs 8787 を起動した状態で node scripts/e2e-concurrent.mjs
 */
import { chromium } from "playwright";

const API_URL =
  "https://script.google.com/macros/s/AKfycbyBWrz0NatEn8x-y20IB8mkQ4lJ3_yhohOe5LV2aW7ak_7C1mIGLUsQFLody0nKcXjGcQ/exec";
const TOKEN = "rhr2026_guideline_runninghomeruninc_2014-2026";
const SITE = "http://localhost:8787";

async function api(action, payload = {}) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: TOKEN, action, ...payload })
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`${action}: ${json.error} ${json.message || ""}`);
  return json.data;
}

const SELF_COMMENT = "E2E-本人コメント-" + Date.now();
const SUP_COMMENT = "E2E-上司Bコメント-" + Date.now();

async function main() {
  const room = await api("createRoom", {
    employeeName: "E2E同時編集テスト",
    gradeIndex: 2,
    gradeName: "スタメン",
    managerName: "上司A"
  });
  const roomId = room.roomId;
  console.log("test room:", roomId);

  const browser = await chromium.launch({ headless: true });
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  for (const [name, p] of [["A", pageA], ["B", pageB]]) {
    p.on("dialog", async d => {
      console.error(`ALERT(${name}):`, d.message());
      await d.dismiss();
    });
    p.on("console", m => {
      if (m.type() === "error") console.error(`console(${name}):`, m.text());
    });
  }

  const url = `${SITE}/viewer.html?room=${roomId}`;
  await pageA.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  await pageA.waitForSelector(".self-assess[data-assess-key]", { timeout: 30000 });
  // B も先に読み込む（= Aの保存内容を知らない「古い画面」を再現）
  await pageB.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  await pageB.waitForSelector(".self-assess[data-assess-key]", { timeout: 30000 });

  const firstA = pageA.locator(".self-assess[data-assess-key]").first();
  const firstB = pageB.locator(".self-assess[data-assess-key]").first();
  const itemKey = await firstA.getAttribute("data-assess-key");
  console.log("target item:", itemKey);

  // --- A: 本人評価を入力して個別保存 ---
  await firstA.locator(".eval-self .rating-dot[data-rating='3']").click();
  await firstA.locator(".self-comment").fill(SELF_COMMENT);
  const tA = Date.now();
  await firstA.locator(".eval-self .btn-block-save").click();
  await pageA.waitForSelector(".self-assess >> nth=0 >> .eval-self .block-save-status.ok", { timeout: 30000 });
  console.log(`A per-block save OK in ${Date.now() - tA}ms`);

  // --- B: 古い状態のまま上司評価を入力して「すべてを保存」 ---
  const supB = firstB.locator(".supervisor-block[data-supervisor-index='0']");
  await supB.locator(".supervisor-name").fill("上司B");
  await supB.locator(".rating-dot[data-rating='4']").click();
  await supB.locator(".supervisor-comment").fill(SUP_COMMENT);
  const tB = Date.now();
  await pageB.locator("#saveAllBtn").click();
  await pageB.waitForFunction(
    () => document.getElementById("saveToast")?.textContent.startsWith("保存しました"),
    { timeout: 60000 }
  );
  console.log(`B save-all OK in ${Date.now() - tB}ms`);

  // --- API検証: Bの保存でAの本人評価が消えていないこと ---
  const data = await api("getAssessment", { roomId });
  const saved = data.assessments[itemKey] || {};
  const selfOk = Number(saved.selfRating) === 3 && saved.selfComment === SELF_COMMENT;
  const supOk =
    Array.isArray(saved.supervisors) &&
    Number(saved.supervisors[0]?.rating) === 4 &&
    saved.supervisors[0]?.comment === SUP_COMMENT;
  console.log("API check:", { selfOk, supOk, saved: JSON.stringify(saved).slice(0, 300) });

  // --- リアルタイム反映: Aの画面にBの上司評価が自動反映される（ポーリング） ---
  const tPollA = Date.now();
  await pageA.waitForFunction(
    expected => {
      const block = document.querySelector(".self-assess[data-assess-key]");
      const ta = block?.querySelector(".supervisor-block .supervisor-comment");
      return ta && ta.value === expected;
    },
    SUP_COMMENT,
    { timeout: 60000 }
  );
  const supRatingOnA = await firstA
    .locator(".supervisor-block[data-supervisor-index='0'] .rating-dot.active")
    .getAttribute("data-rating");
  console.log(`A received B's data via polling in ${Date.now() - tPollA}ms (rating=${supRatingOnA})`);

  // --- 逆方向: Bの画面にAの本人評価が自動反映される ---
  const tPollB = Date.now();
  await pageB.waitForFunction(
    expected => {
      const block = document.querySelector(".self-assess[data-assess-key]");
      const ta = block?.querySelector(".self-comment");
      return ta && ta.value === expected;
    },
    SELF_COMMENT,
    { timeout: 60000 }
  );
  console.log(`B received A's data via polling in ${Date.now() - tPollB}ms`);

  // --- 入力途中の保護: Aで入力中のコメントがポーリングで消えないこと ---
  await firstA.locator(".self-comment").click();
  await firstA.locator(".self-comment").fill(SELF_COMMENT + "-編集中");
  await pageA.waitForTimeout(12000); // ポーリング1回以上を跨ぐ
  const editingVal = await firstA.locator(".self-comment").inputValue();
  const editKeptOk = editingVal === SELF_COMMENT + "-編集中";
  console.log("editing-protection:", { editKeptOk, editingVal });

  await browser.close();

  // --- 後片付け: テストルーム削除 ---
  await api("deleteRoom", { roomId });
  console.log("test room deleted");

  const pass = selfOk && supOk && supRatingOnA === "4" && editKeptOk;
  if (!pass) {
    console.error("E2E FAIL");
    process.exit(1);
  }
  console.log("E2E PASS");
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
