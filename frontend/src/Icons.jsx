// Minimalistyczne ikony SVG (spojne niezaleznie od systemu i czcionki emoji)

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

// Olowek - edycja
export function EditIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </BaseIcon>
  );
}

// Kosz - usuwanie
export function TrashIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </BaseIcon>
  );
}

// Dwa prostokaty - kopiowanie
export function CopyIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </BaseIcon>
  );
}

// Strzalka w dol - pobieranie / eksport
export function DownloadIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </BaseIcon>
  );
}

// Strzalka w gore - import / przeslanie
export function UploadIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </BaseIcon>
  );
}

// Znacznik wyboru - potwierdzenie
export function CheckIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="20 6 9 17 4 12" />
    </BaseIcon>
  );
}

// Koszyk - zakupy
export function CartIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </BaseIcon>
  );
}

// Ksiazka / przepisy
export function BookIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </BaseIcon>
  );
}

// Spinacz / przypinanie
export function PinIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <line x1="12" y1="17" x2="12" y2="22" />
      <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17z" />
    </BaseIcon>
  );
}

// Zegar - czas
export function ClockIcon({ size = 14, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </BaseIcon>
  );
}

// Strzalka cykliczna - powtarzanie
export function RepeatIcon({ size = 14, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </BaseIcon>
  );
}

// Znacznik lokalizacji
export function PinLocationIcon({ size = 14, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <circle cx="12" cy="10" r="3" />
    </BaseIcon>
  );
}

// Uzytkownik
export function UserIcon({ size = 14, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </BaseIcon>
  );
}

// Dzwonek - powiadomienie
export function BellIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </BaseIcon>
  );
}

// Przekreslony dzwonek - wyciszenie
export function BellOffIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
      <path d="M18 8a6 6 0 0 0-9.33-5" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </BaseIcon>
  );
}

// Strzalka odwrocona - cofnij
export function UndoIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 .49-3.51" />
    </BaseIcon>
  );
}

// Plus - dodaj
export function PlusIcon({ size = 15, className = "" }) {
  return (
    <BaseIcon size={size} className={className}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </BaseIcon>
  );
}
