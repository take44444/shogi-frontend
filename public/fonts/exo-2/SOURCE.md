# Exo 2

Copyright 2013 The Exo 2 Project Authors. See [OFL 1.1](OFL.txt).

Both WOFF2 files retain the full character coverage and variations of the original variable TTFs. [Google Fonts source at commit `441734fe`](https://github.com/google/fonts/tree/441734fe1262150806e3b8d2410fbd85ebf541eb/ofl/exo2).

With the upstream TTFs in the current directory, run these commands in a Python environment with fontTools 4.61.1 and Brotli 1.2.0 installed.

```sh
python -m fontTools.ttLib.woff2 compress 'Exo2[wght].ttf' -o exo-2.woff2
python -m fontTools.ttLib.woff2 compress 'Exo2-Italic[wght].ttf' -o exo-2-italic.woff2
```
