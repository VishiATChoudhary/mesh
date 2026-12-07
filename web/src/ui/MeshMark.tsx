/* The Mesh mark: three people joined, the same drawing as the favicon. */
export function MeshMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="5" cy="6" r="2.4" /><circle cx="19" cy="6" r="2.4" /><circle cx="12" cy="18" r="2.4" />
        <path d="M7.2 7.1l3.6 8.7M16.8 7.1l-3.6 8.7M7.4 6h9.2" />
      </g>
    </svg>
  );
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <a className="brand" href={href}>
      <MeshMark size={20} />
      <span>Mesh</span>
    </a>
  );
}
