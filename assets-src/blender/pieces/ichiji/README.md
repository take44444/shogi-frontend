# 一字彫の駒

[天童佐藤敬商店の清風作・一字彫](https://shogi-koma.jp/?pid=168537976)の商品写真4枚から字形を取り出した15種のアセットです。
写真のURL・掲載元・ハッシュは `references/manifest.json`、切り出し範囲は `pieces.json` に記録しています。
元写真はリポジトリに含めません。写真由来の字形の公開素材ライセンスや本番配布の許諾は確認できていません。

`glyph-atlas.png`、`pieces.json`、`shape-profiles.json`、`ink-palette.json` が再生成の入力です。
アトラスの筆画を維持し、フォントへの置き換えや膨張・収縮を行いません。
形状と彫りは写真からの近似です。有限メッシュでは部分透明の画素すべてを立体として再現できません。
朱色のRGB値はこの制作物の近似で、伝統色の規格値ではありません。

## 編集と再生成

`ichiji.blend` の `Ichiji_Closeup` は全15種、`Ichiji_Game_Preview` は盤上、`Ichiji_Macro` は彫りの拡大表示です。
`Ichiji_Export` は出力用で、15モデルを同じ原点に配置しています。

Blender 5.3で、リポジトリのルートから実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/generate.py
```

生成は `ichiji.blend` と `public/models/pieces/ichiji/` のGLB・マニフェストを更新します。
生成画像と形状検証結果はGit対象外の `test-results/piece-generation/` に保存します。
`generate(geometry_only=True)` は画像生成前の形状検証で止まります。

確認画像は各シーンを **F12** で描画します。保存先は `test-results/piece-generation/` です。

## 検証

```sh
node assets-src/blender/pieces/ichiji/verify.mjs
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/verify_blender.py
```

結果は `test-results/piece-verification/` に保存します。
[木材色の再生成と共通の検証](../../README.md)も参照してください。
