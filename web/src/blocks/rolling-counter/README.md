# Rolling counter

From Bencho's free [Rolling counter](https://bencho.dev/blocks/rolling-counter) block (MIT, see `../LICENSE-bencho`).

Mesh changes: a read-only `RollingNumber` (no plus and minus buttons, no drag), sized by the surrounding font, with
faint leading zeros. Kept: digit strips that count forward like an odometer, one spring per column and the stagger
from the ones column up. Reduced motion sets the digits without rolling. Used by the dashboard's Home counts.
