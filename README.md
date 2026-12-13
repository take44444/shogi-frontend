# 将棋フロントエンド

盤・駒・対局空間を確認するブラウザ用プレビューです。
対局、認証、[バックエンド](https://github.com/take44444/shogi-backend)への接続は未実装です。
名前・段位・時計は固定のサンプルです。投了は確認後にローカルの表示を終了し、結果を送信・保存しません。

[対局画面のプレビュー](docs/previews/match-hud.png)

## 起動

Node.js 20.19以降を使用します。

```sh
npm ci
npm run dev
```

`/` は対局画面、`/room.html` は空間全体、`/intro.html` は導入の再生・停止・進行度の確認画面です。
配信用ファイルは `npm run build` で生成し、`npm run preview` で確認します。

対局者カードは後手を左奥の駒台、先手を右手前の駒台の少し上に配置し、金縁の円形フレームと桜、名前・段位、独立した持ち時間の時計を表示します。
各フレーム内には196×204pxの空の `.character-model[data-character-slot]` を確保しています。外側への描画も許可しています。人物画、Live2D SDK、モデルの読み込みは未実装です。
床と駒台は既存GLBの木目・法線・粗さマップを保ったまま、読み込み後のマテリアル色で紫漆の表情を調整しています。
遠景画像も表示時の色を抑えています。読み込んだ盤と天板の境界から駒台全体を移動し、後手側は奥端、先手側は手前端を盤の着座辺に揃えます。対局・導入・空間プレビューで同じ配置を使います。対局画面と導入の終了位置は、フレーム240px・駒台との間隔16px・上余白16pxの計272pxを上に、天板・幕板の余白16pxを下に確保して盤面と駒台の天板・幕板を収めます。盤の面取りと前面を見せながら、盤の下部と脚の先は画面下に切れる構図にし、盤面の読みやすさを優先しています。形状の削除・縮小は行いません。カメラの仰角67度と画角30度は保ち、距離と注視位置を調整しています。元のGLB・画像、盤・駒の形状とマテリアル、照明は維持しています。右上には投了だけを表示します。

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
指定したサイズで選択操作、モデル領域、時計ラベル、モーダルの表示とキーボード操作を確認し、比較用のdesktop基準も検証します。
装飾のSVGを実際に描いた不透明画素と、3Dから投影した9×9の盤面および両駒台の天板を比較し、操作領域を隠さないことを検証します。盤の前面や駒台の脚との重なりは許可します。時計のSVGマスクと先後・名前・段位の領域も比較し、時計の装飾で文字が隠れないことと、意図的な重なりを検出できることを検証します。
着座辺の一致、駒台全体の移動、各フレームと駒台の対応・間隔・画面内への収まりを検証します。以前のカメラは `scripts/fixtures/match-camera.json` に比較用として残し、導入終了位置と対局カメラが一致することも検証します。
日本語の明朝体は `public/fonts/noto-serif-jp/` に同梱したNoto Serif JPを使用します。制作元とライセンスは同ディレクトリにあります。

HUDの見た目を反復確認する場合は、開発サーバーをポート5175で起動し、`node scripts/review-match.mjs` で実際のWebGL画像と盤面背景を撮影します。その後の `node scripts/review-match.mjs --ui-only` は、撮影済みの盤面背景と実際のHTML・CSS・フォントを使用します。UIのみの画像はWebGL検証の代わりにはなりません。
desktop以外を指定した実行では基準画像を再撮影せず、共通のステージ配置・読み込み失敗検証は省略します。これらは `--layout=desktop` または引数なしで実行します。
分割実行の結果は `test-results/match-verification-<layout>.json`、指定サイズの画像は `test-results/match-<layout>.png` に保存し、検証範囲を結果JSONに記録します。

[Blenderの編集・出力手順](assets-src/blender/README.md)と[画像の制作元](assets-src/artwork/README.md)を参照してください。
