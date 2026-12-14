# Noto Sans JP

Copyright 2014–2021 Adobe. See [OFL 1.1](OFL.txt).

The WOFF2 file retains the full character coverage and variations of the original variable TTF. [Google Fonts source at commit `66a36c8c`](https://github.com/google/fonts/tree/66a36c8c94b1a5d992ee4e7f392fccfe4945767c/ofl/notosansjp).

With the upstream TTF in the current directory, run this command in a Python environment with fontTools 4.61.1 and Brotli 1.2.0 installed.

```sh
python -m fontTools.ttLib.woff2 compress 'NotoSansJP[wght].ttf' -o noto-sans-jp.woff2
```
