# Card swap

From Bencho's free [Card swap](https://bencho.dev/blocks/card-swap) block (MIT, see `../LICENSE-bencho`).

Mesh changes: the cards are whatever the page passes (no photos), the order is held by the page so a list beside the
stack can bring any card to the front, every card is a real button (the front one is focusable; Enter or a press sends
it to the back), the size comes from `--csw-w` / `--csw-h`, touch drags are left to scrolling, and there is no Auto.
Kept: the stack in depth with fixed slots, the flat stage so paint order is the z-index, drag and fling with a rubber
band, and a short drag springing back. Used by the landing page's use cases.
