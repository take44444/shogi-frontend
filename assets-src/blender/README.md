# Blenderで制作を始める

この手順では、将棋用の作業ファイルを開き、盤と駒の配置を確認してGLBを書き出します。
制作環境はWindows版Blender 5.3.0とBlender Lab MCP v1.0.3です。

駒は[清風作を基準にした一字彫のアセット](pieces/ichiji/README.md)を実装しています。
駒の確認と編集には `pieces/ichiji/ichiji.blend` を開きます。
以下の `shogi-assets.blend` は盤と駒台の制作ファイルです。

## 作業ファイルを開く

1. Blenderの **ファイル → 開く** を選びます。
2. 次のファイルを開きます。

   ```text
   assets-src/blender/shogi-assets.blend
   ```

3. 画面上部のシーンが `Shogi_Asset_Studio` になっていることを確認します。
4. マウスを3Dビューに置き、テンキーの **0** を押すとカメラ表示に切り替わります。
   テンキーがない場合は **ビュー → カメラ → アクティブカメラ** を使います。

盤、無地の駒40枚、駒台2台、床が表示されます。
見た目の基準は[ビジュアル設計](../../docs/design.md)を参照してください。

駒の実装対象は一字彫です。

## 見回して保存する

1. マウスの中ボタンを押しながら動かすと、視点を回転できます。
2. **Shift** と中ボタンを押しながら動かすと、視点を平行移動できます。
3. ホイールで拡大・縮小できます。
4. **Ctrl+S** で `.blend` ファイルを保存します。

盤や駒の編集はCodexに依頼して進められます。
見た目を確認するだけなら、オブジェクトを動かす必要はありません。

## 盤と駒台をGLBに書き出す

この操作は `public/models/blockout/shogi-blockout.glb` を更新します。

1. `Shogi_Asset_Studio` シーンを選びます。
2. 画面上部の **Scripting** ワークスペースを開きます。
3. テキストエディターで、ファイルに内蔵した `export_blockout.py` を選びます。
4. **テキスト → スクリプト実行** を選びます。

`ASSET_` で始まるコレクションの表示中のメッシュが書き出されます。
出力にはメッシュとPBR材質を含めます。
このGLBはThree.jsの対局画面で使用します。
盤、駒台、床の木材には、GLBに内蔵した木目・粗さ・法線画像を使います。

## 木材の材質を再生成する

`shogi-assets.blend` を開き、BlenderのPythonコンソールで実行します。

```python
import bpy, runpy
from pathlib import Path
studio_dir = Path(bpy.data.filepath).parent
bpy.context.window.scene = bpy.data.scenes["Shogi_Asset_Studio"]
runpy.run_path(str(studio_dir / "environment_materials.py"))["apply_environment_materials"](bpy.context.scene)
bpy.ops.wm.save_mainfile()
runpy.run_path(str(studio_dir / "export_blockout.py"))["export_blockout"]()
```

`environment_materials.py` の `ENVIRONMENT_MATERIALS` が木材の色・粗さ・木目の種を管理します。
木目の画像は512 × 1024px、基本の繰り返しの実寸は6 × 45cm相当です。
盤の手前と奥の面は、厚み方向の繰り返し幅を24cm相当に広げ、幅方向に木目を配置します。
色画像はsRGB、粗さと法線画像は非カラーとして設定し、編集ファイルにも画像を内蔵します。
盤と脚、駒台の木部、床の64メッシュに材質とUVを設定します。
金の縁、罫線、駒は変更しません。駒を含め、照明や接地影を画像に焼き込む処理はありません。

新しくスタジオを生成する `setup_scene.py` も同じ材質生成処理を呼び出します。
再出力後はリポジトリのルートで `npm run verify:materials` と `node assets-src/blender/verify_structure.mjs` を実行します。
照明と反転時の確認方法は[盤上の描画と陰影](../../docs/rendering.md)を参照してください。

## 新しい作業シーンを作り直す

1. 作業ファイルを保存して閉じます。
2. **ファイル → 新規 → 全般** で新しいファイルを開きます。
3. **Scripting** のテキストエディターで `setup_scene.py` を開きます。
4. **スクリプト実行** を選びます。
5. **名前を付けて保存** で新しい `.blend` ファイルとして保存します。

`setup_scene.py` は既存のスタジオにオブジェクトがある場合は停止します。
作成済みの作業ファイルを開くたびに実行する必要はありません。

詳しい保存先、コレクション、座標の規約は [制作設定](studio-reference.md) を参照してください。

## 選択済みの木材色を焼き直す

盤、駒、床、駒台は、選択済みの STRONG 試作と同じ彩度を使います。
[対局画面の確認画像](../../docs/images/strong-wood-match.png)は、標準の40枚配置を1600 × 900、DPR 1で表示しています。
`wood_chroma.py` はsRGBの8ビット色画像をOKLabへ変換し、明度と色相を保って彩度を上げます。
倍率は盤1.42、駒1.24、露台の床1.32、駒台1.36です。色域を超える画素は9回の二分探索で倍率を下げます。
文字面は保存済みの粗さ画像から漆の被覆率を求め、木地だけを変換して元の黒・朱を戻します。
被覆率0.98以上の画素は元の色を保持します。
色画像は元の数式から作り直してから1回だけ変換します。生成済みの色画像を入力にはしません。

形状を保持して材質とGLBを更新するには、リポジトリのルートで次を実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/terrace/terrace.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python-exit-code 1 --python assets-src/blender/rebake_wood.py
node assets-src/blender/verify_wood_chroma.mjs
```

`verify_wood_chroma.mjs` は全15種の駒を含む実際のGLBをブラウザで復号します。
`wood-chroma-reference.json` は選択した試作から独立に採取したRGBA8のSHA-256とPBR設定です。
色、粗さ、法線の全画素とPBR設定を照合し、変換対象外の露台材も確認します。
`pieces/ichiji/verify.mjs` は元アトラスの被覆率、黒・朱の画素、実際の彫りを検証します。
