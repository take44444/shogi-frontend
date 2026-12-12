# 将棋フロントエンド

盤・駒・対局空間を確認するブラウザ用プレビューです。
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

対局者カードは名前・段位・時計と桜の装飾を表示し、人物画や空の画像枠は表示しません。
カードの外側への描画は許可していますが、Live2Dのモデル表示・連携は未実装です。
床と駒台は既存GLBの木目・法線・粗さマップを保ったまま、読み込み後のマテリアル色で紫漆の表情を調整しています。
遠景画像も表示時の色を抑えています。元のGLB・画像、盤・駒のマテリアル、照明とカメラの設定は変更していません。

## 検証

```sh
npx playwright install chromium
npm run verify:environment
npm run verify:match
npm run verify:match -- --layout=mobile
npm run verify:intro
npm run verify:lighting
npm run verify:materials
node scripts/verify-stage-layout.mjs
node scripts/verify-stage-layout.mjs --intro
```

既存のChromiumを使う場合は `CHROMIUM_PATH=/path/to/chromium` を指定します。
結果と確認画像はGit対象外の `test-results/` に保存します。

`verify:match` は引数なしで全画面サイズと共通の操作・読み込み失敗を検証します。
`--layout=` では `desktop`、`fractional`、`medium`、`narrow`、`mobile`、`landscape`、`retina` のいずれかを指定でき、重い描画検証を分割して実行できます。
指定したサイズで選択操作・装飾の重なり・モーダルの表示とキーボード操作を確認し、比較用のdesktop基準も検証します。
desktop以外を指定した実行では基準画像を再撮影せず、共通のステージ配置・読み込み失敗検証は省略します。これらは `--layout=desktop` または引数なしで実行します。
分割実行の結果は `test-results/match-verification-<layout>.json`、指定サイズの画像は `test-results/match-<layout>.png` に保存し、検証範囲を結果JSONに記録します。

[Blenderの編集・出力手順](assets-src/blender/README.md)と[画像の制作元](assets-src/artwork/README.md)を参照してください。
