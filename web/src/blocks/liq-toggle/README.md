# Liquid toggle (three stops)

From Bencho's free [Liquid toggle](https://bencho.dev/blocks/liq-toggle) block (MIT, see `../LICENSE-bencho`).

Mesh changes: three stops instead of on and off (standing access is off, read or ask), each named on the track; the
droplet takes the colour of the level it rests on; radio-group semantics for server-backed choices (arrow keys move the focus without wrapping, Space or Enter commits; aria-disabled while saving, so the focus stays); no pointer drag (a press
on a stop moves it). Kept: the single droplet that stretches along its travel and thins across it (area preserved),
driven by the velocity of one motion value and settled by one spring. Used by the dashboard for open access per team.
