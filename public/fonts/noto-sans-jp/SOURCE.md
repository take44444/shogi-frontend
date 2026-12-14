# Noto Sans JP

[Google Fonts source at commit `66a36c8c`](https://github.com/google/fonts/tree/66a36c8c94b1a5d992ee4e7f392fccfe4945767c/ofl/notosansjp).

With the upstream TTF in the current directory, run this command in a Python environment with fontTools 4.61.1 and Brotli 1.2.0 installed.

```sh
python -m fontTools.ttLib.woff2 compress 'NotoSansJP[wght].ttf' -o noto-sans-jp.woff2
```
