// Shared vocabulary for Print Studio: option lists, status labels, and the
// small pure helpers the UI and tests use. Keep this free of React/Supabase.

export type PrintUnit = 'mm' | 'cm' | 'm' | 'in';
export type JobStatus =
  | 'queued' | 'slicing' | 'sliced' | 'sending' | 'printing' | 'done' | 'failed' | 'cancelled';
export type PrinterStatus = 'offline' | 'idle' | 'printing' | 'paused' | 'error';
export type Material = 'PLA' | 'PLA Matte' | 'PETG' | 'ABS';
export type Quality = 'draft' | 'standard' | 'fine' | 'strong';

export const UNITS: { value: PrintUnit; label: string }[] = [
  { value: 'mm', label: 'Millimetres' },
  { value: 'cm', label: 'Centimetres' },
  { value: 'in', label: 'Inches' },
  { value: 'm', label: 'Metres' },
];

export const MATERIALS: { value: Material; label: string; hint: string }[] = [
  { value: 'PLA', label: 'PLA', hint: 'Everyday parts, easiest to print' },
  { value: 'PLA Matte', label: 'PLA matte', hint: 'Soft finish, hides layer lines' },
  { value: 'PETG', label: 'PETG', hint: 'Tougher, a little heat resistant' },
  { value: 'ABS', label: 'ABS', hint: 'Strong and heat resistant; enclosed printers only' },
];

export const QUALITIES: { value: Quality; label: string; hint: string; layer: string }[] = [
  { value: 'draft', label: 'Draft', hint: 'Fastest, visible layers', layer: '0.24 mm' },
  { value: 'standard', label: 'Standard', hint: 'Good balance of speed and finish', layer: '0.20 mm' },
  { value: 'fine', label: 'Fine', hint: 'Smoothest finish, slowest', layer: '0.12 mm' },
  { value: 'strong', label: 'Strong', hint: 'More walls for parts that take load', layer: '0.20 mm' },
];

export const PRINTER_MODELS = ['Creality K2 Plus Combo', 'Creality K2 Plus', 'Creality K2 Pro', 'Creality K2'];

export const JOB_STATUS: Record<JobStatus, { label: string; tone: 'muted' | 'info' | 'active' | 'ok' | 'bad' }> = {
  queued:    { label: 'Queued',    tone: 'muted' },
  slicing:   { label: 'Slicing',   tone: 'info' },
  sliced:    { label: 'Ready to print', tone: 'info' },
  sending:   { label: 'Sending to printer', tone: 'info' },
  printing:  { label: 'Printing',  tone: 'active' },
  done:      { label: 'Done',      tone: 'ok' },
  failed:    { label: 'Failed',    tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

export const PRINTER_STATUS: Record<PrinterStatus, string> = {
  offline: 'Offline', idle: 'Idle', printing: 'Printing', paused: 'Paused', error: 'Needs attention',
};

/** Jobs the user may still cancel from the app. */
export const CANCELLABLE: JobStatus[] = ['queued', 'slicing', 'sliced', 'sending', 'printing'];
/** Jobs that are still moving; drives the polling interval. */
export const ACTIVE: JobStatus[] = ['queued', 'slicing', 'sliced', 'sending', 'printing'];

export const STARTER_CODE = `# A simple mug. Numbers are millimetres.
units("mm")
r = 40
h = 95
t = 4

_body = cyl(r, h, segs=64, z0=0)
  | bevel(bottom_rim, 3, segs=3)
  | shell(t, open_top=true)
_handle = arc_tube(center=(r - 5, 0, h / 2), rx=24, rz=30, start=-80, end=80, r=5.5)

mug = _body | add(_handle)
  | mat("glazed_ceramic", color=(0.20, 0.45, 0.62), roughness=0.35)
`;

export interface DesignStats {
  parts?: number;
  watertight?: boolean;
  non_manifold_edges?: number;
  faces?: number;
  volume?: number;
  size?: number[] | null;
  elapsed_ms?: number | null;
  boolean_approximate?: boolean;
}

/** "108.5 × 80 × 95 mm" */
export function formatSize(size: number[] | null | undefined, unit: PrintUnit): string | null {
  if (!size || size.length !== 3) return null;
  return size.map((v) => trimNumber(v)).join(' × ') + ' ' + unit;
}

/** Volume in the design unit cubed, shown in a friendlier unit when it's mm. */
export function formatVolume(volume: number | undefined, unit: PrintUnit): string | null {
  if (volume == null || !Number.isFinite(volume)) return null;
  if (unit === 'mm') return `${trimNumber(volume / 1000)} cm³`;
  return `${trimNumber(volume)} ${unit}³`;
}

export function trimNumber(v: number): string {
  if (!Number.isFinite(v)) return '–';
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 10 ? 1 : 2;
  return v.toFixed(digits).replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
}

/** 4323 → "1 h 12 min"; 90 → "2 min"; null → null */
export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${Math.max(1, m)} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** A printer that hasn't phoned home in 60 s is offline whatever it last said. */
export function effectivePrinterStatus(status: PrinterStatus, lastSeenAt: string | null | undefined, now = Date.now()): PrinterStatus {
  if (!lastSeenAt) return 'offline';
  const age = now - new Date(lastSeenAt).getTime();
  return age > 60_000 ? 'offline' : status;
}

/** Validate what the user typed before we let them queue a job. */
export function validateJobOptions(o: { infill_pct: number; copies: number }): string | null {
  if (!Number.isInteger(o.infill_pct) || o.infill_pct < 0 || o.infill_pct > 100) return 'Infill must be a whole number from 0 to 100.';
  if (!Number.isInteger(o.copies) || o.copies < 1 || o.copies > 20) return 'Copies must be from 1 to 20.';
  return null;
}

/** 32-byte random token as base64url, plus its SHA-256 hex for storage. */
export async function makeBridgeToken(): Promise<{ token: string; hash: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const token = 'gwp_' + base64url(bytes);
  return { token, hash: await sha256Hex(token) };
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
