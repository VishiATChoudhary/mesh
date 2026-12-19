# One-time code

From Bencho's free [One-time code](https://bencho.dev/blocks/one-time-code) block (MIT, see `../LICENSE-bencho`).

Mesh changes: any length drawn in groups with a dash (`length={8} group={4}` for XXXX-XXXX), letters or digits,
`onComplete(code)` decides between the fuse (true) and the shiver (false), smaller cells under 420 px, `initial` for
a code from a link, and `reset()` / `focus()` through a ref. Used by the device page.
