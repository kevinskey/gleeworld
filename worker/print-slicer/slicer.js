// OrcaSlicer CLI wrapper. Maps a print job's material/quality onto the
// vendor profiles OrcaSlicer ships for the Creality K2 Plus, runs a headless
// slice, and reads the estimate lines OrcaSlicer writes into the G-code.
//
// Profile names below are the exact file names in OrcaSlicer's
// resources/profiles/Creality/ (verified against OrcaSlicer 2.3.x).

import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

// How OrcaSlicer is launched. ORCA_BIN may be the extracted AppImage's AppRun
// or a plain binary; ORCA_PREFIX lets you wrap it, e.g. "xvfb-run -a".
const ORCA_BIN = process.env.ORCA_BIN || '/opt/orcaslicer/squashfs-root/AppRun';
const ORCA_PREFIX = (process.env.ORCA_PREFIX || '').trim();
// The vendor profile folder. The extracted AppImage carries one at
// squashfs-root/usr/share/OrcaSlicer/profiles/Creality.
const PROFILES_DIR = process.env.ORCA_PROFILES_DIR
  || '/opt/orcaslicer/squashfs-root/usr/share/OrcaSlicer/profiles/Creality';
const SLICE_TIMEOUT_MS = Number(process.env.SLICE_TIMEOUT_MS || 15 * 60 * 1000);

export const PRINTER_PROFILES = {
  'Creality K2 Plus Combo': { machine: 'Creality K2 Plus 0.4 nozzle', filamentSuffix: '@K2 Plus-all' },
  'Creality K2 Plus':       { machine: 'Creality K2 Plus 0.4 nozzle', filamentSuffix: '@K2 Plus-all' },
  'Creality K2 Pro':        { machine: 'Creality K2 Pro 0.4 nozzle',  filamentSuffix: '@K2 Pro-all' },
  'Creality K2':            { machine: 'Creality K2 0.4 nozzle',      filamentSuffix: '@K2-all' },
};

// quality → the process profile name prefix (the "@<machine>" suffix is appended).
export const QUALITY_PROCESS = {
  draft:    '0.24mm Draft',
  standard: '0.20mm Standard',
  fine:     '0.12mm Detail',
  strong:   '0.20mm Strength',
};

export const MATERIAL_FILAMENT = {
  'PLA':       'CR-PLA',
  'PLA Matte': 'CR-PLA Matte',
  'PETG':      'CR-PETG',
  'ABS':       'CR-ABS',
};

export function resolveProfiles(job) {
  const printer = PRINTER_PROFILES[job.printer_model] || PRINTER_PROFILES['Creality K2 Plus Combo'];
  const processName = QUALITY_PROCESS[job.quality] || QUALITY_PROCESS.standard;
  const filamentName = MATERIAL_FILAMENT[job.material] || MATERIAL_FILAMENT.PLA;
  const processFile = (name) => path.join(PROFILES_DIR, 'process', `${name} @${printer.machine}.json`);
  // Not every machine ships every process (K2 / K2 Pro have no "Strength");
  // fall back to Standard rather than fail the job.
  let process = processFile(processName);
  if (!existsSync(process) && processName !== QUALITY_PROCESS.standard) process = processFile(QUALITY_PROCESS.standard);
  return {
    machine: path.join(PROFILES_DIR, 'machine', `${printer.machine}.json`),
    process,
    filament: path.join(PROFILES_DIR, 'filament', `${filamentName} ${printer.filamentSuffix}.json`),
  };
}

// Per-job overrides are loaded after the vendor process profile, so they win.
export function buildOverrides(job) {
  const o = {};
  if (Number.isFinite(job.infill_pct)) o.sparse_infill_density = `${Math.max(0, Math.min(100, job.infill_pct))}%`;
  o.enable_support = job.supports ? '1' : '0';
  if (job.supports) o.support_type = 'tree(auto)';
  return o;
}

export function buildArgs({ profiles, overridesPath, modelPath, copies, outDir }) {
  const inputs = Array.from({ length: Math.max(1, copies || 1) }, () => modelPath);
  return [
    '--load-settings', `${profiles.machine};${profiles.process};${overridesPath}`,
    '--load-filaments', profiles.filament,
    '--arrange', '1',
    '--orient', '1',
    '--slice', '1',
    '--outputdir', outDir,
    ...inputs,
  ];
}

export async function slice({ job, modelPath, workDir }) {
  const profiles = resolveProfiles(job);
  const overridesPath = path.join(workDir, 'overrides.json');
  await writeFile(overridesPath, JSON.stringify(buildOverrides(job), null, 2));
  const outDir = path.join(workDir, 'out');
  const args = buildArgs({ profiles, overridesPath, modelPath, copies: job.copies, outDir });

  const [cmd, ...prefixArgs] = ORCA_PREFIX ? ORCA_PREFIX.split(/\s+/) : [ORCA_BIN];
  const fullArgs = ORCA_PREFIX ? [...prefixArgs, ORCA_BIN, ...args] : args;

  const log = await run(cmd, fullArgs, SLICE_TIMEOUT_MS);
  const gcodePath = path.join(outDir, 'plate_1.gcode');
  let gcode;
  try {
    gcode = await readFile(gcodePath, 'utf8');
  } catch {
    throw new SliceError('OrcaSlicer produced no plate_1.gcode', log);
  }
  return { gcodePath, log, ...parseEstimates(gcode) };
}

export class SliceError extends Error {
  constructor(message, log) { super(message); this.log = log; }
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } });
    let out = '';
    const keep = (chunk) => { out = (out + chunk.toString()).slice(-16000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new SliceError(`OrcaSlicer timed out after ${timeoutMs / 1000}s`, out)); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(new SliceError(`could not start OrcaSlicer: ${e.message}`, out)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new SliceError(`OrcaSlicer exited with code ${code}`, out));
    });
  });
}

// OrcaSlicer writes e.g.
//   ; estimated printing time (normal mode) = 1h 12m 3s
//   ; total filament used [g] = 23.45
export function parseEstimates(gcode) {
  const tail = gcode.length > 200000 ? gcode.slice(0, 60000) + gcode.slice(-140000) : gcode;
  let estimatedSeconds = null;
  const t = tail.match(/estimated printing time \(normal mode\)\s*=\s*([^\n]+)/i);
  if (t) {
    let s = 0;
    for (const [, n, u] of t[1].matchAll(/(\d+)\s*([dhms])/g)) {
      s += Number(n) * ({ d: 86400, h: 3600, m: 60, s: 1 })[u];
    }
    estimatedSeconds = s || null;
  }
  let filamentGrams = null;
  const g = tail.match(/total filament used \[g\]\s*=\s*([\d.]+)/i) || tail.match(/filament used \[g\]\s*=\s*([\d.]+)/i);
  if (g) filamentGrams = Number(g[1]);
  return { estimatedSeconds, filamentGrams };
}
