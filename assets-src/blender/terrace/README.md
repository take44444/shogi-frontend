# 3Dの露台を制作する

盤と同じ寸法基準で、木の床、左側の障子、奥と右側の柵、灯籠を制作します。
対局中は盤を大きく表示し、床へ届く暖色の灯りで空間を表します。
`/room.html` は空間全体を確認する静止した視点です。

## ファイル

| ファイル | 内容 |
| --- | --- |
| `generate.py` | 形状・材質・灯籠の配置をまとめた生成スクリプト |
| `terrace.blend` | 編集用のBlenderシーン |
| `terrace.json` | 書き出した寸法、光源、静止カメラの設定 |
| `../../../public/models/environment/terrace.glb` | ブラウザ用の形状とPBR材質 |
| `../../../public/models/environment/terrace.json` | 配布用の設定の写し |

## 寸法と座標

1cmは `9.6 / 33` Blender単位です。既存の盤の横幅9.6単位を33cmとして換算します。
床面は盤の上面より25cm低い位置にあります。

| 部材 | 制作寸法 |
| --- | --- |
| 床全体 | 幅288cm、奥行き336cm |
| 床板 | 幅12cm、継ぎ目の基準長84cm |
| 左側の障子 | 障子4枚、各幅約84cm、高さ180cm。枠を含む高さは約183cm |
| 柵 | 基準高さ90cm。上部の飾りを含む高さは約95cm |
| 灯籠 | 柵の支柱上に6基、入口の両脇に床置き2基 |

BlenderはZが上、+Yが奥です。glTFではYが上、-Zが奥になります。
設定JSONの光源座標はブラウザの座標です。
柵の灯籠は支柱2区画ごとの96cm間隔です。奥側と右側の柵で同じ間隔を保ち、障子側の端から48cm離します。入口の中央と盤の周囲は空けます。
灯籠の格子、紙、屋根と柵の金の装飾はメッシュです。障子は白い和紙と、全面に組んだ細い木の格子を持ちます。灯りは赤みのある橙色です。

## 再生成する

Blender 5.3で、リポジトリのルートから実行します。

```sh
blender --background --factory-startup --python assets-src/blender/terrace/generate.py
```

Python 3.13に `bpy==5.3.0` を用意した場合は、同じスクリプトをPythonで実行できます。

```sh
python assets-src/blender/terrace/generate.py
```

スクリプトは専用のシーン、GLB、設定JSONを書き出します。
既存の盤・駒台の制作ファイルは独立しています。
木目は共通の `environment_materials.py` から、種を固定して生成します。
色、粗さ、法線の画像を材質に含め、方向を持つ照明や影は焼き込みません。

## ブラウザで確認する

1. `npm run dev` を起動します。
2. `/room.html` で障子、柵、灯籠の配置と支柱を確認します。
3. `/` で盤の読みやすさと床への灯りを確認します。

```sh
npm run verify:environment
npm run verify:match
npm run verify:lighting
npm run verify:game
```

`verify:environment` は実際に読み込んだ寸法、床材、灯籠の接地、静止した視点と、照明・鏡面反射を切り替えた床の描画を確認します。
確認画像と結果は `test-results/` に保存します。
対局開始時のカメラアニメーションは、空間の制作後に追加する別の段階です。
