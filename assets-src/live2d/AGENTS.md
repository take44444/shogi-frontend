# Windows 制作環境とこはるの再生成

## インストール先と起動

2026-12-16 に確認した。制作ツールは Windows にインストール済み。WSL からファイルを管理し、必要な工程だけ Windows 側で実行する。

- Photoshop 2027 は `C:\Program Files\Adobe\Adobe Photoshop 2027\Photoshop.exe` にある。Windows PowerShell の `New-Object -ComObject Photoshop.Application` で接続し、`DoJavaScript()` に JSX を渡して PSD を編集・保存できた。Photoshop が終了した状態からの COM 起動と PSD の保存も確認済み。
- Live2D Cubism Editor 5.3.05 FREE は `C:\Program Files\Live2D Cubism 5.3\CubismEditor5.exe` にある。編集と SDK 書き出しには Windows の操作可能なデスクトップが要る。起動済みのエディターは、実行パスが `Live2D Cubism 5.3` 配下で `MainWindowHandle` を持つ `java` プロセスとして確認できる。GUI 操作を送る前に、前面のウィンドウがそのプロセスに属することを確認する。
- WSL からは `/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe` を呼ぶ。WSL 側の絶対パスは `wslpath -w` で Windows に渡す。通常のサンドボックスで `UtilBindVsockAnyPort` が出たときは、Windows 側の確認・起動・操作に必要なコマンドだけ承認付きで再実行する。未起動の場合は、対象の実行ファイルを Windows PowerShell の `Start-Process -FilePath` で起動し、操作可能になったことを確認する。
- **ユーザーに起動を頼む条件**は、Windows のネイティブアプリで行う工程があり、こちらから対象アプリを起動できないか、操作可能な画面に到達できない場合。Windows がロック中ならロック解除を、Adobe のサインインなどが止めている場合はその操作を頼む。既存の実行用モデルで待機モーションの調整、ブラウザでの再生、動画の再生成を行うだけなら、両アプリの起動は不要。

## こはるの正本

パスはこのファイルのある `assets-src/live2d/` からの相対パス。

| 用途 | ファイル |
| --- | --- |
| 浮遊ポーズのパーツ素材 | [レイヤー付き PSD](koharu/floating/koharu-floating-parts.psd) |
| 編集用モデルとリグ | [Cubism モデル](koharu/floating/koharu-floating.cmo3) |
| 承認済みポーズの見た目 | [浮遊ポーズの PNG](koharu/floating/koharu-floating.png) |
| ブラウザ用の入口 | [model3.json](koharu/floating/runtime/koharu-floating.model3.json) |
| 待機モーションの正本 | [idle.motion3.json](koharu/floating/runtime/motions/koharu-floating-idle.motion3.json) |

`koharu/floating/` がメイン画面で使う浮遊版。直上の [立ち絵 PNG](koharu/koharu-full.png) はキャラクターデザインの参照画像として使う。Windows の一時書き出しと `/tmp` の過去の操作スクリプトや動画は作業コピーとして扱い、再生成には上の正本を使う。

## 再生成

1. **PSD の更新。** Photoshop が必要なレイヤー編集は PSD の作業コピーで行う。閉じ目用の `Blink_ViewerLeft` と `Blink_ViewerRight` は PSD 正本では非表示。Cubism に再インポートするときは取り込み用コピーで表示し、既存レイヤーの名前を維持して既存 PSD の差し替えを選ぶ。編集後に開いた目と閉じた目を両方確認する。
2. **モデルとテクスチャの再書き出し。** Cubism Editor で既存の `.cmo3` を編集する。書き込み先は Windows ローカルの作業フォルダを使う。この環境では `\\wsl.localhost\Ubuntu\...` からの読み込みは成功したが、Cubism の保存や書き出しは拒否された。駒を持つ左腕の補正キーフォームと手前の袖口は既存の `.cmo3` に入っている。SDK 5.0 互換で出力し、`.moc3`、テクスチャ、必要な `.cdi3.json` と `model3.json` をまとめて確認してから `runtime/` に戻す。書き出し直後の `model3.json` には既存の待機モーション参照が入らないため、`FileReferences.Motions.Idle` が `motions/koharu-floating-idle.motion3.json` を指すように引き継ぐ。
3. **待機モーションと動画。** 揺れ幅やタイミングだけなら WSL で `.motion3.json` を編集する。フロントエンドのルートで `npm run dev` を実行し、メイン画面を開く。こはるの閉じ目と手足の揺れを確認し、モーションの継ぎ目をまたいで再生する。動画を作る場合はメイン画面の再生を録画する。ブラウザー用 Cubism Core は [Live2D 公式の配信先](https://www.live2d.com/sdk/download/web/)から読み込む。Pixi と表示ライブラリのバージョンはフロントエンドの `package.json` で管理する。
