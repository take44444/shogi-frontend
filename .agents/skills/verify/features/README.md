# Feature map

| Feature                                  | Proof                                                                                     |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Appearance and recovery](appearance.md) | Real glTF/PBR replacement, retained old pack on failure, graphics fallback, mobile layout |
| [Board interaction](board.md)            | Keyboard moves, promotion focus, drops, resignation, disconnect feedback                  |
| [Live gateway journey](live.md)          | Real two-user matching, exact replay, reload recovery, terminal server result             |

The smoke helper drives the first two features. The live helper drives the third against an isolated backend.
