# 将棋フロントエンド

将棋のブラウザクライアントです。
対局とアカウントの処理には[shogi-backend](https://github.com/take44444/shogi-backend)を使用します。

見た目の基準は[ビジュアル設計](docs/design.md)を参照してください。

## ブラウザで表示する

Node.js 20.19以降を使用します。

```sh
npm ci
npm run dev
```

駒のGLBには実際の浅い彫り、細かな縦木目、黒と朱の漆の材質を内蔵しています。詳しくは [駒の材質と生成方法](assets-src/blender/pieces/ichiji/surface-design.md) を参照してください。

表示されたローカルURLの `/` は対局画面のプレビューです。後手を右上、先手を左下に配置しています。人物画と3Dの床・暖色の灯りを組み込み、名前・段位・時計はサンプルです。時計は進みません。**投了**は確認後にローカルのプレビューを終了します。結果の送信や保存はありません。

`/room.html` は床・柵・左側の障子・灯籠を引いた視点で確認する静止画面です。対局画面 `/` は、遠景から盤へ寄る導入を自動再生します。

現在はレイアウトとアセットの確認段階です。対局、認証、バックエンド接続は実装していません。

配信用ファイルの生成は `npm run build`、生成結果のローカル表示は `npm run preview` を使います。

## ブラウザ検証

PlaywrightのChromiumを準備して実行します。

```sh
npx playwright install chromium
npm run verify:environment
npm run verify:match
npm run verify:intro
npm run verify:lighting
npm run verify:materials
```

`node scripts/verify-stage-layout.mjs` と `node scripts/verify-stage-layout.mjs --intro` は3Dアセットを読み込まず、実際のページでcanvasの配置を確認します。DPR 1・2・1.25と小数位置の親要素で、左上の物理ピクセル境界と中央配置を確認します。

既存のChromiumを使う場合は `CHROMIUM_PATH=/path/to/chromium npm run verify:match` を実行します。
`verify:environment` は3D空間の寸法、灯籠の支柱、床の材質と実際の照明・反射、対局用と全景の静止視点を確認します。
`verify:match` は全15種の読み込み、初期配置40枚、盤と駒台の収まり、対局プレビューの画面幅変更、盤・駒台とカード・投了ボタンの非重複、キーボードでの投了確認、読み込み失敗を確認します。
検証はローカルサーバーを起動し、実際のブラウザで駒の読み込み、初期配置、画面幅変更、読み込み失敗の表示を確認します。
`verify:lighting` は駒の移動・持ち上げ・反転後の実時間の影とGTAO、`verify:materials` は盤・駒台・床のPBR画像と色空間を確認します。
スクリーンショットと検証結果はGit対象外の `test-results/` に保存します。

材質と光源の分担は[盤上の描画と陰影](docs/rendering.md)を参照してください。

3Dアセットの編集用ファイルと操作手順は [Blenderで制作を始める](assets-src/blender/README.md) を参照してください。

## 開始演出を確認する

`npm run dev` で起動し、`/intro.html` を開きます。再生、一時停止、進行度の指定で、引きの視点から盤へ寄る導入を確認できます。対局画面 `/` は導入を自動再生します。

```sh
npm run verify:intro
```
