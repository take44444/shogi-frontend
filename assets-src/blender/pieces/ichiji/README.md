# 清風作を基準にした一字彫の駒

ユーザー指定の[天童佐藤敬商店・清風作の一字彫](https://shogi-koma.jp/?pid=168537976)を基準にした、王・玉と成駒6種を含む15種の3Dアセットです。
駒の字形は商品写真4枚から抜き出した `glyph-atlas.png` を使います。
元写真はリポジトリにも `ichiji.blend` にも含めません。二文字表記の切り替え機能はありません。

## 出力と確認画像

| ファイル | 内容 |
| --- | --- |
| `ichiji.blend` | 編集用ファイル。文字画像だけを内蔵 |
| `glyph-atlas.png` | 黒文字と透明部分を持つRGBA画像 |
| `pieces.json` | 駒のID、字形の呼称、写真の範囲、アトラスのインク範囲とUV、成り先、バックエンドの種類、出力名 |
| `../../../../public/models/pieces/ichiji/` | 個別に読み込めるGLB15種と `manifest.json` |
| [all-pieces.png](all-pieces.png) | 5列3段の全15種。左上から一覧の順 |
| [game-camera.png](game-camera.png) | 初期配置40枚と中央の比較用成駒6枚 |
| [browser-contact-sheet.png](browser-contact-sheet.png) | GLBをThree.jsで読み込んだ確認画像 |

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
生成シーンは、この出力用シーンと2つの確認用シーンの計3つです。

## GLBの配置

`public/models/pieces/ichiji/` から駒ごとに読み込みます。
各モデルのルートは移動ゼロ、回転ゼロ、スケール1です。
原点は底面で、GLBの上方向は+Y、駒の先端は-Zです。
盤に置くときはルートの高さを0.025にし、後手はY軸の周りにπ回転します。
Blenderでは上方向が+Z、先端が+Yです。

現在は幅0.64マス、長さ0.85マスの共通の仮形状です。
文字は実際の不透明部分を基準に、最大幅・高さ0.45に縦横比を保って収めています。
成り先は一覧のIDで対応するモデルへ切り替えられます。

## 再生成

Blender 5.3で、リポジトリのルートから実行します。

```sh
blender --background assets-src/blender/shogi-assets.blend --python assets-src/blender/pieces/ichiji/generate.py
```

保存した `ichiji.blend` を入力にしても再生成できます。生成済みの `Ichiji_` シーンを作り直します。
元の制作ファイルと仮モデルのGLBは更新しません。
生成スクリプトは、コミット済みの `glyph-atlas.png` と `pieces.json` のUV範囲を読み込みます。
元写真や追加のダウンロードは不要です。アトラスを再焼き込みする処理はありません。
写真の木地と背景はアトラスで透明です。歩の下端や銀・成桂の上端に写った暗い縁は範囲から外しています。
GLBは画像を内蔵し、glTF標準のベースカラーとアルファを使います。
生成時は、古い編集ファイルに残った画像データと生成シーンを除去し、文字画像だけを読み直して保存します。

## 検証

Three.jsとPlaywrightをインストールした環境で、リポジトリのルートから実行します。

```sh
node assets-src/blender/pieces/ichiji/verify.mjs
```

既存のChromiumを使う場合は、環境変数 `CHROMIUM_PATH` に実行ファイルを指定します。
Chromium内のThree.js GLTFLoaderで15種を読み込み、寸法、メッシュ、内蔵テクスチャ、透明・不透明部分、各文字のUV範囲を確認します。
結果は `verification.json` と `browser-contact-sheet.png` に保存します。

保存した編集ファイルの相対パス、文字画像だけの内蔵、生成シーン3つ、ルート15個の配置は次で確認できます。
元写真の画像データが内蔵・外部参照のどちらで残っていても検証は失敗します。

```sh
blender --background assets-src/blender/pieces/ichiji/ichiji.blend --python assets-src/blender/pieces/ichiji/verify_blender.py
```

結果は `blender-verification.json` に保存します。

## 現在の制限と出典

文字には元写真の解像度、遠近、反射と、暗い部分を判定する処理による輪郭の誤差が残ります。
彫りや盛り上げた漆の立体形状、駒の種類ごとの寸法は未実装です。
元写真のURL、掲載元、商品ページ、ハッシュは `references/manifest.json` に記録しています。
写真の切り出し範囲は `pieces.json` に来歴情報として残しています。
`references/` は `manifest.json` 以外をGitの対象から除外します。
この写真由来の字形について、公開素材としてのライセンスや本番配布の許諾は確認できていません。
元写真を除いても、写真由来のアトラスやモデルの権利が確認済みになるわけではありません。
