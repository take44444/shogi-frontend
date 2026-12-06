# 将棋アセットの制作設定

この文書はBlenderの単位、座標、出力と検証の規約をまとめます。
見た目の基準と実寸の根拠は[ビジュアル設計](../../docs/design.md)、操作手順は[Blenderで制作を始める](README.md)を参照してください。
盤・駒台と制作シーンの形状の生成処理は `setup_scene.py` を正とします。
一字彫の種類別の形状は `pieces/ichiji/shape-profiles.json`、成駒の形状の継承は `pieces/ichiji/pieces.json`、メッシュの生成は同フォルダーの `generate.py` を正とします。
一字彫の底面は平面で、上面は底側から先端へ薄くなります。文字の彫りはこの上面から最大0.008だけ下げます。
文字配置は `pieces/ichiji/pieces.json` の `inkLayout`、実画素に対する縦横比保持の計算は `lettering.py` を正とします。
文字色は `pieces/ichiji/ink-palette.json` が管理します。`pieces.json` の成り先6種は朱色、他の9種は元の黒文字です。朱色は元アトラスのアルファで不透明な合成色画像に焼き込み、sRGBとして一度だけ解釈します。彫り・木目・粗さは `surface.py` が管理します。標準のベースカラー・粗さ・法線画像をGLBへ内蔵します。
文字の大きさで見かけの線幅を調整し、写真由来の筆画を持つアトラスは変更しません。

## ファイル

| パス | 内容 |
| --- | --- |
| `assets-src/blender/shogi-assets.blend` | 盤・駒台・床の編集用ファイル。`Shogi_Asset_Studio` を含む |
| `assets-src/blender/setup_scene.py` | シーンの生成と盤、脚、駒台、床の更新 |
| `assets-src/blender/preview_lighting.py` | 制作シーンと確認画像で共有する環境光、2灯の円盤光源、CyclesとAgXの設定 |
| `assets-src/blender/pieces/ichiji/` | 清風作を基準にした一字彫15種の編集ファイル、生成・検証スクリプト、画像 |
| `public/models/pieces/ichiji/` | 一字彫の各駒・成駒のGLBと一覧 |
| `assets-src/blender/export_blockout.py` | 盤、駒台、床のGLB出力 |
| `assets-src/blender/verify_game_camera.py` | Blender内で構図と床の画面被覆を検証 |
| `assets-src/blender/verify_structure.mjs` | 出力GLBの寸法と構造をThree.jsで検証 |
| `assets-src/blender/renders/` | ローカルのプレビュー画像。Git対象外 |
| `public/models/blockout/shogi-blockout.glb` | 盤、駒台、床を読み込むGLB |

`.blend` とGLBはGit管理対象です。Blenderの番号付きバックアップはGit対象外です。
`.blend` 内には制作スクリプトと `studio-reference.md` を格納しています。
`preview_lighting.py` と `environment_materials.py` も同じ内容で保存します。
スクリプトを変更した場合は、Blender内のテキストにも変更を反映して保存します。

## コレクションと出力

| 名前 | 内容 |
| --- | --- |
| `ASSET_Board` | 盤、脚、格子 |
| `ASSET_Pieces` | 同じ形状を共有する無地の駒40枚 |
| `ASSET_Stands` | 駒台2台 |
| `ASSET_Environment` | 床板32枚と継ぎ目の下地 |
| `ASSET_Props` | 茶器などの配置先。現在は空 |
| `PREVIEW_Cameras_Lights` | 構図確認用カメラと照明 |
| `GUIDES_Not_Exported` | 原点のガイド |

`export_blockout.py` は、保存済みの `Shogi_Asset_Studio` をオブジェクトモードで出力します。
シーン直下の `ASSET_` で始まるコレクションから、表示中のメッシュを選びます。
出力は表示中の `ASSET_` コレクションのメッシュです。
出力先は `.blend` の配置を基準にした `public/models/blockout/shogi-blockout.glb` です。
木目などは、GLBに出せる画像テクスチャへ焼き込みます。

## 単位と座標

メートル単位は設定せず、マスの横幅を1 Blender単位とします。
実寸の比率を合わせる換算係数は `CM = BOARD_WIDTH / 33 = 9.6 / 33` です。
1cm相当は約0.290909単位になります。

| 項目 | 設定 |
| --- | --- |
| Blenderの軸 | Xは盤の横方向、Yは奥行き、+Zは上方向 |
| Blenderの先手の駒の先端 | +Y |
| GLBの上方向と先手の駒の先端 | 上方向は+Y、駒の先端は-Z |
| 盤の基準原点 | 盤面中央。盤の上面はZ=0 |
| 盤面の横幅 × 奥行き | 9.6 × 約10.4727 |
| 盤の余白 | 四辺とも0.3 |
| マスの横幅 × 奥行き | 1 × 約1.09697 |
| 格子の範囲 | Xは±4.5、Yは±約4.93636 |
| マスの中心 | Xは-4から+4、Yは-4から+4にマスの奥行きを掛ける |
| 駒の原点と配置高 | 底面中央。配置時はZ=0.025 |
| 盤の厚みと盤底 | 約4.36364。盤底はZ=-4.36364 |
| 脚の露出と床面 | 約2.90909。床面はZ=-7.27273 |
| 駒台の天板の幅 × 奥行き | 約3.49091 × 約3.49091 |
| 駒台の天板上面 | Z=-0.43636。床からの全高は約6.83636 |
| 駒台の中心 | 先手はX=+約6.89545、Y=-2.7。後手はX=-約6.89545、Y=+2.7 |
| 駒台と盤の間隔 | 天板の内側から盤端まで0.35 |

GLBをY-upで出力すると、Blenderの `(x, y, z)` はGLBの `(x, z, -y)` になります。
`row` と `col` を0から8とするマス配置は、Blenderで `(col - 4, (4 - row) * CELL_DEPTH, 高さ)` です。
`CELL_DEPTH = (9.6 * 36 / 33 - 0.6) / 9` を使います。
ブラウザでの駒の移動先とクリック判定にも、同じマスの奥行きを使用します。
四辺の余白を揃えるため、マスの縦横比は盤全体の比率とは少し異なります。

床の範囲はXが±12.79、Yが±11です。
床板の下に連続した `Floor_Underlay_Blockout` を置き、継ぎ目から背景色が見えるのを防ぎます。
床板や脚の輪郭など、部材の生成値は `setup_scene.py` に記載しています。

## 制作スタジオのカメラとプレビュー

| 項目 | 設定 |
| --- | --- |
| 制作確認用カメラ | `Camera_Game_Preview` |
| 真上確認用カメラ | `Camera_Overhead_Check` |
| 制作確認用の投影と仰角 | 平行投影。水平面から67度、先手側から正面向き |
| 出力画像 | 1600 × 900 |
| レンダラー | Cycles、32サンプル、ノイズ除去有効 |
| 表示変換 | AgX、露出0 |
| 照明 | 白色寄りの主光源と弱い寒色の補助光の2灯、一定の環境光 |

ブラウザの対局画面は透視投影、垂直画角30度です。以下の平行投影カメラと白色寄りの照明は、Blender内で形状と材質を確認する制作設定です。

`configure_game_camera(scene)` は向きと仰角を設定し、`fit_preview_camera(scene)` で構図を調整します。
構図は盤本体、格子、盤脚、駒台全体の実際の頂点を投影し、2%の余裕を加えて求めます。床、ガイド、仮の駒は計算に含めません。
形状更新用の `update_board_structure(scene)` はカメラや現在の表示を変更しません。
プレビューの色と明るさは、ブラウザの照明と表示変換によって変わります。

## 検証

Blender内の `verify_game_camera.py` は、制作確認用カメラの仰角、投影、表示範囲と床の画面被覆を検証します。

Three.js依存をインストールした環境で、リポジトリのルートから次を実行します。

```sh
node assets-src/blender/verify_structure.mjs
```

出力GLBの盤の厚さと全高、脚のくびれ、駒台の高さと接地、幕板と貫の接続、床板と下地の寸法を検証します。
