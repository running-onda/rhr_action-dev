import { createRoom, getRoomSummaries, isApiEnabled, getFolders, createFolder, moveRooms } from "./assessment-store.js";
import { formatApiError } from "./api.js";
import { buildViewerUrl } from "./room.js";
import {
  GRADE_TIERS,
  GRADE_RANKS,
  formatGradeLabel,
  roomGradeLabels
} from "./grades.js";

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDt(iso) {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "—";
  }
}

function setBusy(b) {
  $("createRoomBtn").disabled = b;
  $("refreshBtn").disabled = b;
  const nf = $("newFolderBtn");
  if (nf) nf.disabled = b;
  const mv = $("moveRoomsBtn");
  if (mv) mv.disabled = b || selectedRoomIds().length === 0;
}

function showLoading(message = "処理中…") {
  const overlay = $("loadingOverlay");
  const msg = $("loadingMessage");
  if (msg) msg.textContent = message;
  if (overlay) overlay.hidden = false;
}

function hideLoading() {
  const overlay = $("loadingOverlay");
  if (overlay) overlay.hidden = true;
}

function syncRankSelect() {
  const tierIndex = Number($("gradeTierSelect").value);
  const tier = GRADE_TIERS[tierIndex];
  const rankSel = $("gradeRankSelect");
  if (!tier || !tier.hasRank) {
    rankSel.disabled = true;
    rankSel.innerHTML = `<option value="">—</option>`;
    rankSel.value = "";
    return;
  }
  rankSel.disabled = false;
  rankSel.innerHTML = GRADE_RANKS.map(r => `<option value="${r}">${r}</option>`).join("");
  if (!GRADE_RANKS.includes(rankSel.value)) rankSel.value = "L";
}

function renderGradeOptions() {
  const tierSel = $("gradeTierSelect");
  tierSel.innerHTML = GRADE_TIERS.map(
    (g, i) => `<option value="${i}">${escapeHtml(g.name)}（${escapeHtml(g.phase)}）</option>`
  ).join("");
  tierSel.value = "2";
  syncRankSelect();
}

function setResult(roomId) {
  const roomUrl = buildViewerUrl(roomId);
  $("createResult").hidden = false;
  $("roomIdOut").textContent = roomId;
  $("roomUrlOut").textContent = roomUrl;
}

// ---------------------------------------------------------------
// フォルダ表示
// - フォルダ未設定（空欄）のルームは「未分類」に表示する（データは書き換えない）
// - 開閉状態はこのブラウザに保存する
// ---------------------------------------------------------------
const UNSORTED = "";
const UNSORTED_LABEL = "未分類";
const OPEN_STATE_KEY = "rhr-top-folder-open";
const LAST_OPENED_KEY = "rhr-top-folder-last-opened";

let folderFeature = true; // 旧GAS（getFolders 未対応）ではフォルダ機能を隠す
let folderNames = [];
let lastRooms = [];
let lastOpenedFolder = localStorage.getItem(LAST_OPENED_KEY);

function setLastOpenedFolder(name) {
  lastOpenedFolder = name;
  localStorage.setItem(LAST_OPENED_KEY, name);
}

/** 作成先フォルダ: 最後に開いたフォルダ（いまも開いていれば）→ 開いている他のフォルダ → 未分類 */
function defaultCreateFolder(names) {
  if (lastOpenedFolder !== null && openFolders.has(lastOpenedFolder) &&
      (lastOpenedFolder === UNSORTED || names.includes(lastOpenedFolder))) {
    return lastOpenedFolder;
  }
  const openNamed = names.find(n => openFolders.has(n));
  return openNamed !== undefined ? openNamed : UNSORTED;
}

function loadOpenState() {
  try {
    const raw = localStorage.getItem(OPEN_STATE_KEY);
    return raw ? new Set(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveOpenState(set) {
  localStorage.setItem(OPEN_STATE_KEY, JSON.stringify([...set]));
}

let openFolders = loadOpenState() || new Set([UNSORTED]);

function folderLabel(name) {
  return name ? name : UNSORTED_LABEL;
}

function allFolderNames() {
  const out = [...folderNames];
  lastRooms.forEach(r => {
    const f = String(r.folder || "").trim();
    if (f && !out.includes(f)) out.push(f);
  });
  return out;
}

function renderFolderSelects() {
  const names = allFolderNames();
  const options = [`<option value="">${UNSORTED_LABEL}</option>`]
    .concat(names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`))
    .join("");

  const createSel = $("createFolderSelect");
  createSel.innerHTML = options;
  createSel.value = defaultCreateFolder(names);

  const moveSel = $("moveFolderSelect");
  const prevMove = moveSel.value;
  moveSel.innerHTML = options;
  moveSel.value = [UNSORTED, ...names].includes(prevMove) ? prevMove : (names[0] || UNSORTED);
}

function selectedRoomIds() {
  return [...document.querySelectorAll(".room-check:checked")].map(el => el.value);
}

function updateSelectionUi() {
  const n = selectedRoomIds().length;
  $("selectedCount").textContent = `選択 ${n} 件`;
  $("moveRoomsBtn").disabled = n === 0;
  const visible = [...document.querySelectorAll(".folder-group:not(.is-collapsed) .room-check")];
  const all = $("selectAllRooms");
  all.checked = visible.length > 0 && visible.every(el => el.checked);
  all.indeterminate = !all.checked && visible.some(el => el.checked);
}

function roomRowHtml(r, withCheck) {
  const labels = roomGradeLabels(r);
  const roomUrl = buildViewerUrl(r.roomId);
  return `<tr class="room-row">
    ${withCheck ? `<td class="col-check"><input type="checkbox" class="room-check" value="${escapeHtml(r.roomId || "")}" aria-label="${escapeHtml(r.employeeName || "")}を選択" /></td>` : ""}
    <td>${escapeHtml(r.employeeName || "")}</td>
    <td>${escapeHtml(labels.before)}</td>
    <td>${escapeHtml(labels.after || "—")}</td>
    <td class="mono">${escapeHtml(r.roomId || "")}</td>
    <td>${escapeHtml(formatDt(r.lastUpdatedAt || r.updatedAt))}</td>
    <td><a href="${escapeHtml(roomUrl)}">評価シート</a></td>
  </tr>`;
}

function clearFolderGroups() {
  document.querySelectorAll("tbody.folder-group").forEach(el => el.remove());
}

function renderRoomList() {
  const tbody = $("roomsBody");
  clearFolderGroups();
  const cols = folderFeature ? 7 : 6;

  if (!lastRooms.length && !(folderFeature && allFolderNames().length)) {
    tbody.innerHTML = `<tr><td colspan="${cols}">まだルームがありません。</td></tr>`;
    return;
  }
  tbody.innerHTML = "";

  if (!folderFeature) {
    tbody.innerHTML = lastRooms.map(r => roomRowHtml(r, false)).join("");
    return;
  }

  // 作成したフォルダ（作成順）→ 最後に「未分類」
  const groups = allFolderNames().map(name => ({ name, rooms: [] }));
  const unsorted = { name: UNSORTED, rooms: [] };
  const byName = new Map(groups.map(g => [g.name, g]));
  lastRooms.forEach(r => {
    const f = String(r.folder || "").trim();
    (byName.get(f) || unsorted).rooms.push(r);
  });
  groups.push(unsorted);

  const table = tbody.closest("table");
  groups.forEach(g => {
    const open = openFolders.has(g.name);
    const group = document.createElement("tbody");
    group.className = `folder-group${open ? "" : " is-collapsed"}`;
    group.dataset.folder = g.name;
    group.innerHTML = `
      <tr class="folder-head"><td colspan="${cols}">
        <button type="button" class="folder-toggle" aria-expanded="${open ? "true" : "false"}">
          <span class="folder-caret" aria-hidden="true">▶</span>
          <span>${escapeHtml(folderLabel(g.name))}</span>
          <span class="folder-count">（${g.rooms.length}件）</span>
        </button>
      </td></tr>
      ${g.rooms.length
        ? g.rooms.map(r => roomRowHtml(r, true)).join("")
        : `<tr class="room-row"><td></td><td colspan="${cols - 1}" style="color:var(--ink-muted)">このフォルダにルームはありません。</td></tr>`}`;
    table.appendChild(group);
  });
}

function toggleFolder(groupEl) {
  const name = groupEl.dataset.folder;
  const willOpen = groupEl.classList.contains("is-collapsed");
  groupEl.classList.toggle("is-collapsed", !willOpen);
  groupEl.querySelector(".folder-toggle")?.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen) {
    openFolders.add(name);
    setLastOpenedFolder(name); // 開いたフォルダを「作成先フォルダ」にする
    $("createFolderSelect").value = name;
  } else {
    openFolders.delete(name);
    $("createFolderSelect").value = defaultCreateFolder(allFolderNames());
    // 閉じたフォルダの選択は解除（見えないルームを誤って移動しないように）
    groupEl.querySelectorAll(".room-check:checked").forEach(el => (el.checked = false));
  }
  saveOpenState(openFolders);
  updateSelectionUi();
}

function isUnsupportedActionError(e) {
  const msg = String(e?.message || e);
  return msg.includes("Unknown action") || msg.includes("Unsupported action");
}

async function loadFolderNames() {
  try {
    const res = await getFolders();
    folderNames = Array.isArray(res?.folders) ? res.folders : [];
    folderFeature = true;
  } catch (e) {
    if (isUnsupportedActionError(e)) {
      folderFeature = false;
      folderNames = [];
      const note = $("folderNotice");
      note.textContent = "フォルダ機能は、GAS（Code.gs）を最新版に更新すると使えるようになります。";
      note.hidden = false;
      return;
    }
    throw e;
  }
}

async function refreshRooms() {
  const tbody = $("roomsBody");
  clearFolderGroups();
  tbody.innerHTML = `<tr><td colspan="7">読み込み中…</td></tr>`;
  showLoading("ルーム一覧を読み込んでいます…");
  try {
    const [rooms] = await Promise.all([getRoomSummaries(200), loadFolderNames()]);
    lastRooms = Array.isArray(rooms) ? rooms : [];
    $("folderToolbar").hidden = !folderFeature;
    $("createFolderField").hidden = !folderFeature;
    document.querySelectorAll(".col-check").forEach(el => (el.hidden = !folderFeature));
    renderFolderSelects();
    renderRoomList();
    updateSelectionUi();
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="7">取得に失敗しました: ${escapeHtml(formatApiError(e))}</td></tr>`;
  } finally {
    hideLoading();
  }
}

async function onNewFolder() {
  const name = (prompt("フォルダ名を入力してください（例：2026年度上期評価）", "") || "").trim();
  if (!name) return;
  if (name === UNSORTED_LABEL) {
    alert("「未分類」はフォルダ名に使えません。");
    return;
  }
  setBusy(true);
  showLoading("フォルダを作成しています…");
  try {
    const res = await createFolder(name);
    folderNames = Array.isArray(res?.folders) ? res.folders : folderNames;
    openFolders.add(name);
    setLastOpenedFolder(name);
    saveOpenState(openFolders);
    renderFolderSelects();
    renderRoomList();
    $("moveFolderSelect").value = name;
    updateSelectionUi();
  } catch (e) {
    alert(`フォルダ作成に失敗しました:\n${formatApiError(e)}`);
  } finally {
    setBusy(false);
    hideLoading();
  }
}

async function onMoveRooms() {
  const ids = selectedRoomIds();
  if (!ids.length) return;
  const folder = $("moveFolderSelect").value;
  const ok = confirm(
    `${ids.length} 件のルームを「${folderLabel(folder)}」に移動します。\n` +
      "一覧上の所属だけが変わります。ルームID・URL・評価データは変わりません。"
  );
  if (!ok) return;
  setBusy(true);
  showLoading("ルームを移動しています…");
  try {
    const res = await moveRooms(ids, folder);
    openFolders.add(folder);
    saveOpenState(openFolders);
    await refreshRooms();
    if (res?.notFound?.length) {
      alert(`見つからなかったルームがあります: ${res.notFound.join(", ")}`);
    }
  } catch (e) {
    alert(`移動に失敗しました:\n${formatApiError(e)}`);
  } finally {
    setBusy(false);
    hideLoading();
  }
}

async function onCreateRoom() {
  const employeeName = $("employeeName").value.trim();
  const managerName = $("managerName").value.trim();
  const gradeTierIndex = Number($("gradeTierSelect").value);
  const gradeRank = $("gradeRankSelect").disabled ? "" : $("gradeRankSelect").value;
  const gradeName = formatGradeLabel(gradeTierIndex, gradeRank);
  const folder = folderFeature ? $("createFolderSelect").value : "";

  if (!employeeName) {
    alert("社員名を入力してください。");
    return;
  }

  setBusy(true);
  showLoading("ルームを作成しています…");
  try {
    const r = await createRoom({
      employeeName,
      managerName,
      gradeTierIndex,
      gradeRank,
      gradeName,
      ...(folder ? { folder } : {})
    });
    if (folder) {
      openFolders.add(folder);
      saveOpenState(openFolders);
    }
    setResult(r.roomId);
    await refreshRooms();
  } catch (e) {
    alert(`ルーム作成に失敗しました:\n${formatApiError(e)}`);
  } finally {
    setBusy(false);
    hideLoading();
  }
}

async function copyFrom(targetId) {
  const el = $(targetId);
  const text = el && el.textContent ? el.textContent.trim() : "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

function bindCopyButtons() {
  document.querySelectorAll("[data-copy-from]").forEach(btn => {
    btn.addEventListener("click", () => copyFrom(btn.getAttribute("data-copy-from")));
  });
}

function init() {
  renderGradeOptions();
  bindCopyButtons();
  $("gradeTierSelect").addEventListener("change", syncRankSelect);

  if (!isApiEnabled()) {
    $("apiNotice").hidden = false;
    $("createRoomBtn").disabled = true;
    $("refreshBtn").disabled = true;
    return;
  }

  $("createRoomBtn").addEventListener("click", onCreateRoom);
  $("refreshBtn").addEventListener("click", () => refreshRooms());
  $("newFolderBtn").addEventListener("click", onNewFolder);
  $("moveRoomsBtn").addEventListener("click", onMoveRooms);
  const table = $("roomsBody").closest("table");
  table.addEventListener("click", e => {
    const toggle = e.target.closest(".folder-toggle");
    if (toggle) toggleFolder(toggle.closest("tbody.folder-group"));
  });
  table.addEventListener("change", e => {
    if (e.target.id === "selectAllRooms") {
      const on = e.target.checked;
      document
        .querySelectorAll(".folder-group:not(.is-collapsed) .room-check")
        .forEach(el => (el.checked = on));
    }
    updateSelectionUi();
  });
  refreshRooms();
}

init();
