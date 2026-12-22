# Toast stack

From Bencho's free [Toast stack](https://bencho.dev/blocks/toast-stack) block (MIT, see `../LICENSE-bencho`).

Mesh changes: no demo pool; call `toast({ kind, title, body, action })` from anywhere and mount `<ToastStack />` once
(the page shell does). Toasts leave after `ttl` ms (6 s by default, paused while the stack is open), sit fixed in the
bottom corner and carry a soft shadow.
