# Windows 制作環境とこはるの再生成

## Windows の制作ツール

- Photoshop 2027 は `C:\Program Files\Adobe\Adobe Photoshop 2027\Photoshop.exe` にある。Windows PowerShell で `New-Object -ComObject Photoshop.Application` を使い、`DoJavaScript()` に JSX を渡せる。
- Live2D Cubism Editor 5.3.05 FREE は `C:\Program Files\Live2D Cubism 5.3\CubismEditor5.exe` にある。編集と SDK 書き出しには操作可能な Windows デスクトップが必要。Cubism の保存先と書き出し先には Windows ローカルの作業フォルダを使う。
- WSL からは `/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe` を呼び、ファイルの絶対パスを `wslpath -w` で変換する。起動には `Start-Process -FilePath` を使う。サンドボックスで `UtilBindVsockAnyPort` が出た場合は、必要な Windows 操作だけ承認付きで再実行する。
- 既存モデルの再生と録画は WSL 内で行う。Windows アプリは自分で起動し、ロック解除やサインインなど代行できない操作のみユーザーに依頼する。

## こはるのモデルを書き出す

キャラクターデザインは[立ち絵](koharu/koharu-full.png)、ポーズは[原画](koharu/glint/koharu-glint-source.png)を参照する。

1. [編集用 ZIP](koharu/glint/koharu-glint.mochi.zip) を展開し、`koharu-glint` フォルダを [Mochi Maker 0.1.1](https://github.com/waifucave/Mochi-Maker/tree/3974fe221d6fcbd8036bf67a31a929ef62e05431) で開く。
2. モーションを調整するときは `Idle` を編集する。[PSD](koharu/glint/koharu-glint-parts.psd) ではまぶたのレイヤー `LidL` と `LidR` を非表示にしておき、閉じ目はモデルで確認する。
3. Mochi Maker のルートで `npm ci` と `npm run build` を実行する。展開した `koharu-glint` フォルダの絶対パスを環境変数 `KOHARU_PROJECT` に設定し、空の `glint-export` に書き出す。

   ```sh
   node --input-type=module <<'JS'
   import { Project } from '@mochi-maker/api'
   const project = await Project.open(process.env.KOHARU_PROJECT)
   await project.export('glint-export', { mocVersion: 5, atlasSize: 2048, fileStem: 'koharu-glint' })
   JS
   ```

4. `mochi-export.json` の `problems` を確認し、レポートを除く出力を `koharu/glint/runtime/` に反映する。編集用 ZIP は `koharu-glint` フォルダごと再圧縮し、`.mochi-cache` は含めない。
5. モデルの見た目を変えた場合は、`Idle` を再生する前の初期姿勢を透明背景かつ原寸（1402 × 1122）で描画し、`koharu/glint/koharu-glint-rest.png` を更新する。
6. `shogi-frontend/` で `npm run dev` を実行し、メイン画面で初期姿勢、閉じ目、待機モーションのループを確認する。動画を作るときはメイン画面の再生を録画する。
