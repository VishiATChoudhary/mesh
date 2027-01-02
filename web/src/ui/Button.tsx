import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

/* Buttons and links that look like buttons. Primary is the accent pill, secondary a raised slab with a hairline,
   ghost only text. All of them give under a press (Bencho's press feel: a quick scale to 0.97 and back). */
type Look = { variant?: "primary" | "secondary" | "ghost"; size?: "md" | "lg"; wide?: boolean; icon?: ReactNode; children?: ReactNode };

const cls = ({ variant = "primary", size = "md", wide }: Look, extra?: string) =>
  ["btn", `btn-${variant}`, `btn-${size}`, wide ? "btn-wide" : "", extra || ""].filter(Boolean).join(" ");

export function Button({ variant, size, wide, icon, children, className, ...rest }: Look & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cls({ variant, size, wide }, className)} {...rest}>
      {icon}
      {children != null && <span>{children}</span>}
    </button>
  );
}

export function LinkButton({ variant, size, wide, icon, children, className, ...rest }: Look & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a className={cls({ variant, size, wide }, className)} {...rest}>
      {icon}
      {children != null && <span>{children}</span>}
    </a>
  );
}
