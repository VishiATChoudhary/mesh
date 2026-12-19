import type { HTMLAttributes } from "react";

/* The raised surface pages are built on: white on the light page, near-black on the dark one, a hairline and one
   long soft shadow. `pad` sets the inner room. */
export function Card({ pad = "lg", className, ...rest }: { pad?: "md" | "lg" } & HTMLAttributes<HTMLDivElement>) {
  return <div className={["card", `card-${pad}`, className || ""].filter(Boolean).join(" ")} {...rest} />;
}
