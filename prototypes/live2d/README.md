# メイン画面のLive2D試作

公式サンプルのミアラを使い、オリジナルキャラクターの制作前に表示位置、画角、視線、待機モーションを確認した。試作は、メイン画面に表示を追加するローカル専用サーバーで開く。

## オリジナルモデルに引き継ぐ仕様

- PCではプレイヤー情報の下から画面左側に大きく表示する。顔と上半身を見せ、袖や下半身は画面端で切ってよい。対局ボタンはキャラクターより手前に表示し、読み込み中も操作できるようにする。
- スマホではプレイヤー情報と対局ボタンの間に表示する。キャラクターの下端を背景になじませる。
- 背景が透過したキャラクター単体を使う。ポーズの向きは試作の最終表示を基準にし、顔の角度を保ったまま瞳が画面の正面を見るように調整する。ミアラでは表示時に左右反転している。
- 待機中はまばたきとゆっくりした呼吸を入れる。胸や胴体がわずかに動き、髪が追従する。画面上のキャラクターはその場にとどまる。端末で視差効果やアニメーションを抑える設定を有効にしている場合は静止する。

配置と拡大率は [miara.css](miara.css) にある。目線と待機モーションのパラメータは [miara.js](miara.js) にある。オリジナルモデルでは、パーツ分けしたイラストから Cubism Editor でモデルを作成し、`.model3.json`、`.moc3`、テクスチャを書き出す。試作の見え方を基準に、新しいモデルのポーズ、視線、待機モーションを調整する。 [Live2Dの素材分け手順](https://docs.live2d.com/cubism-editor-manual/divide-the-material/) · [組み込み用データ](https://docs.live2d.com/cubism-editor-manual/export-moc3-motion3-files/)

## ローカルで表示する

1. [ミアラの公式配布ページ](https://www.live2d.com/learn/sample/miara/)から日本語版の `miara_ja.zip` を取得する。取得前に、[無償提供マテリアルの使用許諾契約書](https://www.live2d.com/eula/live2d-free-material-license-agreement_jp.html)と[サンプルデータ利用条件](https://www.live2d.com/learn/sample/model-terms/)を確認する。
2. リポジトリのルートで依存関係をインストールし、モデルを展開する。ZIPのパスは手元のファイルに置き換える。

	```sh
	npm ci
	mkdir -p prototypes/live2d/local/vendor
	unzip /path/to/miara_ja.zip 'runtime/*' -d prototypes/live2d/local
	```

3. [Live2DのWeb SDK配布ページ](https://www.live2d.com/sdk/download/web/)で使用許諾を確認する。Cubism Core 5.2 と表示ライブラリをローカルに保存する。

	```sh
	curl -fL https://cubism.live2d.com/sdk-web/core/05/live2dcubismcore.min.js -o prototypes/live2d/local/vendor/live2dcubismcore-05.min.js
	curl -fL https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js -o prototypes/live2d/local/vendor/pixi.min.js
	curl -fL https://cdn.jsdelivr.net/npm/pixi.js@6.5.10/dist/browser/pixi.min.js.map -o prototypes/live2d/local/vendor/pixi.min.js.map
	curl -fL https://cdn.jsdelivr.net/npm/pixi-live2d-display@0.4.0/dist/cubism4.min.js -o prototypes/live2d/local/vendor/cubism4.min.js
	```

4. `node prototypes/live2d/preview.mjs` を実行する。[プレビュー](http://127.0.0.1:5179/)を開くとミアラが表示される。妖精も表示する場合は [`?fairy=1` を付けて開く](http://127.0.0.1:5179/?fairy=1)。

モデルとライブラリの保存先 `prototypes/live2d/local/` はGitの管理対象外。試作の読み込みはこのサーバーのHTMLに追加される。
