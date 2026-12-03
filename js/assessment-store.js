import { apiCall, getApiConfig } from "./api.js";

// Data shape is intentionally close to current index.html localStorage format:
// assessments[itemKey] = { selfRating, selfComment, supervisors: [{name,rating,comment}], updatedAt }

export function isApiEnabled() {
  const { apiUrl, apiToken } = getApiConfig();
  return Boolean(apiUrl && apiToken);
}

export async function getAssessment(roomId) {
  return await apiCall("getAssessment", { roomId });
}

export async function saveAssessment(input) {
  // input: { roomId, itemKey, category, middle, item, evaluatorRole, supervisorIndex, supervisorName, rating, comment }
  return await apiCall("saveAssessment", input);
}

export async function saveAssessmentBatch(roomId, rows) {
  return await apiCall("saveAssessmentBatch", { roomId, rows });
}

export async function createRoom(input) {
  // input: { employeeName, gradeIndex, gradeName, managerName }
  return await apiCall("createRoom", input);
}

export async function deleteRoom(roomId) {
  return await apiCall("deleteRoom", { roomId });
}

export async function updateRoomGrade(input) {
  return await apiCall("updateRoomGrade", input);
}

export async function getRooms(limit = 200) {
  return await apiCall("getRooms", { limit });
}

/** ルーム一覧＋評価平均（管理画面・TOP の一覧用） */
export async function getRoomSummaries(limit = 200) {
  return await apiCall("getRoomSummary", { limit });
}

/** 軽量な更新検知（ポーリング用）。roomsシートの updatedAt のみ返す */
export async function getRoomVersion(roomId) {
  return await apiCall("getRoomVersion", { roomId });
}


/** ルーム一覧のフォルダ名一覧 */
export async function getFolders() {
  return await apiCall("getFolders", {});
}

/** フォルダを作成（同名があれば何もしない） */
export async function createFolder(name) {
  return await apiCall("createFolder", { name });
}

/** ルームの所属フォルダだけを変更（ルームID・URL・評価データは変わらない）。folder="" で未分類 */
export async function moveRooms(roomIds, folder) {
  return await apiCall("moveRooms", { roomIds, folder });
}
