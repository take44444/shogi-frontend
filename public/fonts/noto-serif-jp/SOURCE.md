# Noto Serif JP regular

Source: https://github.com/google/fonts/tree/main/ofl/notoserifjp
Upstream source commit recorded by Google Fonts METADATA.pb: 985fa52c81c1d6692ccdd82bc3656e8fb932fd89
Downloaded Google Fonts variable TTF on 2026-12-12 from https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifjp/NotoSerifJP%5Bwght%5D.ttf

The complete glyph set is retained. This WOFF2 is the regular weight instantiated from the official variable font; it is not a sample-text subset.

Conversion using fontTools[woff]:

```python
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
font = TTFont("NotoSerifJP.ttf")
font = instantiateVariableFont(font, {"wght": 400}, inplace=True)
font.flavor = "woff2"
font.save("noto-serif-jp-regular.woff2")
```

SIL Open Font License 1.1 is included in OFL.txt. Font copyright and metadata remain embedded.
