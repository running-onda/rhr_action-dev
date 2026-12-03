/**
 * RHR Action Guideline - Apps Script Web API
 *
 * Script Properties:
 * - API_TOKEN: shared token
 * - SPREADSHEET_ID: target spreadsheet id
 *
 * Sheets (tabs):
 * - rooms
 * - assessments
 * - members (optional)
 * - settings (optional)
 */

const SHEET_ROOMS = "rooms";
const SHEET_ASSESSMENTS = "assessments";
const SHEET_MEMBERS = "members";
const SHEET_SETTINGS = "settings";
const PROJECT_TITLE = "RHR_行動指針_評定API";

function doGet(e) {
  // JSONP transport for cross-origin reads (optional)
  // GET params: action, token, callback, ...payload
  try {
    const p = (e && e.parameter) ? e.parameter : {};
    const token = String(p.token || "");
    assertToken(token);

    const action = String(p.action || "");
    if (!action) return jsonpError_(p.callback, "VALIDATION_ERROR", "Missing action");

    ensureSheets_();
    const body = p; // treat as payload map (strings)

    let data;
    switch (action) {
      case "createRoom":
        data = createRoom_(body);
        break;
      case "getAssessment":
        data = getAssessment_({ roomId: body.roomId });
        break;
      case "getRooms":
        data = getRooms_({ limit: body.limit });
        break;
      case "getRoomSummary":
        data = getRoomSummary_({ roomId: body.roomId, limit: body.limit });
        break;
      case "getRoomVersion":
        data = getRoomVersion_({ roomId: body.roomId });
        break;
      case "getFolders":
        data = getFolders_();
        break;
      default:
        return jsonpError_(p.callback, "VALIDATION_ERROR", "Unsupported action for GET");
    }
    return jsonpOk_(p.callback, data);
  } catch (err) {
    const msg = String(err && err.message ? err.message : err);
    return jsonpError_((e && e.parameter && e.parameter.callback) || "", "INTERNAL_ERROR", msg);
  }
}

function doPost(e) {
  try {
    let body = parseBody_(e);
    if (e && e.parameter) {
      body = Object.assign({}, e.parameter, body);
    }
    body = normalizePostBody_(body);

    const token = body.token || (e && e.parameter && e.parameter.token) || "";
    assertToken(token);

    const action = String(body.action || "");
    if (!action) return jsonError("VALIDATION_ERROR", "Missing action");

    ensureSheets_();

    switch (action) {
      case "createRoom":
        return jsonOk_(createRoom_(body));
      case "saveAssessment":
        return jsonOk_(saveAssessment_(body));
      case "saveAssessmentBatch":
        return jsonOk_(saveAssessmentBatch_(body));
      case "deleteRoom":
        return jsonOk_(deleteRoom_(body));
      case "updateRoomGrade":
        return jsonOk_(updateRoomGrade_(body));
      case "getAssessment":
        return jsonOk_(getAssessment_(body));
      case "getRooms":
        return jsonOk_(getRooms_(body));
      case "getRoomSummary":
        return jsonOk_(getRoomSummary_(body));
      case "getRoomVersion":
        return jsonOk_(getRoomVersion_(body));
      case "getFolders":
        return jsonOk_(getFolders_());
      case "createFolder":
        return jsonOk_(createFolder_(body));
      case "moveRooms":
        return jsonOk_(moveRooms_(body));
      default:
        return jsonError("VALIDATION_ERROR", "Unknown action");
    }
  } catch (err) {
    return jsonError("INTERNAL_ERROR", String(err && err.message ? err.message : err));
  }
}

function assertToken(token) {
  const expected = String(getProp_("API_TOKEN") || "");
  if (!expected || token !== expected) {
    throw new Error("INVALID_TOKEN");
  }
}

function parseGradeTierIndex_(body) {
  const tiersMax = 6;
  let raw = body.gradeTierIndex;
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    raw = body.gradeIndex;
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(Math.floor(n), tiersMax));
}

function createRoom_(body) {
  const employeeName = String(body.employeeName || "").trim();
  const managerName = String(body.managerName || "").trim();
  const gradeTierIndex = parseGradeTierIndex_(body);
  const gradeRank = normalizeGradeRank_(body.gradeRank, gradeTierIndex);
  const gradeIndex = guidelineIndexForTier_(gradeTierIndex);
  const gradeName = formatGradeLabel_(gradeTierIndex, gradeRank);
  const folder = normalizeFolderName_(body.folder);

  if (!employeeName) throw new Error("VALIDATION_ERROR: employeeName");

  const ss = getSs_();
  const sh = ss.getSheetByName(SHEET_ROOMS);
  ensureRoomsColumns_(sh);

  const now = new Date();
  const roomId = generateRoomId_(id => hasRoomId_(sh, id));
  const status = "active";

  const header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const row = buildRoomRow_(header, {
    roomId: roomId,
    employeeName: employeeName,
    gradeIndex: gradeIndex,
    gradeName: gradeName,
    managerName: managerName,
    status: status,
    createdAt: now,
    updatedAt: now,
    gradeTierIndex: gradeTierIndex,
    gradeRank: gradeRank,
    gradeBeforeTierIndex: gradeTierIndex,
    gradeBeforeRank: gradeRank,
    gradeAfterTierIndex: "",
    gradeAfterRank: "",
    folder: folder
  });
  sh.appendRow(row);
  if (folder) addFolderToList_(folder);

  return {
    roomId: roomId,
    employeeName: employeeName,
    gradeIndex: gradeIndex,
    gradeName: gradeName,
    gradeTierIndex: gradeTierIndex,
    gradeRank: gradeRank,
    gradeBeforeTierIndex: gradeTierIndex,
    gradeBeforeRank: gradeRank,
    gradeAfterTierIndex: "",
    gradeAfterRank: "",
    gradeLabelBefore: formatGradeLabel_(gradeTierIndex, gradeRank),
    gradeLabelAfter: "",
    managerName: managerName,
    status: status,
    folder: folder,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString()
  };
}

function updateRoomGrade_(body) {
  const roomId = String(body.roomId || "").trim();
  if (!roomId) throw new Error("VALIDATION_ERROR: roomId");

  const ss = getSs_();
  const sh = ss.getSheetByName(SHEET_ROOMS);
  ensureRoomsColumns_(sh);
  const idx = indexMapRooms_(sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]);
  const rowNum = findRoomRowNum_(sh, roomId, idx);
  if (rowNum < 0) throw new Error("NOT_FOUND");

  const now = new Date();
  const values = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  const current = roomRowToObj_(values, idx);

  const tierIndex = body.gradeTierIndex !== undefined
    ? Number(body.gradeTierIndex)
    : current.gradeTierIndex;
  const rank = body.gradeRank !== undefined
    ? normalizeGradeRank_(body.gradeRank, tierIndex)
    : current.gradeRank;

  let afterTierIndex = current.gradeAfterTierIndex;
  let afterRank = current.gradeAfterRank;
  if (body.gradeAfterTierIndex !== undefined && body.gradeAfterTierIndex !== "") {
    afterTierIndex = Number(body.gradeAfterTierIndex);
    afterRank = normalizeGradeRank_(body.gradeAfterRank, afterTierIndex);
  }

  values[idx.grade_tier_index] = tierIndex;
  values[idx.grade_rank] = rank;
  values[idx.grade_index] = guidelineIndexForTier_(tierIndex);
  values[idx.grade_name] = formatGradeLabel_(tierIndex, rank);
  if (idx.grade_after_tier_index >= 0 && afterTierIndex !== null && afterTierIndex !== "") {
    values[idx.grade_after_tier_index] = afterTierIndex;
    values[idx.grade_after_rank] = afterRank;
  }
  values[idx.updated_at] = now;

  sh.getRange(rowNum, 1, 1, values.length).setValues([values]);
  return roomRowToObj_(values, idx);
}

function saveAssessment_(body) {
  // 単一行保存もバッチ保存と同じ保護付きコアを通す
  const result = saveAssessmentBatch_({
    roomId: body.roomId,
    rows: [body]
  });
  return {
    roomId: result.roomId,
    itemKey: String(body.itemKey || "").trim(),
    updatedAt: result.updatedAt
  };
}

function saveAssessmentBatch_(body) {
  const roomId = String(body.roomId || "").trim();
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!roomId) throw new Error("VALIDATION_ERROR: roomId");
  if (!rows.length) throw new Error("VALIDATION_ERROR: rows");

  // 複数評価者の同時保存で行の競合・重複が起きないよう排他ロック
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return saveRowsLocked_(roomId, rows);
  } finally {
    lock.releaseLock();
  }
}

function isTruthyFlag_(v) {
  return v === true || v === 1 || v === "1" || v === "true";
}

function padRow_(row, width) {
  const out = Array.isArray(row) ? row.slice(0, width) : [];
  while (out.length < width) out.push("");
  return out;
}

function saveRowsLocked_(roomId, rows) {
  const ss = getSs_();
  const sh = ss.getSheetByName(SHEET_ASSESSMENTS);
  const now = new Date();

  // 読み取りは1回。書き込みは「変更した行」と「新規行」だけ。
  // 他ルーム・他評価者の行は一切書き戻さない（既存データ保護）。
  const values = sh.getDataRange().getValues();
  const width = Math.max(values[0].length, 12);
  const idx = indexMap_(values[0]);
  const pkToIdx = new Map();
  for (let i = 1; i < values.length; i++) {
    const pk = String(values[i][0] || "");
    if (pk) pkToIdx.set(pk, i);
  }

  const updates = []; // { rowNum, rowArr }
  const appends = [];
  const appendPkToIdx = new Map();
  const updated = [];
  const conflicts = [];

  function queueUpdate(sheetIdx, rowArr) {
    values[sheetIdx] = rowArr;
    updates.push({ rowNum: sheetIdx + 1, rowArr: padRow_(rowArr, width) });
  }

  rows.forEach(r => {
    const itemKey = String(r.itemKey || "").trim();
    const category = String(r.category || "").trim();
    const middle = String(r.middle || "").trim();
    const item = String(r.item || "").trim();
    const evaluatorRole = String(r.evaluatorRole || "").trim();
    const supervisorIndex = Number(r.supervisorIndex || 0);
    const supervisorName = String(r.supervisorName || "").trim();
    const rating = Number(r.rating || 0);
    const comment = String(r.comment || "");
    const wantsClear = isTruthyFlag_(r.clear);
    const nameOnly = isTruthyFlag_(r.nameOnly);
    const hasBase = isTruthyFlag_(r.hasBase);

    if (!itemKey || !evaluatorRole || !Number.isFinite(supervisorIndex) || !Number.isFinite(rating)) return;

    const pk = compositeKey_(roomId, itemKey, evaluatorRole, supervisorIndex);
    const isEmpty = !(rating > 0) && !comment.trim();
    const sheetIdx = pkToIdx.get(pk);
    const appendIdx = appendPkToIdx.get(pk);

    // 競合チェック: 画面を読み込んだ時点の値（base）と、いまシートにある値が違えば、
    // 他の画面がその欄を先に保存している。古い前提の値で上書きせず、競合として返す。
    // base を送らない旧フロントからの保存は従来どおり扱う（後方互換）。
    if (hasBase) {
      const curArr = sheetIdx !== undefined ? values[sheetIdx]
        : appendIdx !== undefined ? appends[appendIdx] : null;
      const curRating = curArr ? Number(curArr[idx.rating] || 0) || 0 : 0;
      const curComment = curArr ? String(curArr[idx.comment] || "") : "";
      const baseRating = Number(r.baseRating || 0) || 0;
      const baseComment = String(r.baseComment || "");
      const sameAsBase = curRating === baseRating && curComment.trim() === baseComment.trim();
      const sameAsNew = curRating === rating && curComment.trim() === comment.trim();
      if (!sameAsBase && !sameAsNew) {
        const curAt = curArr && curArr[idx.updated_at] instanceof Date ? curArr[idx.updated_at].toISOString() : "";
        conflicts.push({
          itemKey: itemKey,
          evaluatorRole: evaluatorRole,
          supervisorIndex: supervisorIndex,
          supervisorName: curArr ? String(curArr[idx.supervisor_name] || "") : "",
          rating: curRating,
          comment: curComment,
          updatedAt: curAt
        });
        return;
      }
    }

    // 名前だけの変更: 点数・コメント・更新時刻には触れず、名前の列だけ書き換える
    if (nameOnly) {
      if (sheetIdx !== undefined && idx.supervisor_name >= 0 &&
          String(values[sheetIdx][idx.supervisor_name] || "") !== supervisorName) {
        const existing = padRow_(values[sheetIdx], width);
        existing[idx.supervisor_name] = supervisorName;
        queueUpdate(sheetIdx, existing);
        updated.push({ itemKey, evaluatorRole, supervisorIndex });
      }
      return;
    }

    // 保護: 空欄行（点数なし・コメントなし）は、明示的なクリア指定（clear）が
    // ない限り、既存の入力済み点数・コメントを上書きしない。
    // 名前だけの更新は名前列のみ書き換える。
    if (isEmpty && !wantsClear) {
      if (sheetIdx !== undefined) {
        const exRating = Number(values[sheetIdx][idx.rating] || 0);
        const exComment = String(values[sheetIdx][idx.comment] || "");
        if (exRating > 0 || exComment.trim()) {
          if (idx.supervisor_name >= 0 && supervisorName &&
              String(values[sheetIdx][idx.supervisor_name] || "") !== supervisorName) {
            const existing = padRow_(values[sheetIdx], width);
            existing[idx.supervisor_name] = supervisorName;
            existing[idx.updated_at] = now;
            queueUpdate(sheetIdx, existing);
            updated.push({ itemKey, evaluatorRole, supervisorIndex });
          }
          return;
        }
      } else if (appendIdx !== undefined) {
        const exRating = Number(appends[appendIdx][idx.rating] || 0);
        const exComment = String(appends[appendIdx][idx.comment] || "");
        if (exRating > 0 || exComment.trim()) return;
      } else if (!supervisorName) {
        return;
      }
    }

    const rowArr = new Array(width).fill("");
    rowArr[0] = pk;
    rowArr[1] = roomId;
    rowArr[2] = itemKey;
    rowArr[3] = category;
    rowArr[4] = middle;
    rowArr[5] = item;
    rowArr[6] = evaluatorRole;
    rowArr[7] = supervisorIndex;
    rowArr[8] = supervisorName;
    rowArr[9] = rating;
    rowArr[10] = comment;
    rowArr[11] = now;

    if (sheetIdx !== undefined) {
      queueUpdate(sheetIdx, rowArr);
    } else if (appendIdx !== undefined) {
      appends[appendIdx] = rowArr;
    } else {
      appendPkToIdx.set(pk, appends.length);
      appends.push(rowArr);
    }
    updated.push({ itemKey, evaluatorRole, supervisorIndex });
  });

  updates.forEach(u => {
    sh.getRange(u.rowNum, 1, 1, width).setValues([u.rowArr]);
  });
  if (appends.length) {
    sh.getRange(sh.getLastRow() + 1, 1, appends.length, width).setValues(appends);
  }

  if (updated.length) {
    touchRoomUpdatedAt_(roomId, now);
  }
  return { roomId, updatedCount: updated.length, updatedAt: now.toISOString(), conflicts: conflicts };
}

function deleteRoom_(body) {
  const roomId = String(body.roomId || "").trim();
  if (!roomId) throw new Error("VALIDATION_ERROR: roomId");

  // 保存処理（全体書き戻し）との競合を防ぐため同じロックを使う
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return deleteRoomLocked_(roomId);
  } finally {
    lock.releaseLock();
  }
}

function deleteRoomLocked_(roomId) {
  const ss = getSs_();
  const rooms = ss.getSheetByName(SHEET_ROOMS);
  const room = getRoomById_(rooms, roomId);
  if (!room) throw new Error("NOT_FOUND");

  const assessments = ss.getSheetByName(SHEET_ASSESSMENTS);
  const aValues = assessments.getDataRange().getValues();
  let deletedAssessments = 0;
  if (aValues.length > 1) {
    const aidx = indexMap_(aValues[0]);
    deletedAssessments = deleteRowsWhere_(assessments, aidx.room_id, roomId);
  }

  deleteRoomRow_(rooms, roomId);

  return {
    roomId: roomId,
    employeeName: room.employeeName,
    deletedAssessments: deletedAssessments
  };
}

function deleteRoomRow_(roomsSheet, roomId) {
  const values = roomsSheet.getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0] || "") === roomId) {
      roomsSheet.deleteRow(i + 1);
      return;
    }
  }
}

function deleteRowsWhere_(sheet, colIndex, matchValue) {
  const values = sheet.getDataRange().getValues();
  let count = 0;
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][colIndex] || "") === matchValue) {
      sheet.deleteRow(i + 1);
      count++;
    }
  }
  return count;
}

function getAssessment_(body) {
  const roomId = String(body.roomId || "").trim();
  if (!roomId) throw new Error("VALIDATION_ERROR: roomId");

  const ss = getSs_();
  const rooms = ss.getSheetByName(SHEET_ROOMS);
  const room = getRoomById_(rooms, roomId);
  if (!room) throw new Error("NOT_FOUND");

  // Pivot assessments rows into localStorage-like structure expected by frontend
  const sh = ss.getSheetByName(SHEET_ASSESSMENTS);
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return { room: room, assessments: {} };

  const header = values[0];
  const idx = indexMap_(header);
  const out = {};

  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (String(r[idx.room_id] || "") !== roomId) continue;

    const itemKey = String(r[idx.item_key] || "");
    const role = String(r[idx.evaluator_role] || "");
    const sidx = Number(r[idx.supervisor_index] || 0);
    const name = String(r[idx.supervisor_name] || "");
    const rating = Number(r[idx.rating] || 0);
    const comment = String(r[idx.comment] || "");
    const updatedAt = r[idx.updated_at] instanceof Date ? r[idx.updated_at].toISOString() : "";

    if (!out[itemKey]) out[itemKey] = { supervisors: [] };

    if (role === "employee") {
      out[itemKey].selfRating = rating;
      out[itemKey].selfComment = comment;
      out[itemKey].selfUpdatedAt = updatedAt;
      if (updatedAt > String(out[itemKey].updatedAt || "")) out[itemKey].updatedAt = updatedAt;
    } else {
      while (out[itemKey].supervisors.length <= sidx) {
        out[itemKey].supervisors.push({ name: "", rating: 0, comment: "" });
      }
      out[itemKey].supervisors[sidx] = { name: name, rating: rating, comment: comment, updatedAt: updatedAt };
      if (updatedAt > String(out[itemKey].updatedAt || "")) out[itemKey].updatedAt = updatedAt;
    }
  }

  return { room: room, assessments: out };
}

function getRooms_(body) {
  const limit = Math.max(1, Math.min(500, Number(body.limit || 200)));
  const ss = getSs_();
  const sh = ss.getSheetByName(SHEET_ROOMS);
  const values = sh.getDataRange().getValues();
  if (values.length <= 1) return [];
  const header = values[0];
  const idx = indexMapRooms_(header);

  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    out.push(roomRowToObj_(r, idx));
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out.slice(0, limit);
}

function getRoomSummary_(body) {
  const roomId = String(body.roomId || "").trim();
  if (roomId) {
    return getRoomDetailSummary_(roomId);
  }
  return getRoomsSummary_(Number(body.limit || 200));
}

/** 軽量ポーリング用: rooms シートだけを読んで最終更新時刻を返す */
function getRoomVersion_(body) {
  const roomId = String(body.roomId || "").trim();
  if (!roomId) throw new Error("VALIDATION_ERROR: roomId");
  const ss = getSs_();
  const room = getRoomById_(ss.getSheetByName(SHEET_ROOMS), roomId);
  if (!room) throw new Error("NOT_FOUND");
  return { roomId: roomId, updatedAt: room.updatedAt };
}

// -------------------------
// Folders（ルーム一覧の整理用）
// - フォルダ名の一覧: settings シートの key="folders"（値は JSON 配列）
// - 各ルームの所属: rooms シートの folder 列（空欄＝未分類）
// - 「移動」は folder 列だけを書き換える。ルームID・URL・評価データは変えない。
// -------------------------

const FOLDERS_SETTING_KEY = "folders";

function normalizeFolderName_(name) {
  const s = String(name || "").replace(/\s+/g, " ").trim();
  if (s.length > 60) throw new Error("VALIDATION_ERROR: folder name too long");
  return s;
}

function readFolderList_() {
  const sh = getSs_().getSheetByName(SHEET_SETTINGS);
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0] || "") === FOLDERS_SETTING_KEY) {
      try {
        const arr = JSON.parse(String(values[i][1] || "[]"));
        return { rowNum: i + 1, folders: Array.isArray(arr) ? arr.map(String).filter(Boolean) : [] };
      } catch (err) {
        return { rowNum: i + 1, folders: [] };
      }
    }
  }
  return { rowNum: -1, folders: [] };
}

function writeFolderList_(rowNum, folders) {
  const sh = getSs_().getSheetByName(SHEET_SETTINGS);
  const json = JSON.stringify(folders);
  if (rowNum > 0) sh.getRange(rowNum, 2).setValue(json);
  else sh.appendRow([FOLDERS_SETTING_KEY, json]);
}

function addFolderToList_(name) {
  const cur = readFolderList_();
  if (cur.folders.indexOf(name) >= 0) return cur.folders;
  const next = cur.folders.concat([name]);
  writeFolderList_(cur.rowNum, next);
  return next;
}

function getFolders_() {
  return { folders: readFolderList_().folders };
}

function createFolder_(body) {
  const name = normalizeFolderName_(body.name);
  if (!name) throw new Error("VALIDATION_ERROR: name");
  if (name === "未分類") throw new Error("VALIDATION_ERROR: 「未分類」は使えません");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return { folders: addFolderToList_(name), created: name };
  } finally {
    lock.releaseLock();
  }
}

function parseIdList_(raw) {
  if (Array.isArray(raw)) return raw.map(String);
  const s = String(raw || "").trim();
  if (!s) return [];
  if (s.charAt(0) === "[") {
    try {
      const arr = JSON.parse(s);
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch (err) {
      throw new Error("VALIDATION_ERROR: roomIds");
    }
  }
  return s.split(",");
}

function moveRooms_(body) {
  const roomIds = parseIdList_(body.roomIds).map(x => x.trim()).filter(Boolean);
  if (!roomIds.length) throw new Error("VALIDATION_ERROR: roomIds");
  const folder = normalizeFolderName_(body.folder); // "" ＝ 未分類へ戻す

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = getSs_().getSheetByName(SHEET_ROOMS);
    ensureRoomsColumns_(sh);
    const values = sh.getDataRange().getValues();
    const idx = indexMapRooms_(values[0]);
    if (idx.folder < 0) throw new Error("INTERNAL_ERROR: folder column");
    const want = new Set(roomIds);
    const moved = [];
    for (let i = 1; i < values.length; i++) {
      const id = String(values[i][idx.room_id] || "");
      if (!want.has(id)) continue;
      // folder 列の1セルだけを書き換える（updated_at も含め他の列には触れない）
      sh.getRange(i + 1, idx.folder + 1).setValue(folder);
      moved.push(id);
      want.delete(id);
    }
    if (folder) addFolderToList_(folder);
    return { folder: folder, moved: moved, notFound: Array.from(want) };
  } finally {
    lock.releaseLock();
  }
}

// -------------------------
// Helpers
// -------------------------

function normalizePostBody_(body) {
  if (body && body.rowsJson && !body.rows) {
    try {
      body.rows = JSON.parse(String(body.rowsJson));
    } catch (err) {
      throw new Error("VALIDATION_ERROR: rowsJson");
    }
  }
  return body || {};
}

function parseBody_(e) {
  const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "";
  const type = (e && e.postData && e.postData.type) ? String(e.postData.type) : "";

  if (type.indexOf("application/json") >= 0 || !type) {
    try {
      return JSON.parse(raw || "{}");
    } catch {
      return {};
    }
  }

  // form-urlencoded fallback (for iframe posts)
  if (type.indexOf("application/x-www-form-urlencoded") >= 0) {
    return parseQueryString_(raw || "");
  }

  return {};
}

function parseQueryString_(qs) {
  const out = {};
  (qs || "").split("&").forEach(pair => {
    if (!pair) return;
    const i = pair.indexOf("=");
    const k = i >= 0 ? pair.slice(0, i) : pair;
    const v = i >= 0 ? pair.slice(i + 1) : "";
    const key = decodeURIComponent(k.replace(/\+/g, " "));
    const val = decodeURIComponent(v.replace(/\+/g, " "));
    out[key] = val;
  });
  return out;
}

function getProp_(k) {
  return PropertiesService.getScriptProperties().getProperty(k);
}

let ssCache_ = null;

function getSs_() {
  // 1回のリクエスト内で何度も openById しない（保存の高速化）
  if (ssCache_) return ssCache_;
  const id = String(getProp_("SPREADSHEET_ID") || "");
  if (!id) throw new Error("Missing SPREADSHEET_ID");
  ssCache_ = SpreadsheetApp.openById(id);
  return ssCache_;
}

/** Apps Script エディタ左上のプロジェクト名を設定（Drive 上のファイル名） */
function ensureProjectName_() {
  try {
    const file = DriveApp.getFileById(ScriptApp.getScriptId());
    if (file.getName() !== PROJECT_TITLE) {
      file.setName(PROJECT_TITLE);
    }
  } catch (err) {
    // Drive 権限がない環境ではスキップ（API 本体には影響しない）
    console.warn("ensureProjectName_ skipped:", err);
  }
}

/** エディタから手動実行してプロジェクト名だけ変更する場合 */
function renameProjectOnce() {
  ensureProjectName_();
}

function ensureSheets_() {
  // プロジェクト名の確認（Drive 呼び出し）は毎回のAPI処理では行わない（保存の高速化）。
  // 必要な場合はエディタから renameProjectOnce を手動実行する。
  const ss = getSs_();
  if (!ss.getSheetByName(SHEET_ROOMS)) {
    const sh = ss.insertSheet(SHEET_ROOMS);
    sh.appendRow([
      "room_id",
      "employee_name",
      "grade_index",
      "grade_name",
      "manager_name",
      "status",
      "created_at",
      "updated_at"
    ]);
  }
  if (!ss.getSheetByName(SHEET_ASSESSMENTS)) {
    const sh = ss.insertSheet(SHEET_ASSESSMENTS);
    sh.appendRow([
      "pk",
      "room_id",
      "item_key",
      "category",
      "middle",
      "item",
      "evaluator_role",
      "supervisor_index",
      "supervisor_name",
      "rating",
      "comment",
      "updated_at"
    ]);
  }

  if (!ss.getSheetByName(SHEET_MEMBERS)) {
    const sh = ss.insertSheet(SHEET_MEMBERS);
    sh.appendRow(["email", "name", "role"]);
  }

  if (!ss.getSheetByName(SHEET_SETTINGS)) {
    const sh = ss.insertSheet(SHEET_SETTINGS);
    sh.appendRow(["key", "value"]);
  }
}

function jsonOk_(data) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, data: data }))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonError(code, message) {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: false, error: code, message: message || "" }))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonpOk_(callback, data) {
  const cb = String(callback || "").trim();
  const payload = JSON.stringify({ ok: true, data: data });
  if (!cb) return ContentService.createTextOutput(payload).setMimeType(ContentService.MimeType.JSON);
  return ContentService
    .createTextOutput(`${cb}(${payload});`)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function jsonpError_(callback, code, message) {
  const cb = String(callback || "").trim();
  const payload = JSON.stringify({ ok: false, error: code, message: message || "" });
  if (!cb) return ContentService.createTextOutput(payload).setMimeType(ContentService.MimeType.JSON);
  return ContentService
    .createTextOutput(`${cb}(${payload});`)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function generateRoomId_(existsFn) {
  for (let i = 0; i < 5; i++) {
    const id = randomId_(8);
    if (!existsFn(id)) return id;
  }
  throw new Error("INTERNAL_ERROR: roomId collision");
}

function randomId_(len) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function hasRoomId_(roomsSheet, roomId) {
  const values = roomsSheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0] || "") === roomId) return true;
  }
  return false;
}

function compositeKey_(roomId, itemKey, role, supervisorIndex) {
  return [roomId, itemKey, role, String(supervisorIndex)].join("||");
}

function findRowByKey_(sheet, key, keyCol) {
  const values = sheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][keyCol - 1] || "") === key) return i + 1; // 1-indexed row
  }
  return -1;
}

function touchRoomUpdatedAt_(roomId, now) {
  const ss = getSs_();
  const rooms = ss.getSheetByName(SHEET_ROOMS);
  const header = rooms.getRange(1, 1, 1, rooms.getLastColumn()).getValues()[0];
  const idx = indexMapRooms_(header);
  const rowNum = findRoomRowNum_(rooms, roomId, idx);
  if (rowNum < 0) return;
  rooms.getRange(rowNum, idx.updated_at + 1).setValue(now);
}

function findRoomRowNum_(roomsSheet, roomId, idx) {
  const values = roomsSheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][idx.room_id] || "") === roomId) return i + 1;
  }
  return -1;
}

function guidelineIndexForTier_(tierIndex) {
  const map = [0, 1, 2, 3, 4, 5, 6];
  const i = Number(tierIndex);
  return map[i] !== undefined ? map[i] : 0;
}

function formatGradeLabel_(tierIndex, rank) {
  const tiers = ["育成", "ファーム", "スタメン", "キャプテン", "選手権監督", "監督", "名球会"];
  const i = Number(tierIndex);
  const name = tiers[i] || "育成";
  const r = String(rank || "").trim().toUpperCase();
  if (i === 0 || !r) return name;
  return name + r;
}

function normalizeGradeRank_(rank, tierIndex) {
  const i = Number(tierIndex);
  if (i === 0) return "";
  const r = String(rank || "").trim().toUpperCase();
  if (r === "L" || r === "M" || r === "H") return r;
  return "L";
}

function ensureRoomsColumns_(roomsSheet) {
  const lastCol = Math.max(1, roomsSheet.getLastColumn());
  const header = roomsSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const required = [
    "room_id",
    "employee_name",
    "grade_index",
    "grade_name",
    "manager_name",
    "status",
    "created_at",
    "updated_at",
    "grade_tier_index",
    "grade_rank",
    "grade_before_tier_index",
    "grade_before_rank",
    "grade_after_tier_index",
    "grade_after_rank",
    "folder"
  ];
  let changed = false;
  required.forEach(col => {
    if (header.indexOf(col) < 0) {
      header.push(col);
      changed = true;
    }
  });
  if (changed) {
    roomsSheet.getRange(1, 1, 1, header.length).setValues([header]);
  }
}

/**
 * rooms シートの見出し名に合わせて1行を組み立てる。
 * 列の並びや列数が環境ごとに違っても、正しい列に値が入るようにする。
 */
function buildRoomRow_(header, o) {
  const byName = {
    room_id: o.roomId,
    employee_name: o.employeeName,
    grade_index: o.gradeIndex,
    grade_name: o.gradeName,
    manager_name: o.managerName,
    status: o.status,
    created_at: o.createdAt,
    updated_at: o.updatedAt,
    grade_tier_index: o.gradeTierIndex,
    grade_rank: o.gradeRank,
    grade_before_tier_index: o.gradeBeforeTierIndex,
    grade_before_rank: o.gradeBeforeRank,
    grade_after_tier_index: o.gradeAfterTierIndex,
    grade_after_rank: o.gradeAfterRank,
    folder: o.folder || ""
  };
  return header.map(h => (Object.prototype.hasOwnProperty.call(byName, h) ? byName[h] : ""));
}

function getRoomById_(roomsSheet, roomId) {
  const values = roomsSheet.getDataRange().getValues();
  if (values.length <= 1) return null;
  const header = values[0];
  const idx = indexMapRooms_(header);
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (String(r[idx.room_id] || "") === roomId) return roomRowToObj_(r, idx);
  }
  return null;
}

function roomRowToObj_(row, idx) {
  const createdAt = row[idx.created_at] instanceof Date ? row[idx.created_at].toISOString() : "";
  const updatedAt = row[idx.updated_at] instanceof Date ? row[idx.updated_at].toISOString() : "";
  // 空欄セルは Number("") = 0（育成）にならないよう NaN 扱いにし、旧形式の grade_name から復元する
  const numOrNaN = v => (v === "" || v === null || v === undefined ? NaN : Number(v));
  let gradeTierIndex = idx.grade_tier_index >= 0 ? numOrNaN(row[idx.grade_tier_index]) : NaN;
  let gradeRank = idx.grade_rank >= 0 ? String(row[idx.grade_rank] || "") : "";
  const gradeName = String(row[idx.grade_name] || "");

  if (!Number.isFinite(gradeTierIndex)) {
    const parsed = parseLegacyGradeName_(gradeName);
    gradeTierIndex = parsed.tierIndex;
    gradeRank = parsed.rank;
  }

  let beforeTierIndex = idx.grade_before_tier_index >= 0
    ? numOrNaN(row[idx.grade_before_tier_index])
    : gradeTierIndex;
  let beforeRank = idx.grade_before_rank >= 0
    ? String(row[idx.grade_before_rank] || "")
    : gradeRank;
  if (!Number.isFinite(beforeTierIndex)) {
    beforeTierIndex = gradeTierIndex;
    beforeRank = gradeRank;
  }

  const afterTierRaw = idx.grade_after_tier_index >= 0 ? row[idx.grade_after_tier_index] : "";
  const afterTierIndex =
    afterTierRaw === "" || afterTierRaw === null || afterTierRaw === undefined
      ? ""
      : Number(afterTierRaw);
  const afterRank = idx.grade_after_rank >= 0 ? String(row[idx.grade_after_rank] || "") : "";

  return {
    roomId: String(row[idx.room_id] || ""),
    employeeName: String(row[idx.employee_name] || ""),
    gradeIndex: Number(row[idx.grade_index] || guidelineIndexForTier_(gradeTierIndex)),
    gradeName: gradeName || formatGradeLabel_(gradeTierIndex, gradeRank),
    gradeTierIndex: gradeTierIndex,
    gradeRank: gradeRank,
    gradeBeforeTierIndex: beforeTierIndex,
    gradeBeforeRank: beforeRank,
    gradeAfterTierIndex: Number.isFinite(afterTierIndex) ? afterTierIndex : "",
    gradeAfterRank: afterRank,
    gradeLabelBefore: formatGradeLabel_(beforeTierIndex, beforeRank),
    gradeLabelAfter:
      afterTierIndex === "" ? "" : formatGradeLabel_(afterTierIndex, afterRank),
    managerName: String(row[idx.manager_name] || ""),
    status: String(row[idx.status] || ""),
    // フォルダ列がない・空欄の既存ルームは "" ＝「未分類」として扱う（データは書き換えない）
    folder: idx.folder >= 0 ? String(row[idx.folder] || "").trim() : "",
    createdAt: createdAt,
    updatedAt: updatedAt
  };
}

function parseLegacyGradeName_(gradeName) {
  const name = String(gradeName || "").trim();
  if (!name || name === "育成選手" || name === "育成") return { tierIndex: 0, rank: "" };
  const m = name.match(/^(育成|ファーム|スタメン|キャプテン|選手権監督|監督|名球会)(L|M|H)?$/);
  if (m) {
    const tiers = ["育成", "ファーム", "スタメン", "キャプテン", "選手権監督", "監督", "名球会"];
    const tierIndex = tiers.indexOf(m[1]);
    return { tierIndex: tierIndex >= 0 ? tierIndex : 0, rank: m[2] || "" };
  }
  const legacy = ["育成選手", "ファーム", "スタメン", "キャプテン", "選手権監督", "監督", "名球会"];
  const li = legacy.indexOf(name);
  if (li >= 0) {
    const map = [0, 1, 2, 3, 4, 5, 6];
    return { tierIndex: map[li] || 0, rank: "" };
  }
  return { tierIndex: 0, rank: "" };
}

function indexMapRooms_(header) {
  const map = {};
  header.forEach((h, i) => (map[String(h)] = i));
  return {
    room_id: map["room_id"] ?? 0,
    employee_name: map["employee_name"] ?? 1,
    grade_index: map["grade_index"] ?? 2,
    grade_name: map["grade_name"] ?? 3,
    manager_name: map["manager_name"] ?? 4,
    status: map["status"] ?? 5,
    created_at: map["created_at"] ?? 6,
    updated_at: map["updated_at"] ?? 7,
    grade_tier_index: map["grade_tier_index"] ?? -1,
    grade_rank: map["grade_rank"] ?? -1,
    grade_before_tier_index: map["grade_before_tier_index"] ?? -1,
    grade_before_rank: map["grade_before_rank"] ?? -1,
    grade_after_tier_index: map["grade_after_tier_index"] ?? -1,
    grade_after_rank: map["grade_after_rank"] ?? -1,
    folder: map["folder"] ?? -1
  };
}

function indexMap_(header) {
  const map = {};
  header.forEach((h, i) => (map[String(h)] = i));
  return {
    room_id: map["room_id"],
    item_key: map["item_key"],
    category: map["category"],
    middle: map["middle"],
    item: map["item"],
    evaluator_role: map["evaluator_role"],
    supervisor_index: map["supervisor_index"],
    supervisor_name: map["supervisor_name"],
    rating: map["rating"],
    comment: map["comment"],
    updated_at: map["updated_at"]
  };
}

function roomSummaryRow_(r, stats) {
  return {
    roomId: r.roomId,
    employeeName: r.employeeName,
    gradeName: r.gradeName,
    gradeTierIndex: r.gradeTierIndex,
    gradeRank: r.gradeRank,
    gradeBeforeTierIndex: r.gradeBeforeTierIndex,
    gradeBeforeRank: r.gradeBeforeRank,
    gradeAfterTierIndex: r.gradeAfterTierIndex,
    gradeAfterRank: r.gradeAfterRank,
    gradeLabelBefore: r.gradeLabelBefore || r.gradeName,
    gradeLabelAfter: r.gradeLabelAfter || "",
    managerName: r.managerName,
    folder: r.folder || "",
    selfAvg: stats.selfAvg,
    managerAvg: stats.managerAvg,
    lastUpdatedAt: stats.last
  };
}

function getRoomsSummary_(limit) {
  const ss = getSs_();
  const roomsSheet = ss.getSheetByName(SHEET_ROOMS);
  ensureRoomsColumns_(roomsSheet);
  const roomsValues = roomsSheet.getDataRange().getValues();
  if (roomsValues.length <= 1) return [];
  const roomsHeader = roomsValues[0];
  const ridx = indexMapRooms_(roomsHeader);
  const rooms = [];
  for (let i = 1; i < roomsValues.length; i++) {
    rooms.push(roomRowToObj_(roomsValues[i], ridx));
  }

  // Aggregate assessments for averages + lastUpdatedAt
  const aSheet = ss.getSheetByName(SHEET_ASSESSMENTS);
  const aValues = aSheet.getDataRange().getValues();
  if (aValues.length <= 1) {
    return rooms
      .map(r => roomSummaryRow_(r, { selfAvg: 0, managerAvg: 0, last: r.updatedAt }))
      .slice(0, limit);
  }
  const aHeader = aValues[0];
  const aidx = indexMap_(aHeader);

  const agg = new Map(); // roomId -> {selfSum,selfCount, mgrItems: Map(itemKey -> {sum,count}), last}

  for (let i = 1; i < aValues.length; i++) {
    const r = aValues[i];
    const roomId = String(r[aidx.room_id] || "");
    if (!roomId) continue;
    const role = String(r[aidx.evaluator_role] || "");
    const itemKey = String(r[aidx.item_key] || "");
    const rating = Number(r[aidx.rating] || 0);
    const updatedAt = r[aidx.updated_at] instanceof Date ? r[aidx.updated_at].toISOString() : "";

    if (!agg.has(roomId)) agg.set(roomId, { selfSum: 0, selfCount: 0, mgrItems: new Map(), last: "" });
    const a = agg.get(roomId);
    if (updatedAt && updatedAt > a.last) a.last = updatedAt;

    if (rating > 0 && role === "employee") {
      a.selfSum += rating;
      a.selfCount += 1;
    }
    // 上司評価: 評価済み（rating > 0）の上司全員を項目ごとに平均する。
    // 未入力（0点）は計算に含めない。
    if (rating > 0 && role === "manager") {
      let m = a.mgrItems.get(itemKey);
      if (!m) {
        m = { sum: 0, count: 0 };
        a.mgrItems.set(itemKey, m);
      }
      m.sum += rating;
      m.count += 1;
    }
  }

  const out = rooms.map(r => {
    const a = agg.get(r.roomId) || { selfSum: 0, selfCount: 0, mgrItems: new Map(), last: "" };
    const selfAvg = a.selfCount ? a.selfSum / a.selfCount : 0;
    let mgrItemSum = 0;
    let mgrItemCount = 0;
    a.mgrItems.forEach(m => {
      if (m.count > 0) {
        mgrItemSum += m.sum / m.count;
        mgrItemCount += 1;
      }
    });
    const mgrAvg = mgrItemCount ? mgrItemSum / mgrItemCount : 0;
    return roomSummaryRow_(r, { selfAvg: selfAvg, managerAvg: mgrAvg, last: a.last || r.updatedAt });
  });

  out.sort((a, b) => String(b.lastUpdatedAt).localeCompare(String(a.lastUpdatedAt)));
  return out.slice(0, Math.max(1, Math.min(500, limit)));
}

function getRoomDetailSummary_(roomId) {
  const ss = getSs_();
  const roomsSheet = ss.getSheetByName(SHEET_ROOMS);
  const room = getRoomById_(roomsSheet, roomId);
  if (!room) throw new Error("NOT_FOUND");

  const aSheet = ss.getSheetByName(SHEET_ASSESSMENTS);
  const aValues = aSheet.getDataRange().getValues();
  if (aValues.length <= 1) {
    return { room: room, byCategory: [], byMiddle: [], items: [], comments: [] };
  }
  const aHeader = aValues[0];
  const aidx = indexMap_(aHeader);

  // itemKey -> {category,middle,item,selfRating, mgrRating, selfComment, mgrComment, mgrName}
  const map = {};
  let last = "";

  for (let i = 1; i < aValues.length; i++) {
    const r = aValues[i];
    if (String(r[aidx.room_id] || "") !== roomId) continue;
    const itemKey = String(r[aidx.item_key] || "");
    const category = String(r[aidx.category] || "");
    const middle = String(r[aidx.middle] || "");
    const item = String(r[aidx.item] || "");
    const role = String(r[aidx.evaluator_role] || "");
    const sidx = Number(r[aidx.supervisor_index] || 0);
    const sname = String(r[aidx.supervisor_name] || "");
    const rating = Number(r[aidx.rating] || 0);
    const comment = String(r[aidx.comment] || "");
    const updatedAt = r[aidx.updated_at] instanceof Date ? r[aidx.updated_at].toISOString() : "";
    if (updatedAt && updatedAt > last) last = updatedAt;

    if (!map[itemKey]) map[itemKey] = { itemKey, category, middle, item, selfRating: 0, selfComment: "", sups: [] };
    const it = map[itemKey];
    if (role === "employee") {
      it.selfRating = rating;
      it.selfComment = comment;
    } else if (role === "manager") {
      while (it.sups.length <= sidx) it.sups.push({ name: "", rating: 0, comment: "" });
      it.sups[sidx] = { name: sname, rating: rating, comment: comment };
    }
  }

  // 上司評価: 評価済み（rating > 0）の上司のみで平均。未入力は0点扱いしない。
  const items = Object.keys(map).map(k => {
    const it = map[k];
    const rated = it.sups.filter(s => Number(s.rating) > 0);
    const managerRating = rated.length
      ? rated.reduce((s, x) => s + Number(x.rating), 0) / rated.length
      : 0;
    const firstNamed = rated[0] || it.sups[0] || { name: "", comment: "" };
    return {
      itemKey: it.itemKey,
      category: it.category,
      middle: it.middle,
      item: it.item,
      selfRating: it.selfRating,
      selfComment: it.selfComment,
      managerRating: managerRating,
      managerComment: firstNamed.comment || "",
      managerName: firstNamed.name || "",
      supervisors: it.sups
    };
  });

  const byCategoryMap = new Map();
  const byMiddleMap = new Map();
  const comments = [];

  items.forEach(it => {
    const cKey = it.category;
    if (!byCategoryMap.has(cKey)) byCategoryMap.set(cKey, { category: it.category, selfSum: 0, selfCount: 0, mgrSum: 0, mgrCount: 0 });
    const c = byCategoryMap.get(cKey);
    if (it.selfRating > 0) { c.selfSum += it.selfRating; c.selfCount += 1; }
    if (it.managerRating > 0) { c.mgrSum += it.managerRating; c.mgrCount += 1; }

    const mKey = `${it.category}::${it.middle}`;
    if (!byMiddleMap.has(mKey)) byMiddleMap.set(mKey, { category: it.category, middle: it.middle, selfSum: 0, selfCount: 0, mgrSum: 0, mgrCount: 0 });
    const m = byMiddleMap.get(mKey);
    if (it.selfRating > 0) { m.selfSum += it.selfRating; m.selfCount += 1; }
    if (it.managerRating > 0) { m.mgrSum += it.managerRating; m.mgrCount += 1; }

    if (it.selfComment) comments.push({ role: "employee", itemKey: it.itemKey, category: it.category, middle: it.middle, item: it.item, comment: it.selfComment });
    (it.supervisors || []).forEach((sup, si) => {
      if (sup && String(sup.comment || "").trim()) {
        comments.push({ role: "manager", itemKey: it.itemKey, category: it.category, middle: it.middle, item: it.item, comment: sup.comment, name: sup.name || `上司${si + 1}` });
      }
    });
  });

  const byCategory = [...byCategoryMap.values()].map(x => ({
    category: x.category,
    selfAvg: x.selfCount ? x.selfSum / x.selfCount : 0,
    managerAvg: x.mgrCount ? x.mgrSum / x.mgrCount : 0
  }));

  const byMiddle = [...byMiddleMap.values()].map(x => ({
    category: x.category,
    middle: x.middle,
    selfAvg: x.selfCount ? x.selfSum / x.selfCount : 0,
    managerAvg: x.mgrCount ? x.mgrSum / x.mgrCount : 0
  }));

  return { room: room, lastUpdatedAt: last || room.updatedAt, byCategory, byMiddle, items, comments };
}
