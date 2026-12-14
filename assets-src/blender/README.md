# Blenderの編集と再生成

Blender 5.3を使用します。コマンドはリポジトリのルートで実行します。
スクリプトや入力JSONを変更した場合は、対応する内蔵テキストも更新して保存します。

盤・駒台の編集は `shogi-assets.blend` で行います。
保存済みの `Shogi_Asset_Studio` シーンを開き、Object Modeで内蔵の `export_blockout.py` を実行します。
`setup_scene.py` は空のBlenderファイルで実行します。既存シーンへ重ねて実行できません。

露台を再生成する場合は、ファクトリー設定で起動します。

```sh
blender --background --factory-startup --python-exit-code 1 --python assets-src/blender/terrace/generate.py
```

一字駒を再生成する場合は、盤の編集ファイルを開いて実行します。
字形は駒の表面の色テクスチャに焼き込みます。
写真由来の字形の利用条件は [LICENSE.txt](pieces/ichiji/LICENSE.txt) を確認してください。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/pieces/ichiji/generate.py
```

形状を再生成せず木材色を保持して材質を焼き直す場合は、対象の編集ファイルを開いて実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/terrace/terrace.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
```
