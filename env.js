/** テストサイト環境（rhr_action-dev）— テスト専用のGAS・スプレッドシート「RHR行動指針アプリ_テスト用」に接続。本番データには触れない */
window.APP_ENV = {
  id: "development",
  label: "テスト版",
  title: "行動指針ビューア（テスト版）",
  storageKey: "rhr-guideline-test-assessment",
  userNameKey: "rhr-guideline-test-user-name",
  myGradeKey: "rhr-guideline-test-my-grade",
  authSessionKey: "rhr_guideline_auth_test_v2",
  accessPasswordHash: "69349d0cdf7c997ff04732def28eb6ecaa21ab9a3cb2d3e2b6315258c043cb0b",
  minutesKey: "rhr-guideline-test-mtg-minutes",
  openaiApiKey: "",

  // テスト専用 Google Apps Script Web App
  // - apiUrl: テスト用GASのデプロイURL（/exec）← デプロイ後に設定
  // - apiToken: テスト用GASのスクリプトプロパティ API_TOKEN と同じ値（本番とは別）
  apiUrl: "https://script.google.com/macros/s/AKfycbywobvdhuspO65sILRyqoCCRyfXVJOhk2fWI3vaNbRBcACahoy7L4jN6RXf_RtsP7-9rA/exec",
  apiToken: "rhrtest_yLBBATbDx9TdWNfeLmFLAGJepiPNAWzcEc5PXUVA"
};