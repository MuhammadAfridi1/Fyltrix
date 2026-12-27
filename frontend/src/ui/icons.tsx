const paths = {
  home: <path d="M4 11l8-7 8 7v9h-6v-6h-4v6H4z" />,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M4 17l5-5 4 4 3-3 4 4" /><circle cx="15.5" cy="8.5" r="1.3" /></>,
  person: <><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20c1-8 14-8 15 0" /></>,
  pdf: <><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5" /></>,
  office: <><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  swap: <path d="M4 8h15l-4-4M20 16H5l4 4" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  left: <path d="M19 12H5M11 6l-6 6 6 6" />,
  right: <path d="M5 12h14M13 6l6 6-6 6" />,
  turn: <><path d="M19 12a7 7 0 1 1-2.500-5.400" /><path d="M20 3v5h-5" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  merge: <path d="M5 4v4c0 4 7 3 7 8v4M19 4v4c0 4-7 3-7 8" />,
  split: <path d="M12 4v5c0 4-7 3-7 8v3M12 9c0 4 7 3 7 8v3" />,
  pages: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  shrink: <path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5" />,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2.5" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  unlock: <><rect x="5" y="10" width="14" height="10" rx="2.5" /><path d="M8 10V7a4 4 0 0 1 7.500-2" /></>,
}
export type IconName = keyof typeof paths
export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className="flex-none">{paths[name]}</svg>
)
