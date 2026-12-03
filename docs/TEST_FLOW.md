# 改修の確認手順（ローカル模擬 → テストサイト → 本番）

## 1. ローカル模擬環境（本番の GAS には接続しない）

`gas/Code.gs` をそのまま手元の Node.js で動かし、スプレッドシートの代わりにメモリ上の表を使います。
初期データはすべて架空です（以前の形式のルーム `legacy01` / `legacy02` を含む）。

```powershell
node scripts/mock-gas.cjs 8788
```

```powershell
$env:MOCK_API_URL="http://localhost:8788/exec"; node scripts/serve.cjs 8787
```

- 画面: http://localhost:8787/top.html （パスワードは `scripts/mock-config.cjs` に記載の模擬用の値）
- `serve.cjs` は `MOCK_API_URL` があるときだけ、配信する `env.js` の接続先を模擬GASに差し替えます（`env.js` ファイル自体は変更しません）。
- 模擬GASの中身の確認: http://localhost:8788/__dump ／ 初期化: http://localhost:8788/__reset

面談の場面の自動テスト（模擬GASにつながっていないと中止します）:

```powershell
node scripts/e2e-mock-interview.mjs
```

> 注意: `scripts/e2e-save-test.mjs` / `e2e-save-live.mjs` / `e2e-concurrent.mjs` は **本番の GAS に直接書き込みます**。使わないでください。

## 2. テストサイト（rhr_action-dev）

現在の `env.js` は本番と同じ GAS に接続しています。テストサイトで試す前に、テスト専用の GAS を用意します。

1. 新しい Google スプレッドシートを作成（例: `RHR_行動指針_評定データ_TEST`）。中身は空でよい（実在の社員データはコピーしない）。
2. そのスプレッドシートから Apps Script を開き、`gas/Code.gs`（今回の改修版）を貼り付ける。
3. スクリプト プロパティに `API_TOKEN`（本番とは別の値）と `SPREADSHEET_ID`（テスト用のID）を設定。
4. ウェブアプリとしてデプロイし、`/exec` の URL を控える。
5. テストサイトの `env.js` の `apiUrl` / `apiToken` をテスト用の値に変更してから、テストサイトに反映する。
6. PC 2 台以上で、本人・上司A・上司B に分かれて面談の流れを確認する。

## 3. 本番への反映（順番が大事）

1. 本番データのバックアップ（スプレッドシートのコピーを作成）。
2. **先に本番の GAS を更新して「新バージョン」で再デプロイ**する。
   - 画面だけ先に新しくすると、旧 GAS が「名前だけの行」を空欄として上書きし、他の評価者の点数・コメントが消える恐れがあります。
   - 新しい GAS は、初回の呼び出し時に `rooms` シートの見出しへ `folder` 列を1つ追加します（既存行の値は書き換えません。空欄＝未分類）。
3. 本番サイト（rhr_action）に画面側のファイルを反映する。`env.js` は本番用（`env.production.js` の内容）のまま。
