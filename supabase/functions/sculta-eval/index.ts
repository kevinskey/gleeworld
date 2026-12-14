// sculta-eval
//
// Server-side proxy to the Sculta HTTP service (sculta-server) so the
// browser never talks to the modeling droplet directly and the service
// stays on a private port. Two actions:
//
//   preview  { code, unit }               → { ok, text, warnings, parts, png_base64 }
//   export   { code, unit, design_id }    → saves model.3mf + preview.png into the
//                                           print-studio bucket for that design and
//                                           updates gw_print_designs → { model_path,
//                                           preview_path, stats }
//
// Env: SCULTA_API_BASE (e.g. http://10.0.0.5:8080 or https://sculta.example.org),
//      SCULTA_API_KEY (optional; sent as x-sculta-key for an nginx check).

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_CODE_CHARS = 20_000;
const BUCKET = "print-studio";

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return jsonError(405, "Use POST");

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const scultaBase = (Deno.env.get("SCULTA_API_BASE") ?? "").replace(/\/+$/, "");
    const scultaKey = Deno.env.get("SCULTA_API_KEY") ?? "";
    if (!scultaBase) return jsonError(503, "Sculta service is not configured (SCULTA_API_BASE)");

    const authHeader = req.headers.get("authorization");
    if (!authHeader) return jsonError(401, "Missing authorization header");
    const asUser = createClient(supabaseUrl, serviceRoleKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: authErr } = await asUser.auth.getUser();
    if (authErr || !user) return jsonError(401, "Not signed in");

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "preview");
    const code = typeof body?.code === "string" ? body.code : "";
    const unit = typeof body?.unit === "string" ? body.unit : "mm";
    if (!code.trim()) return jsonError(400, "Nothing to model yet: the script is empty");
    if (code.length > MAX_CODE_CHARS) return jsonError(413, `Script is too long (max ${MAX_CODE_CHARS} characters)`);
    if (!["mm", "cm", "m", "in"].includes(unit)) return jsonError(400, "Unit must be mm, cm, m or in");

    const sculta = (format: string) =>
      fetch(`${scultaBase}/v1/eval`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(scultaKey ? { "x-sculta-key": scultaKey } : {}) },
        body: JSON.stringify({ code, unit, strict: true, format, size: 640 }),
      });

    // 1. JSON eval first: it carries the human-readable observation and any
    //    script error, which the binary formats do not.
    const evalRes = await sculta("json");
    const evalJson = await evalRes.json().catch(() => ({}));
    if (!evalRes.ok || evalJson?.ok === false) {
      return jsonOk({ ok: false, error: evalJson?.error ?? `Sculta returned ${evalRes.status}`, text: evalJson?.text ?? null, warnings: evalJson?.warnings ?? [] }, 200);
    }
    const stats = summarize(evalJson);

    // 2. Render.
    const pngRes = await sculta("png");
    if (!pngRes.ok) return jsonOk({ ok: false, error: await describe(pngRes), text: evalJson.text, warnings: evalJson.warnings ?? [] }, 200);
    const png = new Uint8Array(await pngRes.arrayBuffer());

    if (action === "preview") {
      return jsonOk({ ok: true, text: evalJson.text, warnings: evalJson.warnings ?? [], parts: evalJson.parts ?? null, stats, png_base64: b64(png) });
    }

    if (action !== "export") return jsonError(400, `Unknown action "${action}"`);

    // 3. Export: the design must belong to the caller (RLS-scoped read).
    const designId = String(body?.design_id ?? "");
    if (!designId) return jsonError(400, "design_id is required to export");
    const { data: design, error: dErr } = await asUser
      .from("gw_print_designs").select("id, tenant_id, owner_user_id").eq("id", designId).maybeSingle();
    if (dErr) return jsonError(500, dErr.message);
    if (!design) return jsonError(404, "Design not found");
    if (design.owner_user_id !== user.id) return jsonError(403, "Only the design's owner can export it");

    const mfRes = await sculta("3mf");
    if (!mfRes.ok) return jsonOk({ ok: false, error: await describe(mfRes), text: evalJson.text, warnings: evalJson.warnings ?? [] }, 200);
    const model = new Uint8Array(await mfRes.arrayBuffer());
    if (mfRes.headers.get("x-sculta-watertight") === "false") {
      return jsonOk({ ok: false, error: "The model is not watertight, so it cannot be printed. Check the warnings and fix the script.", text: evalJson.text, warnings: evalJson.warnings ?? [] }, 200);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const base = `${design.tenant_id}/designs/${design.id}`;
    const modelPath = `${base}/model.3mf`;
    const previewPath = `${base}/preview.png`;
    const up1 = await admin.storage.from(BUCKET).upload(modelPath, model, { contentType: "model/3mf", upsert: true });
    if (up1.error) return jsonError(500, `Could not save model: ${up1.error.message}`);
    const up2 = await admin.storage.from(BUCKET).upload(previewPath, png, { contentType: "image/png", upsert: true });
    if (up2.error) return jsonError(500, `Could not save preview: ${up2.error.message}`);

    const { error: uErr } = await admin.from("gw_print_designs")
      .update({ code, unit, model_path: modelPath, preview_path: previewPath, stats })
      .eq("id", design.id);
    if (uErr) return jsonError(500, uErr.message);

    return jsonOk({ ok: true, model_path: modelPath, preview_path: previewPath, stats, text: evalJson.text, warnings: evalJson.warnings ?? [], png_base64: b64(png) });
  } catch (e) {
    console.error("sculta-eval", e);
    return jsonError(500, e instanceof Error ? e.message : "Unexpected error");
  }
});

// Boil the per-part invariants down to what the UI shows.
function summarize(evalJson: any) {
  const parts = evalJson?.parts && typeof evalJson.parts === "object" ? evalJson.parts : {};
  const names = Object.keys(parts);
  let watertight = true, nonManifold = 0, faces = 0, volume = 0;
  let min: number[] | null = null, max: number[] | null = null;
  for (const name of names) {
    const p = parts[name] ?? {};
    if (p.watertight === false) watertight = false;
    nonManifold += Number(p.non_manifold_edges ?? 0);
    faces += Number(p.faces ?? 0);
    volume += Number(p.volume ?? 0);
    if (Array.isArray(p.bbox_min) && Array.isArray(p.bbox_max)) {
      min = min ? min.map((v, i) => Math.min(v, p.bbox_min[i])) : [...p.bbox_min];
      max = max ? max.map((v, i) => Math.max(v, p.bbox_max[i])) : [...p.bbox_max];
    }
  }
  const size = min && max ? max.map((v, i) => +(v - min![i]).toFixed(2)) : null;
  return { parts: names.length, watertight, non_manifold_edges: nonManifold, faces, volume: +volume.toFixed(3), size,
           elapsed_ms: evalJson?.elapsed_ms ?? null, boolean_approximate: !!evalJson?.boolean_approximate };
}

async function describe(res: Response) {
  const j = await res.json().catch(() => null);
  return j?.error ?? `Sculta returned ${res.status}`;
}

function b64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function jsonOk(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function jsonError(status: number, error: string) {
  return new Response(JSON.stringify({ ok: false, error }), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
