# Blenderの編集と出力

Blender 5.3を使用します。コマンドはリポジトリのルートで実行します。

| 編集ファイル | 用途 |
| --- | --- |
| `shogi-assets.blend` | 盤・駒台。`Shogi_Asset_Studio` シーン |
| `pieces/ichiji/ichiji.blend` | [一字彫の駒](pieces/ichiji/README.md) |
| `terrace/terrace.blend` | 露台。`Terrace_Environment` シーン |

ファイルを開き、テンキーの **0** でカメラ表示に切り替えます。
盤・駒台を出力するには、**Scripting** で内蔵の `export_blockout.py` を選び、**スクリプト実行**を使います。
出力先は `public/models/blockout/shogi-blockout.glb` です。

スクリプトや入力JSONを変更した場合は、対応する内蔵テキストも更新して保存します。
画像は編集ファイルとGLBに内蔵します。外部の生成画像は入力に使いません。

## 再生成

盤・駒台の新規シーンは、空のBlenderファイルで `setup_scene.py` を実行し、`shogi-assets.blend` として保存します。
既存シーンへ重ねて実行できません。

```sh
blender --background --factory-startup --python-exit-code 1 --python assets-src/blender/terrace/generate.py
```

露台の生成は `terrace.blend`、GLB、設定JSONを更新します。

選択済みの木材色を保持して材質とGLBを焼き直すには、次を実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/terrace/terrace.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
```

`wood-chroma-reference.json` は採用した木材色とPBR設定の検証用基準です。

## 座標と制作上の基準

マスの横幅を1 Blender単位とします。Blenderは+Zが上、駒の先端は+Yです。
GLBは+Yが上、駒の先端は-Zです。盤面中央を原点、駒の底面を配置原点とします。
寸法と配色は参考写真に基づく制作上の近似です。精密な採寸や色校正は行っていません。

盤の横幅33cm・奥行き36cmは[日本将棋連盟のソフト盤](https://store.shogi.or.jp/view/item/000000001713)、
厚み15cm・全高25cmは[大石天狗堂の足付盤](https://kyoto-tengudo.jp/item/kaya-shogi/11064.html)を参考にしています。
駒台の天板12cm角・全高23.5cmは[大石天狗堂のやぐら駒台](https://kyoto-tengudo.jp/item/piece-box-stand/664.html)、
盤面との高低差は[三輪碁盤店](https://www.miwagobanten.com/SHOP/dk16x.html)、
脚の輪郭は[大石天狗堂](https://go.tengudo.jp/news/2312.html)と[前川榧碁盤店](https://www.maekawa-kayagoban.co.jp/SHOP/sd00027.html)を参考にしています。

BlenderのCyclesとブラウザのThree.jsでは、光源と描画方式が異なります。
材質画像には方向を持つ照明や接地影を焼き込みません。

## 検証

```sh
node assets-src/blender/verify_structure.mjs
node assets-src/blender/verify_wood_chroma.mjs
npm run verify:materials
npm run verify:environment
npm run verify:lighting
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/verify_game_camera.py
```
