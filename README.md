# 将棋フロントエンド

将棋のブラウザクライアントです。
対局とアカウントの処理には[shogi-backend](https://github.com/take44444/shogi-backend)を使用します。

見た目の方針と制作状況は[ビジュアル設計](docs/design.md)を参照してください。

## ブラウザで盤上の文字を確認する

Node.js 20.19以降を使用します。

```sh
npm ci
npm run dev
```

駒のGLBには実際の浅い彫り、細かな縦木目、黒と朱の漆の材質を内蔵しています。詳しくは [駒の材質と生成方法](assets-src/blender/pieces/ichiji/surface-design.md) を参照してください。

表示されたローカルURLを開きます。初期配置と全15種の比較配置を切り替え、盤上の駒を選択できます。
操作と確認項目は[盤上で一字彫を確認する](docs/game-review.md)を参照してください。
現在はアセットの確認画面です。対局、認証、バックエンド接続は実装していません。

配信用ファイルの生成は `npm run build`、生成結果のローカル表示は `npm run preview` を使います。

## ブラウザ検証

PlaywrightのChromiumを準備して実行します。

```sh
npx playwright install chromium
npm run verify:game
npm run verify:lighting
npm run verify:materials
```

既存のChromiumを使う場合は `CHROMIUM_PATH=/path/to/chromium npm run verify:game` を実行します。
検証はローカルサーバーを起動し、実際のブラウザで駒の読み込み、配置、選択、成りの比較、画面幅変更、読み込み失敗の表示を確認します。
`verify:lighting` は駒の移動・反転後の実時間の影、`verify:materials` は盤・駒台・床のPBR画像と色空間を確認します。
スクリーンショットと検証結果はGit対象外の `test-results/` に保存します。

材質と光源の分担は[盤上の描画と陰影](docs/rendering.md)を参照してください。

Blenderを参考にした照明のBと、実時間GTAOを加えたCは、[アニメーション付きの比較試作](docs/render-comparison.md)で確認できます。
開発サーバーの `/experiments/render-comparison/` で、同じ時間位置のB/Cを切り替えられます。

3Dアセットの編集用ファイルと操作手順は [Blenderで制作を始める](assets-src/blender/README.md) を参照してください。
