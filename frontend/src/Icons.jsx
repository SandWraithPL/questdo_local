// Minimalistyczne ikony SVG (spójne niezależnie od systemu i czcionki emoji)

function BaseIcon({ size = 16, className = "", children }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ChevronLeft({ size = 16, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="15 18 9 12 15 6" />
    </BaseIcon>
  );
}

export function ChevronRight({ size = 16, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="9 18 15 12 9 6" />
    </BaseIcon>
  );
}

export function ChevronDown({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="6 9 12 15 18 9" />
    </BaseIcon>
  );
}

export function ChevronUp({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="18 15 12 9 6 15" />
    </BaseIcon>
  );
}

export function CloseIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </BaseIcon>
  );
}

export function MenuIcon({ size = 20, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </BaseIcon>
  );
}
