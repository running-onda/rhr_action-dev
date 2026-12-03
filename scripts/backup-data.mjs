/**
 * 既存データのバックアップスクリプト（読み取り専用）
 * GAS API から全ルームと全評価データを取得し、backups/ に JSON 保存する。
 * 実行: node scripts/backup-data.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const API_URL =
  "https://script.google.com/macros/s/AKfycbyBWrz0NatEn8x-y20IB8mkQ4lJ3_yhohOe5LV2aW7ak_7C1mIGLUsQFLody0nKcXjGcQ/exec";
const TOKEN = "rhr2026_guideline_runninghomeruninc_2014-2026";

async function apiGet(action, params = {}) {
  const u = new URL(API_URL);
  u.searchParams.set("token", TOKEN);
  u.searchParams.set("action", action);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  const res = await fetch(u.toString(), { redirect: "follow" });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Bad JSON for ${action}: ${text.slice(0, 200)}`);
  }
  if (!json.ok) throw new Error(`${action} failed: ${json.error} ${json.message || ""}`);
  return json.data;
}

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const outDir = join(process.cwd(), "backups", `data-backup-${stamp}`);
  mkdirSync(outDir, { recursive: true });

  console.log("Fetching rooms...");
  const rooms = await apiGet("getRooms", { limit: 500 });
  writeFileSync(join(outDir, "rooms.json"), JSON.stringify(rooms, null, 2), "utf8");
  console.log(`rooms: ${rooms.length}`);

  const all = {};
  for (const room of rooms) {
    const id = room.roomId;
    try {
      const data = await apiGet("getAssessment", { roomId: id });
      all[id] = data;
      const n = Object.keys(data.assessments || {}).length;
      console.log(`  ${id} (${room.employeeName}): ${n} items`);
    } catch (e) {
      console.error(`  ${id}: FAILED - ${e.message}`);
      all[id] = { error: String(e.message) };
    }
  }
  writeFileSync(join(outDir, "assessments.json"), JSON.stringify(all, null, 2), "utf8");
  console.log(`\nBackup written to: ${outDir}`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
