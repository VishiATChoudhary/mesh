import type { CSSProperties, ReactElement } from "react";

/* Mesh's own icons: thin lines on a 16 grid with square ends and sharp corners, drawn for these pages. Shapes that
   stand for people and trust overlap, like the two circles of the mark. One weight everywhere. */

export type IconProps = {
  size?: number;
  className?: string;
  style?: CSSProperties;
  /* accepted so call sites can keep passing it; the set has one weight */
  strokeWidth?: number;
  "aria-hidden"?: boolean | "true" | "false";
  "aria-label"?: string;
};
export type Icon = (p: IconProps) => ReactElement;

function make(inner: string): Icon {
  return function Line({ size = 16, className, style, strokeWidth: _s, ...rest }: IconProps) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="square" strokeLinejoin="miter"
        className={className} style={{ flex: "none", ...style }} aria-hidden={rest["aria-label"] ? undefined : true} {...rest}
        dangerouslySetInnerHTML={{ __html: inner }} />
    );
  };
}

export const Check = make('<path d="M3 8.5l3.5 3.5L13 4.5"/>');
export const X = make('<path d="M4 4l8 8M12 4l-8 8"/>');
export const Plus = make('<path d="M8 3v10M3 8h10"/>');
export const ChevronDown = make('<path d="M4 6l4 4 4-4"/>');
export const ChevronsUpDown = make('<path d="M4.5 6 8 2.5 11.5 6M4.5 10 8 13.5 11.5 10"/>');
export const ArrowRight = make('<path d="M2.5 8h11M9.5 4l4 4-4 4"/>');
export const ArrowUpFromLine = make('<path d="M8 11.5V2.5M4.5 6 8 2.5 11.5 6M3 14h10"/>');
export const ArrowDownToLine = make('<path d="M8 2v9M4.5 7.5 8 11l3.5-3.5M3 14h10"/>');
export const UsersRound = make('<circle cx="6" cy="8" r="4"/><circle cx="10" cy="8" r="4"/>');
export const Building2 = make('<rect x="2.5" y="2.5" width="11" height="11"/><path d="M2.5 8h11M8 2.5v11"/>');
export const Handshake = make('<rect x="2.5" y="2.5" width="7.5" height="7.5"/><rect x="6" y="6" width="7.5" height="7.5"/>');
export const Link2 = make('<rect x="1.5" y="5" width="7.5" height="6"/><rect x="7" y="5" width="7.5" height="6"/>');
export const LaptopMinimal = make('<rect x="3" y="3.5" width="10" height="7"/><path d="M1.5 13h13"/>');
export const LogOut = make('<path d="M6.5 2.75h-4v10.5h4M6.5 8h7.5M11 5l3 3-3 3"/>');
export const Copy = make('<rect x="5.5" y="5.5" width="8" height="8"/><path d="M10.5 5.5v-3h-8v8h3"/>');
export const Inbox = make('<path d="M2.5 9.5h3l1 2h3l1-2h3M2.5 9.5l2-5.5h7l2 5.5v3.5h-11z"/>');
export const SquareTerminal = make('<path d="M3 4l4 4-4 4M9 12h4.5"/>');
export const Mail = make('<rect x="2.5" y="3.5" width="11" height="9"/><path d="M2.5 4 8 8.5 13.5 4"/>');
export const Globe = make('<circle cx="8" cy="8" r="5.75"/><path d="M2.25 8h11.5M8 2.25c-2.2 1.7-2.2 9.8 0 11.5M8 2.25c2.2 1.7 2.2 9.8 0 11.5"/>');
export const Eye = make('<path d="M1.75 8c1.6-2.8 3.7-4.2 6.25-4.2S12.65 5.2 14.25 8c-1.6 2.8-3.7 4.2-6.25 4.2S3.35 10.8 1.75 8z"/><circle cx="8" cy="8" r="1.75"/>');
export const MessageCircleQuestion = make('<circle cx="8" cy="8" r="5.75"/><path d="M6.4 6.5a1.7 1.7 0 1 1 2.4 1.5c-.6.3-.8.7-.8 1.3M8 11.1v.2"/>');
export const Info = make('<circle cx="8" cy="8" r="5.75"/><path d="M8 7.25v4M8 4.9v.2"/>');
export const TriangleAlert = make('<path d="M8 2.5 14 13H2zM8 6.5v3M8 11v.2"/>');
export const ShieldAlert = make('<path d="M8 2l5 1.8v4c0 3-2 5-5 6.2-3-1.200-5-3.200-5-6.200v-4zM8 5.5v3M8 10.400v.2"/>');
export const KeyRound = make('<circle cx="5.500" cy="10.500" r="3"/><path d="M7.700 8.300 13.500 2.500M11 5l2 2"/>');
export const TimerOff = make('<circle cx="8" cy="8" r="5.75"/><path d="M8 4.750V8l2.250 1.500"/>');
export const Table2 = make('<rect x="2.5" y="2.5" width="11" height="11"/><path d="M2.5 6.5h11M8 6.5v7"/>');
export const LayoutGrid = make('<rect x="2.5" y="2.5" width="4.5" height="4.5"/><rect x="9" y="2.5" width="4.5" height="4.5"/><rect x="2.5" y="9" width="4.5" height="4.5"/><rect x="9" y="9" width="4.5" height="4.5"/>');
export const Send = make('<path d="M13.5 2.5 2.5 7l4.500 2 2 4.500zM7 9l6.500-6.500"/>');
export const AtSign = make('<circle cx="8" cy="8" r="2.5"/><path d="M10.500 5.500V9a1.750 1.750 0 0 0 3.250.8 5.750 5.750 0 1 0-2.500 3.400"/>');
export const BookOpen = make('<path d="M8 4.500v9.500M8 4.500C6.500 3.300 4.500 3 2.500 3v9.500c2 0 4 .3 5.500 1.500 1.500-1.200 3.500-1.500 5.500-1.500V3c-2 0-4 .3-5.500 1.500z"/>');
export const Infinity = make('<path d="M8 8C6.800 6.200 5.700 5.300 4.400 5.300a2.700 2.700 0 0 0 0 5.400C5.700 10.700 6.800 9.800 8 8zm0 0c1.200 1.800 2.300 2.700 3.600 2.700a2.700 2.700 0 0 0 0-5.400C10.300 5.300 9.200 6.200 8 8z"/>');
export const CircleCheck = make('<circle cx="8" cy="8" r="5.75"/><path d="M5.250 8.250l2 2 3.500-4"/>');
export const CircleX = make('<circle cx="8" cy="8" r="5.75"/><path d="M5.750 5.750l4.500 4.500M10.250 5.750l-4.500 4.500"/>');
export const LoaderCircle = make('<path d="M13.750 8A5.750 5.750 0 1 1 8 2.250"/>');
export const Search = make('<circle cx="7" cy="7" r="4.25"/><path d="M10.25 10.25 13.5 13.5"/>');
/* a pulse: sessions running now */
export const Activity = make('<path d="M1.5 8.5h3l1.75-4.5 3.25 8.5 1.75-4h3.25"/>');
/* a prompt: what a session looks like */
export const Sparkles = SquareTerminal;

/* the page is loading: a field of dots with a wave running across it */
export function DotWave({ label = "Loading" }: { label?: string }) {
  const cells = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) cells.push(<i key={`${x}.${y}`} style={{ animationDelay: `${(x + y) * 70}ms` }} />);
  return (
    <div className="dotwave" role="status" aria-label={label}>
      <span className="dotwave-field" aria-hidden="true">{cells}</span>
      <small>{label}</small>
    </div>
  );
}
