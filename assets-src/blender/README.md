# Blenderの編集と出力

Blender 5.3を使用します。コマンドはリポジトリのルートで実行します。

| 編集ファイル | 用途 |
| --- | --- |
| `shogi-assets.blend` | 盤・駒台。`Shogi_Asset_Studio` シーン |
| `pieces/ichiji/ichiji.blend` | 一字彫の駒 |
| `terrace/terrace.blend` | 露台。`Terrace_Environment` シーン |

ファイルを開き、テンキーの **0** でカメラ表示に切り替えます。
盤・駒台を出力するには、**Scripting** で内蔵の `export_blockout.py` を選び、**スクリプト実行**を使います。
出力先は `public/models/blockout/shogi-blockout.glb` です。

スクリプトや入力JSONを変更した場合は、対応する内蔵テキストも更新して保存します。

## 再生成

盤・駒台の新規シーンは、空のBlenderファイルで `setup_scene.py` を実行し、`shogi-assets.blend` として保存します。
既存シーンへ重ねて実行できません。

露台の編集ファイル、GLB、設定JSONを再生成します。

```sh
blender --background --factory-startup --python-exit-code 1 --python assets-src/blender/terrace/generate.py
```

木材色を保持して材質とGLBを焼き直します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/terrace/terrace.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
```

## 検証

```sh
node assets-src/blender/verify_structure.mjs
node assets-src/blender/verify_wood_chroma.mjs
npm run verify:materials
npm run verify:environment
npm run verify:lighting
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/verify_game_camera.py
```
