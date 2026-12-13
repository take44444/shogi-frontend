# 将棋フロントエンド

盤・駒・対局空間を確認するローカルプレビューです。
対局、認証、バックエンド・Live2Dへの接続は未実装です。

## 起動

Node.js 20.19以降を使用します。

```sh
npm ci
npm run dev
```

`/` は対局画面、`/room.html` は空間全体、`/intro.html` は導入の確認画面です。

`/artwork/player-hud/` はプレイヤー情報用アセットの一覧です。

## ビルド

```sh
npm run build
npm run preview
```

## 検証

```sh
npx playwright install chromium
npm run verify:environment
npm run verify:match
npm run verify:intro
npm run verify:lighting
npm run verify:materials
node scripts/verify-stage-layout.mjs
node scripts/verify-stage-layout.mjs --intro
```

既存のChromiumを使う場合は `CHROMIUM_PATH=/path/to/chromium` を指定します。
対局画面の検証画像は、実行結果に表示される一時ディレクトリに保存します。
他の検証結果はGit対象外の `test-results/` に保存します。
