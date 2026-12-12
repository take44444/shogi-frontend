# 将棋フロントエンド

盤・駒・人物画を確認するブラウザ用プレビューです。
対局、認証、[バックエンド](https://github.com/take44444/shogi-backend)への接続は未実装です。
名前・段位・時計は固定のサンプルです。投了は確認後にローカルの表示を終了し、結果を送信・保存しません。

## 起動

Node.js 20.19以降を使用します。

```sh
npm ci
npm run dev
```

`/` は対局画面、`/room.html` は空間全体、`/intro.html` は導入の再生・停止・進行度の確認画面です。
配信用ファイルは `npm run build` で生成し、`npm run preview` で確認します。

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
結果と確認画像はGit対象外の `test-results/` に保存します。

[Blenderの編集・出力手順](assets-src/blender/README.md)と[画像の制作元](assets-src/artwork/README.md)を参照してください。
