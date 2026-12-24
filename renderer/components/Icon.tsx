import React from 'react'

const shapes = {
  star: 'm12 2 3 6.5 7 .9-5.2 5 1.4 7L12 18l-6.2 3.4 1.4-7-5.2-5 7-.9Z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2',
  folder: 'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  vault: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 8V6m0 12v-2m4-4h2M6 12h2',
  shield: 'M12 2 3.8 5v6c0 5 4 9 8.2 11 4.2-2 8.2-6 8.2-11V5ZM8.5 12l2.4 2.5 4.8-5.2',
  browser: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 9h18M6 6.5h.2m3 0h.2',
  settings: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  sync: 'M20 5v5h-5m5 0A8.3 8.3 0 0 0 5 7m-1 12v-5h5m-5 0a8.3 8.3 0 0 0 15 3',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm6 4v3',
  plus: 'M12 5v14M5 12h14',
  search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5',
  eye: 'M2 12Q12 -3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  hide: 'M3 3l18 18M9 5q7-2 13 7l-3 4M5 8l-3 4q6 9 14 6',
  copy: 'M11 9h8q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2Zm4-4q0-2-2-2H5Q3 3 3 5v8q0 2 2 2',
  edit: 'M4 16 16 4q2-2 4 0t0 4L8 20l-5 1ZM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  tick: 'm4 12 5 5L20 6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21q0-6 8-6t8 6',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-8 10 0 20 8-10 0-20',
  sort: 'M8 20V4L4 8m12-4v16l4-4',
  key: 'M21 8a5 5 0 0 1-6.5 4.8L7 20H3v-4l8.2-7A5 5 0 1 1 21 8Zm-4-1h.1',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  fingerprint: 'M12 11a2 2 0 0 1 2 2c0 2.5-.5 5-2 7m-4-7a4 4 0 0 1 8 0c0 3-.8 6-2.5 8M5.5 11a6.5 6.5 0 0 1 13 0c0 3.5-1 6.5-2.5 9M8 16.5c.6-1.2 1-2.5 1-3.5m-5-1.5a9 9 0 0 1 16-4',
  note: 'M6 3h9l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm8 1v5h5M8 13h8M8 17h6',
  card: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm0 4h18M7 15h4',
  idcard: 'M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm6 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm-4.5 6a3.5 3.5 0 0 1 7 0M14 9h4M14 13h4',
  paperclip: 'M21.4 11.1 12.2 20.3a5.5 5.5 0 0 1-7.8-7.8l9.2-9.2a3.7 3.7 0 0 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 0 1-2.6-2.6l8.5-8.5',
  qr: 'M3 3h6v6H3V3Zm12 0h6v6h-6V3ZM3 15h6v6H3v-6Zm12 0h2v2h-2v-2Zm4 0h2v6h-6v-2h4v-4Zm-4 4h2v2h-2v-2Z',
  download: 'M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2',
}
export type SymbolName = keyof typeof shapes
export default function Icon({ name, size = 17 }: { name: SymbolName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={shapes[name]} /></svg>
}
