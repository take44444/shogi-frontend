# 将棋フロントエンド

## ローカルで起動する

Node.js 20.19.0 以上で実行します。

```sh
npm ci
npm run dev
```

こはるのアニメーションを確認するには、ブラウザーから Live2D 公式の Cubism Core 配信先に接続できる環境が必要です。モデルの更新方法は [Live2D の制作手順](assets-src/live2d/AGENTS.md) を参照してください。

## ローカルで Google ログインを確認する

Google Cloud のウェブ アプリケーション用 OAuth クライアントに、承認済みのリダイレクト URI として `http://localhost:8080/auth/google/callback` を登録します。
`shogi-backend/.env` に `GOOGLE_CLIENT_ID` と `GOOGLE_CLIENT_SECRET` を設定します。

`shogi-backend` の `compose.yaml` があるディレクトリで実行します。

```sh
REALTIME_PUBLIC_ORIGIN=http://localhost:8080 docker compose --profile realtime --profile records up --build -d
```

フロントエンドがポート 8080 を使います。単体の `user-server` がこのポートで起動している場合は停止し、`shogi-frontend` で次を実行します。

```sh
npm run dev:login
```

ブラウザーで `http://localhost:8080/` を開きます。未ログイン時は `GET /me` が `401` を返し、ログインモーダルが開きます。
**Google でログイン** を選んで認証を完了すると、同じタブでメインメニューに戻ります。

## ランクマッチの接続を設定する

`/` でマッチングを開始します。対局画面を直接開くには、マッチングで発行されたチケット UUID を `/match.html?ticket_id=<チケットUUID>` に指定します。

フロントエンドと同じオリジンで次の経路を転送してください。

| パス | 転送先 |
| --- | --- |
| `/matchmaking/*`、`/ws/games/*`（WebSocket Upgrade を含む） | realtime-gateway |
| `/auth/*`、`/me` | user-server |
| `/users/{user_id}/ratings` | player-server |

`GATEWAY_PUBLIC_ORIGIN` と `USER_PUBLIC_ORIGIN` にそのオリジンを設定します。

ログイン後は同じタブで `/` に戻ります。このパスにはメイン画面を配信してください。
`GET /me` の `display_name` が `null` の場合はニックネームの設定画面が開きます。
前後の空白を除いた 1〜80 文字を入力し、保存するとランクマッチに参加できます。
空白や不可視文字だけの名前、改行や制御文字を含む名前は使えません。

## サウンド設定

ログインしてニックネームを設定すると、BGM、ボイス、駒を置く音が有効になります。
初期設定はオンです。メニューと対局画面の右上にあるスピーカーボタンで切り替えます。
設定はブラウザーの `localStorage` に保存し、同じサイトの別タブや再ログイン後も共有します。

メニューを開いてから3秒後に、サウンドの設定にかかわらず、こはるの吹き出しが表示されます。
挨拶や対局中のボイス、駒を置く音は、その時点で再生できなければスキップします。
ブラウザーが自動再生を制限している場合、クリックやキー操作の後に再生を再試行するのは BGM だけです。

## ブラウザーで検証する

初回は `npx playwright install chromium` を実行します。

- `npm run verify:main-menu` でログインモーダルと認証後の復帰、ニックネーム設定前後の音声、検索の再試行と取消、対局画面への移動を確認します。認証サーバーの応答はテスト内で再現します。
- `npm run verify:sound` で吹き出しの表示時刻と、再生できなかったボイスが後から流れないことを確認します。
- `npm run verify:readiness` で準備確認を検証します。
- `npm run verify:production-match` で本番ビルドの対局を検証します。Live2D も検証するには、環境変数 `CUBISM_CORE_PATH` に `live2dcubismcore.min.js` の絶対パスを指定します。

実際のサービスでランクマッチを検証する場合は、`/__verify/*` も検証用の user-server に転送します。
公開オリジンを指定して `npm run verify:ranked -- http://127.0.0.1:ポート番号` を実行します。
同じアカウントで繰り返す場合は、`rating-worker-server` を起動して前局のレート計算を完了させてください。

## 対局前のカメラ演出を更新する

カメラの動き、照明、背景、初期盤面を変更したら、動画も更新します。動画を再生できない端末では同じ演出を3Dで描画します。

1. Chromium と、libx264 を使える FFmpeg をインストールします。
2. `npm run render:intro` を実行して `public/match-intro.mp4` を書き出します。画面のない Linux 環境では `xvfb-run -a npm run render:intro` を使います。
3. `npm run verify:intro` で再生と盤面への切り替えを確認します。
