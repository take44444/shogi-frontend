# 一字彫の駒の編集と再生成

写真由来の字形を使用しています。公開素材ライセンスや本番配布の許諾は未確認です。

Blender 5.3を使用します。
`ichiji.blend` の `Ichiji_Closeup` は全15種、`Ichiji_Game_Preview` は盤上、`Ichiji_Macro` は彫りの拡大表示です。
`Ichiji_Export` は出力用です。

`glyph-atlas.png`、`pieces.json`、`shape-profiles.json`、`ink-palette.json` を入力として、リポジトリのルートから実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/generate.py
```

生成は `ichiji.blend` と `public/models/pieces/ichiji/` のGLB・マニフェストを更新します。
生成画像と形状検証結果はGit対象外の `test-results/piece-generation/` に保存します。
確認画像は各シーンを **F12** で描画します。

## 検証

```sh
node assets-src/blender/pieces/ichiji/verify.mjs
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/verify_blender.py
```

結果は `test-results/piece-verification/` に保存します。
