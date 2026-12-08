# Magnetic select

From Bencho's free [Magnetic select](https://bencho.dev/blocks/magnet-select) block (MIT, see `../LICENSE-bencho`).

Mesh changes: a row of named chips instead of a hex cluster of colour discs (an organization role is a word), so the
shove runs along the row; radio-group semantics for server-backed choices (arrow keys move the focus without wrapping, Space or Enter commits; aria-disabled while saving, so the focus stays); Mesh's ink and hairline. Kept: the chosen chip swells
and takes the ink while its neighbours are pushed away with a falloff by distance, all on one spring set by a damping
ratio. Used by the dashboard for organization roles (members and invitations).
