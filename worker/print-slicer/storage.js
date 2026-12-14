// Storage I/O for the print slicer. Same shape as worker/video-transcoder:
// supabase-js with the service-role key so uploads get storage.objects rows
// and the frontend's signed-URL flow works unchanged. RLS is bypassed.

import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
globalThis.WebSocket = globalThis.WebSocket ?? ws;
import { createWriteStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL) throw new Error('SUPABASE_URL not set');
if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY not set');

export const BUCKET = 'print-studio';

export const sb = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

export async function downloadObject(remoteKey, localPath) {
  const { data, error } = await sb.storage.from(BUCKET).download(remoteKey);
  if (error) throw new Error(`download ${remoteKey}: ${error.message}`);
  await pipeline(Readable.fromWeb(data.stream()), createWriteStream(localPath));
}

export async function uploadFile(remoteKey, localPath, contentType) {
  const body = await readFile(localPath);
  const { error } = await sb.storage.from(BUCKET).upload(remoteKey, body, { contentType, upsert: true });
  if (error) throw new Error(`upload ${remoteKey}: ${error.message}`);
}
