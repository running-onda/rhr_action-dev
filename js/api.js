// GAS Web App API client
// 通常: fetch POST（application/x-www-form-urlencoded）
//   - 「単純リクエスト」なので CORS のプリフライトが発生せず、GAS の応答をそのまま読める。
//     （以前の application/json 送信はプリフライトで必ず失敗し、iframe 送信＋0.8秒待ち＋
//      全件再取得の確認に回っていたため、保存が遅かった）
// 予備: 読み込み → JSONP GET / 書き込み → iframe フォーム POST ＋ 保存確認

export function getEnv() {
  return typeof window !== "undefined" && window.APP_ENV ? window.APP_ENV : {};
}

export function getApiConfig() {
  const env = getEnv();
  return {
    apiUrl: String(env.apiUrl || "").trim(),
    apiToken: String(env.apiToken || "").trim()
  };
}

function isLikelyCorsFailure(err) {
  return err && (err.name === "TypeError" || String(err.message || "").includes("Failed to fetch"));
}

const GAS_DEPLOY_HINT =
  "GAS側に Code.gs が反映されていません。Apps Script エディタで gas/Code.gs を貼り付けて保存し、Webアプリを「新バージョン」で再デプロイしてください。";

function formatApiError(err, fallback = "API_ERROR") {
  const msg = String(err && err.message ? err.message : err || fallback);
  if (
    msg.includes("API_JSONP_LOAD_FAILED") ||
    msg.includes("doGet") ||
    msg.includes("doPost") ||
    msg.includes(GAS_DEPLOY_HINT)
  ) {
    return msg.includes(GAS_DEPLOY_HINT) ? msg : `${msg}\n\n${GAS_DEPLOY_HINT}`;
  }
  return msg;
}

export { formatApiError };

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function probeGasHtmlError(apiUrl, apiToken, action) {
  try {
    const u = new URL(apiUrl);
    u.searchParams.set("token", apiToken);
    u.searchParams.set("action", action);
    u.searchParams.set("limit", "1");
    const res = await fetch(u.toString(), { method: "GET", mode: "cors" });
    const text = await res.text();
    if (/スクリプト関数が見つかりません|Script function not found/i.test(text)) {
      return GAS_DEPLOY_HINT;
    }
    if (/INVALID_TOKEN/i.test(text)) {
      return "API_TOKEN が一致しません。env.js の apiToken と GAS の API_TOKEN を同じ値にしてください。";
    }
  } catch {
    // ignore
  }
  return "";
}

function buildJsonpUrl(apiUrl, apiToken, action, payload, callbackName) {
  const u = new URL(apiUrl);
  u.searchParams.set("token", apiToken);
  u.searchParams.set("action", action);
  u.searchParams.set("callback", callbackName);
  Object.entries(payload || {}).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    u.searchParams.set(k, String(v));
  });
  return u.toString();
}

async function jsonpCall(apiUrl, apiToken, action, payload = {}) {
  const cb = `__rhr_jsonp_${Math.random().toString(36).slice(2)}`;
  const url = buildJsonpUrl(apiUrl, apiToken, action, payload, cb);

  return await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => cleanup(new Error("API_TIMEOUT")), 15000);

    function cleanup(err, data) {
      clearTimeout(timeout);
      try {
        delete window[cb];
      } catch {
        window[cb] = undefined;
      }
      script.remove();
      if (err) reject(err);
      else resolve(data);
    }

    window[cb] = json => {
      try {
        if (!json || json.ok !== true) {
          const code = json && json.error ? json.error : "API_ERROR";
          const msg = json && json.message ? json.message : "";
          cleanup(new Error(`${code}${msg ? `: ${msg}` : ""}`));
          return;
        }
        cleanup(null, json.data);
      } catch (e) {
        cleanup(e);
      }
    };

    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.onerror = async () => {
      const hint = await probeGasHtmlError(apiUrl, apiToken, action);
      cleanup(new Error(hint || "API_JSONP_LOAD_FAILED"));
    };
    document.head.appendChild(script);
  });
}

function buildFormFields(apiToken, action, payload = {}) {
  const fields = { token: apiToken, action };
  Object.entries(payload || {}).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    if (k === "rows" && Array.isArray(v)) {
      fields.rowsJson = JSON.stringify(v);
      return;
    }
    fields[k] = typeof v === "object" ? JSON.stringify(v) : String(v);
  });
  return fields;
}

async function formPostCall(apiUrl, fields) {
  return await new Promise((resolve, reject) => {
    const iframeName = `__rhr_iframe_${Math.random().toString(36).slice(2)}`;
    const iframe = document.createElement("iframe");
    iframe.name = iframeName;
    iframe.title = "gas-save";
    iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";

    const form = document.createElement("form");
    form.method = "POST";
    form.action = apiUrl;
    form.target = iframeName;
    form.enctype = "application/x-www-form-urlencoded";
    form.acceptCharset = "UTF-8";
    form.style.display = "none";

    Object.entries(fields).forEach(([k, v]) => {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = k;
      input.value = v;
      form.appendChild(input);
    });

    let settled = false;
    const timeout = setTimeout(() => finish(new Error("FORM_POST_TIMEOUT")), 20000);

    function finish(err, data) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      window.setTimeout(() => {
        form.remove();
        iframe.remove();
      }, 300);
      if (err) reject(err);
      else resolve(data ?? { ok: true });
    }

    // Ignore the initial about:blank load; complete only after form navigation.
    let loadCount = 0;
    iframe.addEventListener("load", () => {
      loadCount += 1;
      if (loadCount < 2) return;
      finish(null);
    });

    document.body.appendChild(iframe);
    document.body.appendChild(form);
    form.submit();
  });
}

function parseApiResponse(text) {
  if (/Script function not found|スクリプト関数が見つかりません/i.test(text)) {
    throw new Error(GAS_DEPLOY_HINT);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`API_BAD_JSON: ${text.slice(0, 200)}`);
  }
  if (!json || json.ok !== true) {
    const code = json && json.error ? json.error : "API_ERROR";
    const msg = json && json.message ? json.message : "";
    throw new Error(`${code}${msg ? `: ${msg}` : ""}`);
  }
  return json.data;
}

function shouldFallbackToForm(err) {
  const msg = String(err && err.message ? err.message : err);
  if (msg.includes("INVALID_TOKEN") || msg.includes("API_TOKEN_NOT_SET") || msg.includes("API_URL_NOT_SET")) {
    return false;
  }
  return isLikelyCorsFailure(err) || msg.startsWith("API_");
}

function countAssessmentRows(assessments) {
  return Object.values(assessments || {}).filter(row => {
    const selfRating = Number(row?.selfRating || 0);
    const selfComment = String(row?.selfComment || "").trim();
    const sup = Array.isArray(row?.supervisors) ? row.supervisors : [];
    const supFilled = sup.some(s => Number(s?.rating || 0) > 0 || String(s?.comment || "").trim());
    return selfRating > 0 || selfComment || supFilled;
  }).length;
}

async function verifySavedAssessment(apiUrl, apiToken, roomId, rows) {
  const meaningful = (rows || []).filter(r => Number(r.rating || 0) > 0 || String(r.comment || "").trim());
  if (!meaningful.length) return;

  await sleep(800);
  const latest = await jsonpCall(apiUrl, apiToken, "getAssessment", { roomId });
  const savedCount = countAssessmentRows(latest?.assessments);
  if (savedCount === 0) {
    throw new Error("SAVE_VERIFY_FAILED: 保存後の確認でデータが見つかりませんでした");
  }
}

const FETCH_TIMEOUT_MS = 30000;

/** フォーム形式で POST し、GAS の応答（JSON）を読む */
async function fetchFormPost(apiUrl, fields) {
  const body = new URLSearchParams();
  Object.entries(fields).forEach(([k, v]) => body.set(k, v));
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      body, // Content-Type: application/x-www-form-urlencoded（プリフライトなし）
      signal: ctrl ? ctrl.signal : undefined
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`API_HTTP_${res.status}`);
    return parseApiResponse(text);
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("API_TIMEOUT");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function writeApiCall(action, payload = {}) {
  const { apiUrl, apiToken } = getApiConfig();
  const fields = buildFormFields(apiToken, action, payload);

  try {
    // 応答で ok:true が返れば GAS 側で保存は確定している（追加の確認読み込みは不要）
    return await fetchFormPost(apiUrl, fields);
  } catch (err) {
    // 予備経路（iframe 送信）に回すのは、ブラウザが通信自体をブロックした場合だけ。
    // GAS のエラー応答・HTTP エラー・タイムアウトはそのまま失敗として返す（入力は画面に残り、再試行できる）。
    if (!isLikelyCorsFailure(err) || !shouldFallbackToForm(err)) throw err;
  }

  // iframe フォーム POST はレスポンスを読めないため、保存後の検証読み込みで確認する
  await formPostCall(apiUrl, buildFormFields(apiToken, action, payload));
  if (action === "saveAssessmentBatch" && payload.roomId) {
    await verifySavedAssessment(apiUrl, apiToken, payload.roomId, payload.rows || []);
  }
  return { ok: true };
}

export async function apiCall(action, payload = {}) {
  const { apiUrl, apiToken } = getApiConfig();
  if (!apiUrl) throw new Error("API_URL_NOT_SET");
  if (!apiToken) throw new Error("API_TOKEN_NOT_SET");

  const writeActions = new Set([
    "saveAssessment",
    "saveAssessmentBatch",
    "deleteRoom",
    "updateRoomGrade",
    "createFolder",
    "moveRooms"
  ]);
  if (writeActions.has(action)) {
    return await writeApiCall(action, payload);
  }

  try {
    return await fetchFormPost(apiUrl, buildFormFields(apiToken, action, payload));
  } catch (err) {
    if (!isLikelyCorsFailure(err)) throw err;
    const jsonpSupported = new Set(["createRoom", "getRooms", "getAssessment", "getRoomSummary", "getRoomVersion", "getFolders"]);
    if (jsonpSupported.has(action)) {
      return await jsonpCall(apiUrl, apiToken, action, payload);
    }
    throw err;
  }
}
