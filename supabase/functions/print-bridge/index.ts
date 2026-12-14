// print-bridge
//
// The API the LAN bridge (worker/print-bridge/bridge.py, running on the
// printer) talks to. The printer is on a home network GleeWorld cannot
// reach, so the bridge polls us. It authenticates with a per-printer token
// (x-printer-token) whose sha256 is stored in gw_printers.bridge_token_hash;
// everything here runs with the service role, scoped to that one printer.
//
// Actions (POST JSON { action, ... }):
//   heartbeat { status, state }                      → { ok, printer_id, active_job? }
//   active                                           → { job } currently sending/printing
//   claim                                            → { job } next 'sliced' job → 'sending',
//                                                      with a short-lived gcode_url
//   update    { job_id, status, progress?,           → { ok, job }  (bridge-owned transitions
//               error_message?, printer_file? }         only; reports back the live status so
//                                                      the bridge sees a cancel from the app)

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const BUCKET = "print-studio";
const PRINTER_STATUSES = new Set(["offline", "idle", "printing", "paused", "error"]);
// status the bridge may set → statuses it may set it from
const BRIDGE_TRANSITIONS: Record<string, string[]> = {
  printing: ["sending", "printing"],
  done: ["sending", "printing"],
  failed: ["sending", "printing"],
};

serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST" });
  const token = req.headers.get("x-printer-token") ?? "";
  if (!token) return json(401, { ok: false, error: "Missing x-printer-token" });

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  const hash = await sha256Hex(token);
  const { data: printer, error: pErr } = await admin
    .from("gw_printers").select("id, tenant_id, name").eq("bridge_token_hash", hash).maybeSingle();
  if (pErr) return json(500, { ok: false, error: pErr.message });
  if (!printer) return json(401, { ok: false, error: "Unknown printer token" });

  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? "");
  const bridgeVersion = req.headers.get("x-bridge-version");

  try {
    if (action === "heartbeat") {
      const status = PRINTER_STATUSES.has(body?.status) ? body.status : "offline";
      const state = body?.state && typeof body.state === "object" ? body.state : {};
      await admin.from("gw_printers")
        .update({ status, state, last_seen_at: new Date().toISOString(), ...(bridgeVersion ? { bridge_version: bridgeVersion } : {}) })
        .eq("id", printer.id);
      const active = await activeJob(admin, printer.id);
      return json(200, { ok: true, printer_id: printer.id, active_job: active ? pick(active) : null });
    }

    if (action === "active") {
      const job = await activeJob(admin, printer.id);
      return json(200, { ok: true, job: job ? pick(job) : null });
    }

    if (action === "claim") {
      // Never hand out a second job while one is in flight on this printer.
      if (await activeJob(admin, printer.id)) return json(200, { ok: true, job: null, reason: "busy" });
      const { data: next } = await admin.from("gw_print_jobs")
        .select("id, title, gcode_path, copies, material, quality, estimated_seconds")
        .eq("printer_id", printer.id).eq("status", "sliced")
        .order("queued_at", { ascending: true }).limit(1).maybeSingle();
      if (!next?.gcode_path) return json(200, { ok: true, job: null });
      // Conditional update doubles as the lock if two bridges ever share a token.
      const { data: claimed } = await admin.from("gw_print_jobs")
        .update({ status: "sending" }).eq("id", next.id).eq("status", "sliced").select("id").maybeSingle();
      if (!claimed) return json(200, { ok: true, job: null, reason: "raced" });
      const { data: signed, error: sErr } = await admin.storage.from(BUCKET).createSignedUrl(next.gcode_path, 900);
      if (sErr || !signed?.signedUrl) {
        await admin.from("gw_print_jobs").update({ status: "failed", error_message: `Could not sign G-code URL: ${sErr?.message ?? "unknown"}`, finished_at: new Date().toISOString() }).eq("id", next.id);
        return json(500, { ok: false, error: "Could not sign G-code URL" });
      }
      return json(200, { ok: true, job: { ...pick(next), gcode_url: signed.signedUrl, filename: gcodeFilename(next) } });
    }

    if (action === "update") {
      const jobId = String(body?.job_id ?? "");
      const status = String(body?.status ?? "");
      if (!jobId) return json(400, { ok: false, error: "job_id is required" });
      const { data: job } = await admin.from("gw_print_jobs")
        .select("id, status, progress, printer_file, title").eq("id", jobId).eq("printer_id", printer.id).maybeSingle();
      if (!job) return json(404, { ok: false, error: "Job not found for this printer" });

      // A cancel from the app wins: tell the bridge and change nothing.
      if (job.status === "cancelled") return json(200, { ok: true, job: pick(job) });

      const allowedFrom = BRIDGE_TRANSITIONS[status];
      if (!allowedFrom) return json(400, { ok: false, error: `Bridge may not set status "${status}"` });
      if (!allowedFrom.includes(job.status)) return json(200, { ok: true, job: pick(job), reason: `ignored ${job.status} → ${status}` });

      const patch: Record<string, unknown> = { status };
      const progress = Number(body?.progress);
      if (Number.isFinite(progress)) patch.progress = Math.max(0, Math.min(100, progress));
      if (typeof body?.printer_file === "string") patch.printer_file = body.printer_file.slice(0, 300);
      if (status === "printing" && job.status === "sending") patch.started_at = new Date().toISOString();
      if (status === "done") { patch.progress = 100; patch.finished_at = new Date().toISOString(); }
      if (status === "failed") { patch.finished_at = new Date().toISOString(); patch.error_message = String(body?.error_message ?? "Print failed").slice(0, 800); }

      const { data: updated, error: uErr } = await admin.from("gw_print_jobs").update(patch).eq("id", jobId)
        .select("id, status, progress, printer_file, title").maybeSingle();
      if (uErr) return json(500, { ok: false, error: uErr.message });
      return json(200, { ok: true, job: updated ? pick(updated) : null });
    }

    return json(400, { ok: false, error: `Unknown action "${action}"` });
  } catch (e) {
    console.error("print-bridge", e);
    return json(500, { ok: false, error: e instanceof Error ? e.message : "Unexpected error" });
  }
});

async function activeJob(admin: any, printerId: string) {
  const { data } = await admin.from("gw_print_jobs")
    .select("id, status, progress, printer_file, title")
    .eq("printer_id", printerId).in("status", ["sending", "printing"])
    .order("queued_at", { ascending: true }).limit(1).maybeSingle();
  return data ?? null;
}

function pick(j: any) {
  return { id: j.id, status: j.status, progress: j.progress, printer_file: j.printer_file ?? null, title: j.title,
           gcode_path: j.gcode_path, copies: j.copies, material: j.material, quality: j.quality, estimated_seconds: j.estimated_seconds };
}

function gcodeFilename(j: { id: string; title: string }) {
  const slug = String(j.title ?? "part").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "part";
  return `${slug}-${j.id.slice(0, 8)}.gcode`;
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
