# 縦穴の聖所の石材

編集用の `sanctuary.blend` と対局ページ用の GLB は、リポジトリのルートから Blender 5.3 で再生成できます。

```sh
blender --background --factory-startup --python-exit-code 1 --python assets-src/blender/sanctuary/generate.py
```

`textures/` に Poly Haven の CC0 素材を収録しています。生成時に色マップの明暗をグレーに変換し、編集用ファイルと GLB に埋め込みます。法線と粗さ・アンビエントオクルージョンのデータはローカルの PNG から読み込みます。 [Poly Haven のライセンス](https://polyhaven.com/en/license)

- 壁、瓦礫、天井の破断面には Amal Kumar の Dark Rock を使っています。 [Dark Rock](https://polyhaven.com/a/dark_rock)
- 床、石段、天井の石積み、柱には Amal Kumar の Dark Rock 02 を使っています。 [Dark Rock 02](https://polyhaven.com/a/dark_rock_02)
- 石の粉には Rob Tuytel の Rock 01 を使っています。 [Rock 01](https://polyhaven.com/a/rock_01)

対局者の銘板には、上記の `textures/dark_rock_02_diff_2k.jpg` を縮小した `public/artwork/player-hud/dark-rock-02.webp` を使っています。
