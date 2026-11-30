# 清風作を基準にした一字彫の駒

ユーザー指定の[天童佐藤敬商店・清風作の一字彫](https://shogi-koma.jp/?pid=168537976)を基準にした、王・玉と成駒6種を含む15種の3Dアセットです。
駒の字形は商品写真4枚から抜き出した `glyph-atlas.png` を使います。
元写真はリポジトリにも `ichiji.blend` にも含めません。二文字表記の切り替え機能はありません。

## 出力と確認画像

| ファイル | 内容 |
| --- | --- |
| `ichiji.blend` | 編集用ファイル。元アトラスと生成済みPBR画像を内蔵 |
| `ink-palette.json` | 通常は元の黒文字、成駒は朱色の制作パレット |
| `glyph-atlas.png` | 黒文字と透明部分を持つRGBA画像 |
| `shape-profiles.json` | 種類別の幅・長さ・底側と先端の厚み・肩の幅と位置・面取り |
| `pieces.json` | 駒のID、字形の呼称、写真の範囲、アトラスのインク範囲とUV、成り先、バックエンドの種類、出力名、物理形状の参照先、種類別の文字配置 `inkLayout` |
| `../../../../public/models/pieces/ichiji/` | 個別に読み込めるGLB15種と `manifest.json` |
| [all-pieces.png](all-pieces.png) | 5列3段の全15種。左上から一覧の順 |
| [game-camera.png](game-camera.png) | 初期配置40枚と中央の比較用成駒6枚 |
| [browser-contact-sheet.png](browser-contact-sheet.png) | GLBをThree.jsで読み込んだ確認画像 |
| [browser-side-profile.png](browser-side-profile.png) | 王と歩の側面。手前の底側が厚く、先端側が薄い形状 |

龍王の一文字表記は元写真の「竜」です。
成銀・成桂・成香は、それぞれ写真にある金の略字を使います。一般フォントへの置き換えはしていません。
`Jewel` はバックエンドの `King` の見た目の違いです。`Tokin` は `PromotedPawn` に対応します。

## Blenderで確認する

実際の盤と駒台を含むブラウザの対局用構図は、[盤上で一字彫を確認する](../../../../docs/game-review.md)を参照してください。
既存のGLB15種を読み込み、初期配置40枚と両方の向きの比較配置を切り替えます。

1. このフォルダーの `ichiji.blend` を開きます。
2. シーンを `Ichiji_Closeup` にします。
3. テンキーの **0** で全15種のカメラ表示にします。
4. 盤上表示は `Ichiji_Game_Preview` に切り替えます。

`Ichiji_Export` は出力用の15モデルです。同じ原点に重ねて置いてあります。
生成シーンは、出力用、全種一覧、盤上表示、斜め拡大の4つです。`Ichiji_Macro` では角と馬の彫りと木目を確認できます。

## GLBの配置

`public/models/pieces/ichiji/` から駒ごとに読み込みます。
各モデルのルートは移動ゼロ、回転ゼロ、スケール1です。
原点は底面で、GLBの上方向は+Y、駒の先端は-Zです。
盤に置くときはルートの高さを0.025にし、後手はY軸の周りにπ回転します。
Blenderでは上方向が+Z、先端が+Yです。

種類別の寸法は `shape-profiles.json` が管理します。単位はマスの横幅です。
商品写真とユーザー提示のNHKの盤上画像を参考に選んだ造形上の近似で、写真からの精密な採寸ではありません。

| 形状 | 幅 | 長さ | 底側の厚み | 先端の厚み |
| --- | --- | --- | --- | --- |
| 王・玉 | 0.82 | 0.98 | 0.220 | 0.180 |
| 飛 | 0.78 | 0.94 | 0.212 | 0.174 |
| 角 | 0.76 | 0.92 | 0.206 | 0.168 |
| 金 | 0.74 | 0.90 | 0.200 | 0.164 |
| 銀 | 0.72 | 0.88 | 0.194 | 0.158 |
| 桂 | 0.68 | 0.84 | 0.186 | 0.152 |
| 香 | 0.64 | 0.82 | 0.180 | 0.146 |
| 歩 | 0.60 | 0.76 | 0.170 | 0.138 |

肩幅は底辺の76〜78%、肩の位置は底から長さの86〜88%です。屋根は長さの12〜14%で、左右対称です。
底面は平面で、木地の上面は底側から先端へ薄くなります。縁には0.004の小さな面取りを加えています。文字部分だけを実際に掘り下げ、外形・面取り・底面は元の形状を保持します。
成駒は元の駒と同じ物理形状を使い、`pieces.json` の `shapeProfile` で明示的に対応させています。
彫りの深さは最大0.008マスです。細い筆画は浅くし、途中で消える内側の輪郭を無理に接続しません。文字の空隙は上面の木地として残します。重なった文字板や文字下の無傷の上面はありません。
文字の配置は `pieces.json` の15種別の `inkLayout` で管理します。
`maxWidth` は木地の幅、`maxHeight` と `centerY` は木地の長さに対する割合です。
`centerY` は木地の中央が0、先端向きが正です。王・玉は−0.015、成銀は−0.010、他は−0.005です。
`lettering.py` が透明な余白を除いた実際のインクに縦横比を保って収め、UV用の余白を含む文字面も算出します。
写真を目視して選んだ近似で、遠近補正した精密な採寸ではありません。
上限と実際の占有率は異なります。王は幅70.0%・長さ59.3%、歩は幅65.8%・長さ73.0%です。
と金の細い字形と成銀・成桂・成香それぞれの金の略字を保ちます。
文字の物理サイズを広げることで、盤上での見かけの線幅も太くしています。
アトラスの筆画・太細の比率・空隙は保持し、膨張・収縮処理やフォント置換はしていません。
全15種の上限、実際の占有率、変更前との比較は [lettering-fit.md](lettering-fit.md) にあります。
出力マニフェストの `letteringFits` と [lettering-evidence.json](lettering-evidence.json) に、文字面と実画素の範囲、五辺への最小距離を保存します。
アルファが0より大きい画素全体が面取り帯を避けて木地の五角形内に収まることを検証します。
成り先は一覧のIDで対応するモデルへ切り替えられます。

通常9種はアトラスの黒文字をそのまま使います。竜・馬・成銀・成桂・成香・と金の6種は朱色です。
`ink-palette.json` の sRGB `#A63200` は、橙寄りの朱漆を意識したこの制作物の近似です。橙みのある深い朱色として調整しています。
[輪島漆器商工業協同組合](https://wajimanuri.or.jp/kumiai/file07/urushi3.html)では朱の顔料に赤口や洗朱などの幅があり、[白木屋漆器店](https://www.shirokiyashikkiten.com/museum/techniques/nuri/shikki-nuri.html)も漆塗りの技法を解説しています。これらの出典が特定のRGB値を規定するものではありません。
色画像には元アトラスのアルファを変更せずに投影し、通常9種を黒、成駒6種を sRGB `#A63200` で焼き込みます。画像の色はsRGBとして一度だけ解釈します。木地の粗さは0.46、漆は0.18、金属度は0です。
`surface.py` が彫りと材質の設定を管理します。細い縦方向の木目は数式から生成し、元写真の木地は使いません。側面は長さと厚み、木口は幅と厚みでUV投影します。法線画像は細かな木目だけを表し、彫りの深さはメッシュにあります。
[carved-macro.png](carved-macro.png) はBlender、[browser-carved-macro.png](browser-carved-macro.png) は実際のGLBを使った斜め拡大です。ブラウザは共通の室内環境光をPMREMで生成し、標準PBR材質の反射に使います。

## 比較画像だけを更新する

`ichiji.blend` を開き、BlenderのPythonコンソールで実行します。

```python
import bpy, runpy
from pathlib import Path
repo_root = Path(bpy.data.filepath).parents[4]
script = repo_root / "assets-src/blender/pieces/ichiji/render_previews.py"
runpy.run_path(str(script))["render_previews"](repo_root)
```

保存済みのシーンから、`game-camera.png`、`carved-macro.png`、`all-pieces.png` を再描画します。
盤・駒台・床には現在の `environment_materials.py` のPBR材質を適用します。
照明は `render_previews.py` の `PREVIEW_LIGHTING` が管理し、白色寄りの主光源と弱い寒色の補助光を使います。
CyclesとAgXで描画します。Three.jsのACESと室内環境マップとは別の描画条件です。

比較用のシーンを一時的に読み込むため、編集中のシーンや保存済みの `.blend` は更新しません。
保存済みのシーンを通常のF12で描画すると、この比較用の照明設定は適用されません。
駒の形状、文字、材質画像、GLBを作り直す処理はありません。
形状を再生成した後も、この手順で比較画像を更新します。

## 再生成

Blender 5.3で、リポジトリのルートから実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python assets-src/blender/pieces/ichiji/generate.py
```

保存した `ichiji.blend` を入力にしても再生成できます。生成済みの `Ichiji_` シーンを作り直します。
元の制作ファイルと仮モデルのGLBは更新しません。元写真や追加のダウンロードは不要です。
`generate.py` は全15種の輪郭、三角形、閉じた形状、実際の深さ、空隙を先に検証し、その後に画像を焼き込みます。
BlenderのPythonコンソールでは `runpy.run_path` で `generate.py` を読み、返された `generate` 関数を呼び出せます。`generate(geometry_only=True)` は画像生成前の検証で止まります。
`glyph-atlas.png`、`pieces.json`、`shape-profiles.json`、`lettering.py` は入力の正本です。生成された `Surface_*.png` は再現用のPBR画像です。
GLBは標準の不透明なベースカラー、粗さ、法線画像を内蔵します。元アトラスは編集ファイルだけに内蔵し、GLBには合成後の画像を内蔵します。

## 検証

Three.jsとPlaywrightをインストールした環境で、リポジトリのルートから実行します。

```sh
node assets-src/blender/pieces/ichiji/verify.mjs
```

既存のChromiumを使う場合は、環境変数 `CHROMIUM_PATH` に実行ファイルを指定します。
Chromium内のThree.js GLTFLoaderで15種を読み込みます。実際のGLBへの光線交差で、彫りの底が上面より下にあり、文字の空隙が上面に残ることを確認します。
内蔵画像を復号し、黒9種・朱6種の不透明な内側の画素、漆の粗さ、縦方向の木目を確認します。無傷の上面を重ねた不正モデルと単色の木地画像が検証に失敗することも確認します。
結果は `verification.json` とブラウザの確認画像3枚に保存します。

保存した編集ファイルを開き直して `verify_blender.py` を実行すると、全15種の辺の接続・向き、平面の底、深さ、空隙、文字配置を確認できます。
内蔵画像は元アトラスと名前を限定した生成画像だけを許可します。生成用のPythonと設定テキストも、外部ファイルと一致することを確認します。

```sh
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python assets-src/blender/pieces/ichiji/verify_blender.py
```

結果は `blender-verification.json`、生成前の形状検証は `surface-geometry.json` です。
`verify_ink_integrity.py BASELINE_ROOT` は元アトラス、字形・配置・形状の設定が変更前と一致することを確認します。彫りの追加によって変わるメッシュとUVの同一性は要求しません。

## 現在の制限と出典

文字には元写真の解像度、遠近、反射と、暗い部分を判定する処理による輪郭の誤差が残ります。
彫りは元アルファ0.5の輪郭を使う有限の三角形です。中心で分割した画素セル上の輪郭を最大0.07画素以内で簡略化します。部分透明の画素すべてを立体として再現するものではありません。元アルファは材質の境界にも使います。
深さ、木目、粗さは参考画像に基づく制作上の近似です。光沢は照明と視点に依存し、色校正や実物の測定は行っていません。詳細は [surface-design.md](surface-design.md) を参照してください。
BlenderのCyclesとAgX、ブラウザのThree.jsとACESでは、光源や色の表示方法が異なります。
同じ材質の色を使いますが、両者の画面上の色を一致させる調整は行っていません。
元写真のURL、掲載元、商品ページ、ハッシュは `references/manifest.json` に記録しています。
写真の切り出し範囲は `pieces.json` に来歴情報として残しています。
`references/` は `manifest.json` 以外をGitの対象から除外します。
この写真由来の字形について、公開素材としてのライセンスや本番配布の許諾は確認できていません。
元写真を除いても、写真由来のアトラスやモデルの権利が確認済みになるわけではありません。
