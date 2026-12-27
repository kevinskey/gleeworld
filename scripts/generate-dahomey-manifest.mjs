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
      ],
      summarizable: true,
      notes:
        'Use the browse view, never gw_sheet_music directly — it applies the sharing lanes. '
        + 'A score can be published yet unlisted, so absence from a result is not absence from the library. '
        + 'Do not select license_mode, license_seat_count, rights_status, purchase_price, donor_name, '
        + 'physical_location or storage_path: licensing and acquisition detail is not DaHomey\'s business.',
    },
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_sheet_music_audio_tracks',
      filters: ['sheet_music_id'],
      select: ['id', 'sheet_music_id', 'title', 'voice_part', 'duration_seconds'],
      summarizable: true,
      notes: 'Playback URLs are presigned per request; do not cache or expose storage paths.',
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
      ],
      summarizable: true,
      notes:
        'Always filter is_deleted=false — it is a soft-delete flag, not enforced by the view. '
        + 'file_url/file_path resolve against the media-library storage bucket; request access per file '
        + 'rather than storing paths. uploaded_by is a user id: resolve or omit, never show raw.',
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
      ],
      summarizable: true,
      notes:
        'Filter is_private=false unless the user is the owner. Recurring events are stored as a rule '
        + '(recurrence_rule/recurrence_type), not expanded rows — expand client-side or the agenda will '
        + 'miss occurrences. Do not select attendance_* or event_qr_token.',
    },
    {
      kind: 'table',
      endpoint: '/rest/v1/gw_calendars',
      filters: ['id'],
      select: ['id', 'name', 'color', 'is_default'],
      summarizable: true,
      notes: 'Confirm column names against the live schema before relying on them.',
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
