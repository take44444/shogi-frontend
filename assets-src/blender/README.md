# Blenderの編集と再生成

Blender 5.3を使用します。コマンドはリポジトリのルートで実行します。
スクリプトや入力JSONを変更した場合は、対応する内蔵テキストも更新して保存します。

盤・駒台の編集は `shogi-assets.blend` で行います。
保存済みの `Shogi_Asset_Studio` シーンを開き、Object Modeで内蔵の `export_blockout.py` を実行します。
`setup_scene.py` は空のBlenderファイルで実行します。既存シーンへ重ねて実行できません。

対局ページの「縦穴の聖所」は、`sanctuary/sanctuary.blend` で編集できます。
生成スクリプトから編集用ファイルとブラウザー用の GLB を作り直す場合は、次のコマンドを実行します。

```sh
blender --background --factory-startup --python-exit-code 1 --python assets-src/blender/sanctuary/generate.py
```

寸法はメートルで、石台の最上段が盤と駒台の設置面、`Sanctuary_Daylight` が日差しの起点です。
石材のテクスチャは `sanctuary/textures/` に含まれています。 [素材とライセンス](sanctuary/README.md)

一字駒を再生成する場合は、盤の編集ファイルを開いて実行します。
字形は駒の表面の色テクスチャに焼き込みます。
写真由来の字形の利用条件は [LICENSE.txt](pieces/ichiji/LICENSE.txt) を確認してください。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/generate.py
```

形状を再生成せず木材色を保持して材質を焼き直す場合は、対象の編集ファイルを開いて実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
```
