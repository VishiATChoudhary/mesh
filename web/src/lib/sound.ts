import { play as bencho } from "../blocks/sounds/sounds";

/* Interface sounds are off unless someone turns them on (localStorage "mesh:sounds" = "on"). Pages call play()
   freely; it does nothing by default. */
export function soundsOn() {
  try { return localStorage.getItem("mesh:sounds") === "on"; } catch { return false; }
}
export function setSounds(on: boolean) {
  try { localStorage.setItem("mesh:sounds", on ? "on" : "off"); } catch { /* private mode */ }
}
export function play(name: Parameters<typeof bencho>[0], opts?: Parameters<typeof bencho>[1]) {
  if (soundsOn()) bencho(name, opts);
}
