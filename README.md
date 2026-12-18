# 将棋フロントエンド

## ローカルで起動する

Node.js 20.19.0 以上で実行します。

```sh
npm ci
npm run dev
```

こはるのアニメーションを確認するには、ブラウザーから Live2D 公式の Cubism Core 配信先に接続できる環境が必要です。モデルの更新方法は [Live2D の制作手順](assets-src/live2d/AGENTS.md) を参照してください。

## ランクマッチの接続を設定する

`/` でマッチングを開始します。対局画面を直接開くには、マッチングで発行されたチケット UUID を `/match.html?ticket_id=<チケットUUID>` に指定します。

フロントエンドと同じオリジンで次の経路を転送してください。

| パス | 転送先 |
| --- | --- |
| `/matchmaking/*`、`/ws/games/*`（WebSocket Upgrade を含む） | realtime-gateway |
| `/auth/*`、`/me` | user-server |
| `/users/{user_id}/ratings` | player-server |

`GATEWAY_PUBLIC_ORIGIN` と `USER_PUBLIC_ORIGIN` にそのオリジンを設定します。

## ブラウザーで検証する

初回は `npx playwright install chromium` を実行します。

- `npm run verify:main-menu` で検索の再試行と取消、対局画面への移動を確認します。
- `npm run verify:readiness` で準備確認を検証します。
- `npm run verify:production-match` で本番ビルドの対局を検証します。

実際のサービスでランクマッチを検証する場合は、`/__verify/*` も検証用の user-server に転送します。
公開オリジンを指定して `npm run verify:ranked -- http://127.0.0.1:ポート番号` を実行します。
同じアカウントで繰り返す場合は、`rating-worker-server` を起動して前局のレート計算を完了させてください。
