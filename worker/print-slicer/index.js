// GleeWorld print slicer worker.
//
// Claims gw_print_jobs rows in status 'queued', downloads the design's 3MF
// from the print-studio bucket, slices it with OrcaSlicer's CLI for the
// job's printer/material/quality, uploads the G-code, and marks the job
// 'sliced'. The LAN bridge on the printer (worker/print-bridge) takes it
// from there. Mirrors worker/video-transcoder's claim loop.
//
// Env: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//      ORCA_BIN, ORCA_PROFILES_DIR, ORCA_PREFIX (optional), POLL_INTERVAL_MS

import pg from 'pg';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { downloadObject, uploadFile } from './storage.js';
import { slice, SliceError } from './slicer.js';

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL not set');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 5000);

let stopping = false;
process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

async function claimNext() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `SELECT j.id, j.tenant_id, j.title, j.model_path, j.material, j.quality, j.infill_pct,
              j.supports, j.copies, p.model AS printer_model
         FROM gw_print_jobs j
         JOIN gw_printers p ON p.id = j.printer_id
        WHERE j.status = 'queued'
        ORDER BY j.queued_at ASC
        LIMIT 1
        FOR UPDATE OF j SKIP LOCKED`,
    );
    if (res.rowCount === 0) { await client.query('COMMIT'); return null; }
    const row = res.rows[0];
    await client.query(`UPDATE gw_print_jobs SET status = 'slicing', updated_at = now() WHERE id = $1`, [row.id]);
    await client.query('COMMIT');
    return row;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function markSliced(id, { gcodePath, estimatedSeconds, filamentGrams, log }) {
  await pool.query(
    `UPDATE gw_print_jobs
        SET status = 'sliced', gcode_path = $2, estimated_seconds = $3, filament_grams = $4,
            slicer_log = $5, sliced_at = now(), updated_at = now()
      WHERE id = $1`,
    [id, gcodePath, estimatedSeconds, filamentGrams, tail(log)],
  );
}

async function markFailed(id, message, log) {
  await pool.query(
    `UPDATE gw_print_jobs
        SET status = 'failed', error_message = $2, slicer_log = $3, finished_at = now(), updated_at = now()
      WHERE id = $1`,
    [id, String(message).slice(0, 800), tail(log)],
  );
}

const tail = (s) => (s ? String(s).slice(-4000) : null);

async function processOne(job) {
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'gw-slice-'));
  const started = Date.now();
  console.log(`[slicer] job ${job.id} "${job.title}" ${job.material}/${job.quality} x${job.copies} for ${job.printer_model}`);
  try {
    const modelPath = path.join(workDir, 'model' + path.extname(job.model_path || '.3mf'));
    await downloadObject(job.model_path, modelPath);
    const result = await slice({ job, modelPath, workDir });
    const remoteKey = `${job.tenant_id}/jobs/${job.id}/print.gcode`;
    await uploadFile(remoteKey, result.gcodePath, 'text/x.gcode');
    await markSliced(job.id, { ...result, gcodePath: remoteKey });
    console.log(`[slicer] job ${job.id} sliced in ${((Date.now() - started) / 1000).toFixed(1)}s`
      + (result.estimatedSeconds ? `, est. ${Math.round(result.estimatedSeconds / 60)} min` : ''));
  } catch (e) {
    console.error(`[slicer] job ${job.id} failed:`, e.message);
    await markFailed(job.id, e.message, e instanceof SliceError ? e.log : null);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

(async function loop() {
  console.log(`[slicer] started; polling every ${POLL_INTERVAL_MS}ms`);
  while (!stopping) {
    try {
      const job = await claimNext();
      if (job) await processOne(job);
      else await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    } catch (e) {
      console.error('[slicer] loop error:', e);
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  }
  await pool.end();
})();
