/** The Agent Registry seal: a perforated stamp ring around a verified check. */
export function SealMark({ className = 'brand__mark' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle className="seal__ring" cx="16" cy="16" r="14.5" />
      <circle className="seal__core" cx="16" cy="16" r="10.5" />
      <path className="seal__check" d="m11.6 16.3 3.1 3.1 5.9-6.6" />
    </svg>
  );
}
