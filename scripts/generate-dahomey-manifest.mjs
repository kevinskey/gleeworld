#!/usr/bin/env node
// Generates the DaHomey module manifest from GleeWorld's module registry.
//
// DaHomey (dahomey.app) treats GleeWorld as a silent backend: its assistant
// resolves a spoken/typed request to a module id, then either renders a native
// view, answers from a scoped read, or hands off to GleeWorld's own PWA. This
// script is the single source of that mapping so the manifest cannot drift
// from src/config/unified-modules.ts.
//
//   node scripts/generate-dahomey-manifest.mjs [--out <path>] [--check]
//
// --check writes nothing and exits non-zero if the committed manifest is stale,
// which is what CI should run. Any registry/override mismatch is a hard failure:
// a silently wrong manifest would send the assistant to dead modules.

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = resolve(ROOT, 'src/config/unified-modules.ts');
const APP = resolve(ROOT, 'src/App.tsx');
const DEFAULT_OUT = resolve(ROOT, 'docs/dahomey-module-manifest.json');

const ORIGIN = 'https://gleeworld.org';
const MANIFEST_VERSION = 1;

// How DaHomey is allowed to surface each module.
//
//   native   DaHomey renders its own view against the tenant-scoped token it
//            already holds (see dahomey yodoc-auth.mjs). Read paths proven by
//            Yo Player / the Viewer.
//   answer   The assistant may summarise a scoped read in chat. No UI.
//   handoff  Deep-link into GleeWorld. The assistant names it and links; it
//            must never summarise the rows.
//
// Anything absent from this table defaults to handoff, so a module added to the
// registry is surfaced conservatively rather than silently exposed.
const TIERS = {
  'music-library': 'native',
  'media-library': 'native',
  'calendar-management': 'native',
  'concert-ticket-requests': 'native',

  'merch-store': 'answer',
};

// Modules with no working data access behind them. Verified by reading each
// component: a stub either renders nothing, or renders hardcoded sample data.
// Tiering one above handoff would have the assistant present invented figures
// as fact, so the validation below forbids it.
const STUBS = {
  'soundcloud-player': 'component is () => null — registry placeholder, renders nothing',
  'donations': 'hardcoded campaigns array (sample goals/amounts), no persistence',
  'networking-marketplace': 'hardcoded JobPosting entries, submit only toasts',
  'read-music': 'no backend — static curriculum in src/features/read-music/lib/curriculum.ts',
  'sight-reading': 'module reads only gw_profiles/app_roles; the gw_sight_reading_* tables exist but this module does not use them',
};

// Scoped read contracts for the modules DaHomey renders or summarises.
// `select` is the allowlist of columns safe to leave GleeWorld; `filters` the
// permitted query parameters. `summarizable: false` means the rows may be shown
// to the user in a DaHomey view but must never be placed in an AI prompt.
// All endpoints are PostgREST on the shared Supabase service, called with the
// tenant-scoped token DaHomey already holds; RLS is the authority on access.
const READS = {
  'music-library': [
    {
      kind: 'view',
      endpoint: '/rest/v1/gw_sheet_music_browse',
      filters: ['title', 'composer', 'arranger', 'voicing', 'difficulty_level', 'tags', 'language'],
      select: [
        'id', 'title', 'composer', 'arranger', 'voicing', 'voice_parts', 'key_signature',
        'time_signature', 'tempo_marking', 'difficulty_level', 'language', 'tags',
        'thumbnail_url', 'audio_title', 'audio_preview_url', 'publisher', 'is_public',
        // Required to sign the PDF — see the storage/sign contract below.
        'storage_bucket', 'storage_path',
      ],
      summarizable: true,
      notes:
        'Use the browse view, never gw_sheet_music directly — it applies the sharing lanes. '
        + 'A score can be published yet unlisted, so absence from a result is not absence from the library. '
        + 'storage_bucket/storage_path are authorized for signing only: pass them to the signing '
        + 'endpoint, never render or log them. Do not select license_mode, license_seat_count, '
        + 'rights_status, purchase_price, donor_name or physical_location — licensing and '
        + 'acquisition detail is not DaHomey\'s business.',
    },
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_sheet_music_audio_tracks',
      filters: ['sheet_music_id'],
      select: [
        'id', 'sheet_music_id', 'audio_title', 'label', 'kind', 'is_default',
        'sort_order', 'audio_url',
      ],
      summarizable: true,
      notes:
        'Ordered by sort_order; is_default marks the track GleeWorld auto-selects. audio_url is a '
        + 'stored absolute URL that GleeWorld plays directly — no signing function covers this table '
        + '(jukebox-track-url serves gw_jukebox_tracks only, which is what DaHomey\'s Yo Player '
        + 'already uses). There are no title/voice_part/duration columns: the label is audio_title '
        + 'or label, and kind distinguishes the recording type.',
    },
    {
      kind: 'storage-sign',
      endpoint: '/storage/v1/object/sign/{storage_bucket}/{storage_path}',
      method: 'POST',
      request: { expiresIn: 3600 },
      response: { signedURL: 'relative path — prefix with <api>/storage/v1 to fetch' },
      filters: [],
      select: ['signedURL'],
      summarizable: false,
      notes:
        'The authorized per-file access path for score PDFs. Called with the user\'s own token, so '
        + 'storage RLS decides — a 400/404 means not authorized, and must be surfaced as "not '
        + 'available", never retried with a different credential. GleeWorld signs for one hour '
        + '(SetlistBuilder uses 3600). Always sign; never construct a bare public object URL. '
        + 'The sheet-music bucket\'s publicity has been toggled both ways across migrations, so its '
        + 'live state cannot be read off the repo — signing is correct either way, a public URL is '
        + 'not. Do not cache signed URLs past their expiry or persist them to browser storage.',
    },
  ],
  'media-library': [
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_media_library',
      filters: ['category', 'folder', 'tags', 'is_public', 'is_featured', 'course_id'],
      select: [
        'id', 'title', 'description', 'category', 'folder', 'tags', 'file_type',
        'file_size', 'is_public', 'is_featured', 'created_at', 'view_count',
        // The media-library bucket is public; these are durable, directly usable URLs.
        'file_url', 'thumbnail_url',
      ],
      summarizable: true,
      notes:
        'Always filter is_deleted=false — it is a soft-delete flag, not enforced by the view. '
        + 'There is no signing step here and none is needed: the media-library bucket is created '
        + 'public (storage.buckets public=true), GleeWorld stores getPublicUrl output in file_url, '
        + 'and renders it directly. Use file_url as-is. Two consequences: the row-level is_public '
        + 'flag governs listing, not file access, so anything in this bucket is readable by anyone '
        + 'holding the URL — do not treat a private-looking row as protected, and do not re-publish '
        + 'these URLs anywhere public. uploaded_by is a user id: resolve or omit, never show raw.',
    },
  ],
  'calendar-management': [
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_events',
      filters: ['calendar_id', 'start_date', 'end_date', 'event_type', 'category', 'status'],
      select: [
        'id', 'title', 'description', 'start_date', 'end_date', 'all_day', 'location',
        'venue_name', 'event_type', 'category', 'status', 'calendar_id', 'image_url',
        // Recurrence metadata — authorized for grouping and display, not expansion.
        'is_recurring', 'parent_event_id', 'recurrence_type', 'recurrence_interval',
        'recurrence_days_of_week', 'recurrence_end_date', 'max_occurrences',
      ],
      summarizable: true,
      notes:
        'Filter is_private=false unless the user is the owner. Do not select attendance_* or '
        + 'event_qr_token. '
        + 'RECURRENCE IS MATERIALISED, NOT A RULE TO EXPAND: the create_recurring_event_instances '
        + 'RPC INSERTs each occurrence as its own gw_events row at write time, with '
        + 'parent_event_id referencing the first occurrence (ON DELETE CASCADE). A plain '
        + 'start_date range query therefore already returns every occurrence — expanding the '
        + 'recurrence fields client-side would double-count. Use them only to label a series '
        + '("repeats weekly") and to group children under parent_event_id; the parent row is '
        + 'itself the first occurrence, not a separate template. '
        + 'Field formats: recurrence_type is one of daily | weekly | monthly (the RPC raises on '
        + 'anything else) and is NULL for a non-repeating event — the UI\'s "never" is stored as '
        + 'NULL, and its "weekdays" option is normalised to weekly with days [1,2,3,4,5]. '
        + 'recurrence_days_of_week is integer[] matching Postgres EXTRACT(DOW), 0=Sunday..6=Saturday, '
        + 'and applies to weekly only. recurrence_interval is "every N" days/weeks/months. '
        + 'recurrence_end_date is a timestamptz bound and max_occurrences caps the generated count; '
        + 'because generation already happened, neither predicts rows that are not in the table.',
    },
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_calendars',
      filters: ['id', 'is_visible', 'is_default'],
      select: ['id', 'name', 'description', 'color', 'is_default', 'is_visible'],
      summarizable: true,
      notes:
        'Columns verified against the generated Database types. color and name are NOT NULL; '
        + 'description may be null. is_visible is GleeWorld\'s own show/hide preference for the '
        + 'calendar — honour it when listing calendars, but do not treat it as access control. '
        + 'created_by is a user id: resolve or omit, never show raw.',
    },
  ],
  'concert-ticket-requests': [
    {
      kind: 'table',
      endpoint: '/rest/v1/concert_ticket_requests',
      filters: ['status', 'created_at'],
      select: ['id', 'status', 'num_tickets', 'created_at', 'special_requests'],
      summarizable: false,
      notes:
        'The table carries requester PII — full_name, email, phone. Those columns may appear in a '
        + 'DaHomey view but must never enter a prompt, which is why this module is sensitive and '
        + 'cannot be answer-tier. Decisions go through the send-ticket-decision edge function; '
        + 'DaHomey should link out rather than call it.',
    },
  ],
  'merch-store': [
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_products',
      filters: ['category_id', 'is_active', 'is_featured', 'product_type', 'vendor'],
      select: [
        'id', 'title', 'name', 'short_description', 'price', 'sale_price', 'compare_at_price',
        'images', 'product_type', 'category_id', 'is_active', 'is_featured', 'tags',
      ],
      summarizable: true,
      notes:
        'Catalog only. Filter is_active=true. Do not read gw_orders, gw_order_items, gw_payments, '
        + 'gw_refunds, gw_disputes or gw_shipments — order and payment data is out of scope for '
        + 'DaHomey and must never be summarised.',
    },
  ],
};

// Modules whose rows must never enter an AI prompt, regardless of tier.
// Student coursework and assessments are FERPA-adjacent; the rest is roster,
// financial or platform-administrative data. DaHomey's assistant runs on
// DeepSeek, so anything placed in the prompt leaves our infrastructure.
const SENSITIVE = new Set([
  'concert-ticket-requests',
  'user-management',
  'attendance',
  'auditions',
  'glee-academy',
  'assessment-hub',
  'finance-hub',
  'usage-analytics',
  'graduates-management',
  'graduates-portal',
  'bowman-scholars',
  'program-health',
  'wardrobe',
]);

// Modules that also have a dedicated GleeWorld route. Every value is verified
// against App.tsx below; the uniform ?module= deep link is always emitted too.
const ROUTES = {
  'music-library': '/dashboard/music-library',
  'media-library': '/dashboard/media-library',
  'sight-reading': '/dashboard/sight-reading',
  // Not a /dashboard route: the theory drills live at their own top-level path.
  'read-music': '/read-music',
  'soundcloud-player': '/dashboard/music-player',
  'librarian': '/dashboard/librarian',
  'auditions': '/dashboard/auditions',
  'pr-hub': '/dashboard/pr-hub',
  'calendar': '/dashboard/calendar',
  'user-management': '/dashboard/users',
  'usage-analytics': '/dashboard/analytics',
  'glee-academy': '/dashboard/academy',
  'finance-hub': '/dashboard/finance',
  'merch-store': '/dashboard/shop',
  'feed-control': '/dashboard/feeds',
  'appointments-hub': '/dashboard/office-hours',
  'concert-ticket-requests': '/dashboard/box-office',
  'communications-hub': '/dashboard/messenger',
  'graduates-portal': '/dashboard/alumni',
  'graduates-management': '/dashboard/alumni',
  'donations': '/dashboard/giving',
};

const fail = (message) => {
  console.error(`generate-dahomey-manifest: ${message}`);
  process.exit(1);
};

/** Slice the body of a top-level `export const <name> ... = [` array literal. */
function arrayBody(source, name) {
  const start = source.indexOf(`export const ${name}`);
  if (start === -1) fail(`${name} not found in ${REGISTRY}`);
  // Anchor past the `=` so the type annotation's own `[]` is not mistaken for
  // the array literal (`export const X: UnifiedModule[] = [`).
  const eq = source.indexOf('=', start);
  if (eq === -1) fail(`${name} has no initialiser`);
  const open = source.indexOf('[', eq);
  if (open === -1) fail(`${name} is not an array literal`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return fail(`${name} array literal is unterminated`);
}

/** Split an array body into its top-level `{ ... }` object literals. */
function objectLiterals(body) {
  const out = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        out.push(body.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

const str = (entry, key) => {
  const m = entry.match(new RegExp(`(?:^|[\\s,{])${key}:\\s*["'\`]([^"'\`]*)["'\`]`));
  return m ? m[1] : undefined;
};
const bool = (entry, key) => {
  const m = entry.match(new RegExp(`(?:^|[\\s,{])${key}:\\s*(true|false)`));
  return m ? m[1] === 'true' : undefined;
};
const strArray = (entry, key) => {
  const m = entry.match(new RegExp(`(?:^|[\\s,{])${key}:\\s*\\[([^\\]]*)\\]`));
  if (!m) return undefined;
  const values = [...m[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((x) => x[1]);
  return values.length ? values : undefined;
};

function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const outIdx = args.indexOf('--out');
  if (outIdx !== -1 && !args[outIdx + 1]) fail('--out requires a path');
  const out = outIdx === -1 ? DEFAULT_OUT : resolve(process.cwd(), args[outIdx + 1]);

  const source = readFileSync(REGISTRY, 'utf8');

  const modules = objectLiterals(arrayBody(source, 'UNIFIED_MODULES')).map((entry) => {
    const id = str(entry, 'id');
    if (!id) fail(`a UNIFIED_MODULES entry has no id:\n${entry.slice(0, 200)}`);
    const title = str(entry, 'title');
    const description = str(entry, 'description');
    const category = str(entry, 'category');
    const isActive = bool(entry, 'isActive');
    if (!title || !description || !category) fail(`module "${id}" is missing title/description/category`);
    if (isActive === undefined) fail(`module "${id}" has no explicit isActive`);
    return {
      id,
      title,
      description,
      category,
      active: isActive,
      ...(bool(entry, 'isNew') ? { isNew: true } : {}),
      tier: TIERS[id] ?? 'handoff',
      sensitive: SENSITIVE.has(id),
      ...(STUBS[id] ? { stub: true, stubReason: STUBS[id] } : {}),
      ...(READS[id] ? { reads: READS[id] } : {}),
      // Uniform deep link read by UnifiedDashboard/ModularDashboard; the
      // dedicated route, where one exists, is the nicer landing page.
      open: `${ORIGIN}/dashboard?module=${encodeURIComponent(id)}`,
      ...(ROUTES[id] ? { route: `${ORIGIN}${ROUTES[id]}` } : {}),
      ...(str(entry, 'dbFunctionName') ? { permission: str(entry, 'dbFunctionName') } : {}),
      ...(strArray(entry, 'requiredRoles') ? { requiredRoles: strArray(entry, 'requiredRoles') } : {}),
      ...(strArray(entry, 'requiredExecPositions')
        ? { requiredExecPositions: strArray(entry, 'requiredExecPositions') }
        : {}),
    };
  });

  if (!modules.length) fail('parsed zero modules — the registry format changed');

  const categories = objectLiterals(arrayBody(source, 'UNIFIED_MODULE_CATEGORIES')).map((entry) => ({
    id: str(entry, 'id'),
    title: str(entry, 'title'),
    description: str(entry, 'description'),
  }));

  // --- validation: every mismatch is fatal ----------------------------------
  const ids = new Set();
  for (const m of modules) {
    if (ids.has(m.id)) fail(`duplicate module id "${m.id}"`);
    ids.add(m.id);
  }

  const categoryIds = new Set(categories.map((c) => c.id));
  for (const c of categories) {
    if (!c.id || !c.title) fail('a UNIFIED_MODULE_CATEGORIES entry is missing id/title');
  }
  for (const m of modules) {
    if (!categoryIds.has(m.category)) {
      fail(`module "${m.id}" is in category "${m.category}", which no category declares`);
    }
  }

  for (const key of [
    ...Object.keys(TIERS), ...Object.keys(ROUTES), ...SENSITIVE,
    ...Object.keys(STUBS), ...Object.keys(READS),
  ]) {
    if (!ids.has(key)) fail(`override table names "${key}", which is not a module id`);
  }

  // A renamed route would otherwise produce a manifest full of 404s. Wildcard
  // routes (path="/read-music/*") are matched on their prefix.
  const appSource = readFileSync(APP, 'utf8');
  const declared = new Set(
    [...appSource.matchAll(/path="(\/[a-z0-9-]+(?:\/[a-z0-9-]+)*)(?:\/\*)?"/g)].map((m) => m[1]),
  );
  for (const [id, route] of Object.entries(ROUTES)) {
    if (!declared.has(route)) fail(`module "${id}" maps to ${route}, which App.tsx does not declare`);
  }

  for (const m of modules) {
    // Sensitive rows must never reach the prompt, so they cannot be answer-tier.
    if (m.sensitive && m.tier === 'answer') {
      fail(`module "${m.id}" is sensitive and cannot be answer-tier`);
    }
    // A stub has nothing real behind it; surfacing it as anything but a link
    // would have the assistant present placeholder data as fact.
    if (m.stub && m.tier !== 'handoff') {
      fail(`module "${m.id}" is a stub and must be handoff-tier (${m.stubReason})`);
    }
    if (m.stub && m.reads) fail(`module "${m.id}" is a stub and cannot declare reads`);
    // Only a module DaHomey renders or summarises needs a read contract, and
    // every such module needs one — otherwise the other side has to guess.
    if (m.tier !== 'handoff' && !m.reads) {
      fail(`module "${m.id}" is ${m.tier}-tier but declares no read contract`);
    }
    if (m.tier === 'handoff' && m.reads) {
      fail(`module "${m.id}" is handoff-tier and must not declare reads`);
    }
    for (const r of m.reads ?? []) {
      if (!r.endpoint || !r.kind || !Array.isArray(r.select) || !r.select.length) {
        fail(`module "${m.id}" has a read contract missing kind/endpoint/select`);
      }
      if (r.summarizable && m.sensitive) {
        fail(`module "${m.id}" is sensitive, so ${r.endpoint} cannot be summarizable`);
      }
      if (m.tier === 'answer' && !r.summarizable) {
        fail(`module "${m.id}" is answer-tier but ${r.endpoint} is not summarizable`);
      }
    }
  }

  const manifest = {
    manifestVersion: MANIFEST_VERSION,
    source: 'gleeworld',
    origin: ORIGIN,
    // PostgREST base for every `reads` endpoint. DaHomey already targets this
    // host in yodoc-auth.mjs; restated so the read contracts are self-contained.
    api: 'https://supabase.gleeworld.org',
    // The tenant is a fixed constant on the wire; DaHomey never surfaces it.
    tenantSlug: 'kevin',
    note:
      'Generated by scripts/generate-dahomey-manifest.mjs. Do not edit by hand. '
      + 'tier=native: DaHomey renders its own view. tier=answer: the assistant may '
      + 'summarise a scoped read. tier=handoff: link only. sensitive=true: never place '
      + 'these rows in an AI prompt.',
    counts: {
      total: modules.length,
      active: modules.filter((m) => m.active).length,
      native: modules.filter((m) => m.tier === 'native').length,
      answer: modules.filter((m) => m.tier === 'answer').length,
      handoff: modules.filter((m) => m.tier === 'handoff').length,
      sensitive: modules.filter((m) => m.sensitive).length,
      stub: modules.filter((m) => m.stub).length,
    },
    categories,
    modules: modules.sort((a, b) => a.id.localeCompare(b.id)),
  };

  const json = `${JSON.stringify(manifest, null, 2)}\n`;

  if (check) {
    let existing;
    try {
      existing = readFileSync(out, 'utf8');
    } catch {
      fail(`${out} does not exist; run without --check to generate it`);
    }
    if (existing !== json) fail(`${out} is stale; re-run without --check`);
    console.log(`manifest up to date (${manifest.counts.total} modules)`);
    return;
  }

  writeFileSync(out, json);
  const { total, active, native, answer, handoff, sensitive } = manifest.counts;
  console.log(`wrote ${out}`);
  console.log(
    `${total} modules (${active} active) — ${native} native, ${answer} answer, ${handoff} handoff; ${sensitive} sensitive`,
  );
}

main();
