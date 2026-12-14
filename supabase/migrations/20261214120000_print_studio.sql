-- Print Studio: model a part in Sculta, slice it, print it on a connected
-- 3D printer (first target: Creality K2 Plus Combo).
--
-- Pipeline and who touches which table:
--   gw_print_designs  browser (Sculta-Pipe code + saved 3MF/preview paths)
--   gw_printers       browser creates; the LAN bridge authenticates with a
--                     per-printer token and writes status/last_seen_at via
--                     the print-bridge edge function (service role)
--   gw_print_jobs     browser queues (status 'queued') → slicer worker on
--                     the droplet (→ 'slicing' → 'sliced') → LAN bridge on
--                     the printer (→ 'sending' → 'printing' → 'done'/'failed')
--   bucket print-studio  <tenant_id>/designs/<design_id>/{model.3mf,preview.png}
--                        <tenant_id>/jobs/<job_id>/print.gcode
--
-- The module is opt-in (requires_opt_in = true): it needs real hardware, so
-- it is noise for tenants without a printer. Slugs 'main' and 'kevin' are
-- opted in here; others via gw_tenant_module_optins.
--
-- Self-hosted: record-only; apply by hand as supabase_admin.
--   ssh root@198.211.113.144 "docker exec -i supabase-db psql -U supabase_admin \
--     -d postgres -v ON_ERROR_STOP=1" < this-file.sql
-- Do NOT add --single-transaction; this file opens its own BEGIN/COMMIT.

BEGIN;

-- ------------------------------------------------------------------ module
INSERT INTO public.gw_billing_modules
  (id, name, description, tier, category, icon, is_active, sort_order, requires_opt_in)
VALUES
  ('print_studio', '3D Print Studio',
   'Model parts with Sculta, preview them, and send print jobs to a connected 3D printer.',
   'addon', 'make', 'Printer', true, 260, true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.gw_tenant_module_optins (tenant_id, module_id, note)
SELECT t.id, 'print_studio', 'Initial rollout 2026-12-14'
  FROM public.gw_tenants t
 WHERE t.slug IN ('main', 'kevin')
ON CONFLICT DO NOTHING;

-- ------------------------------------------------------------- updated_at
CREATE OR REPLACE FUNCTION public.gw_print_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- --------------------------------------------------------------- designs
CREATE TABLE IF NOT EXISTS public.gw_print_designs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL DEFAULT public.current_tenant_id()
                   REFERENCES public.gw_tenants(id) ON DELETE CASCADE,
  owner_user_id  uuid NOT NULL,
  title          text NOT NULL DEFAULT 'Untitled design',
  code           text NOT NULL DEFAULT '',
  unit           text NOT NULL DEFAULT 'mm' CHECK (unit IN ('mm', 'cm', 'm', 'in')),
  preview_path   text,
  model_path     text,
  stats          jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gw_print_designs_tenant_idx
  ON public.gw_print_designs (tenant_id, updated_at DESC);

DROP TRIGGER IF EXISTS gw_print_designs_tenant ON public.gw_print_designs;
CREATE TRIGGER gw_print_designs_tenant
  BEFORE INSERT ON public.gw_print_designs
  FOR EACH ROW EXECUTE FUNCTION public.set_tenant_id_default();
DROP TRIGGER IF EXISTS gw_print_designs_touch ON public.gw_print_designs;
CREATE TRIGGER gw_print_designs_touch
  BEFORE UPDATE ON public.gw_print_designs
  FOR EACH ROW EXECUTE FUNCTION public.gw_print_touch_updated_at();

-- --------------------------------------------------------------- printers
CREATE TABLE IF NOT EXISTS public.gw_printers (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL DEFAULT public.current_tenant_id()
                       REFERENCES public.gw_tenants(id) ON DELETE CASCADE,
  created_by         uuid NOT NULL,
  name               text NOT NULL,
  model              text NOT NULL DEFAULT 'Creality K2 Plus Combo',
  nozzle_mm          numeric(3,2) NOT NULL DEFAULT 0.4,
  -- sha256 hex of the bridge token. The token itself is shown once in the
  -- browser and lives only in the bridge's env file on the printer.
  bridge_token_hash  text NOT NULL UNIQUE,
  status             text NOT NULL DEFAULT 'offline'
                       CHECK (status IN ('offline', 'idle', 'printing', 'paused', 'error')),
  state              jsonb NOT NULL DEFAULT '{}'::jsonb,
  bridge_version     text,
  last_seen_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gw_printers_tenant_idx ON public.gw_printers (tenant_id, created_at);

DROP TRIGGER IF EXISTS gw_printers_tenant ON public.gw_printers;
CREATE TRIGGER gw_printers_tenant
  BEFORE INSERT ON public.gw_printers
  FOR EACH ROW EXECUTE FUNCTION public.set_tenant_id_default();
DROP TRIGGER IF EXISTS gw_printers_touch ON public.gw_printers;
CREATE TRIGGER gw_printers_touch
  BEFORE UPDATE ON public.gw_printers
  FOR EACH ROW EXECUTE FUNCTION public.gw_print_touch_updated_at();

-- ------------------------------------------------------------------- jobs
CREATE TABLE IF NOT EXISTS public.gw_print_jobs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL DEFAULT public.current_tenant_id()
                       REFERENCES public.gw_tenants(id) ON DELETE CASCADE,
  owner_user_id      uuid NOT NULL,
  design_id          uuid REFERENCES public.gw_print_designs(id) ON DELETE SET NULL,
  printer_id         uuid NOT NULL REFERENCES public.gw_printers(id) ON DELETE CASCADE,
  title              text NOT NULL,
  status             text NOT NULL DEFAULT 'queued' CHECK (status IN
                       ('queued', 'slicing', 'sliced', 'sending', 'printing', 'done', 'failed', 'cancelled')),
  material           text NOT NULL DEFAULT 'PLA'
                       CHECK (material IN ('PLA', 'PLA Matte', 'PETG', 'ABS')),
  quality            text NOT NULL DEFAULT 'standard'
                       CHECK (quality IN ('draft', 'standard', 'fine', 'strong')),
  infill_pct         integer NOT NULL DEFAULT 15 CHECK (infill_pct BETWEEN 0 AND 100),
  supports           boolean NOT NULL DEFAULT false,
  copies             integer NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 20),
  model_path         text NOT NULL,        -- 3MF snapshot taken when the job was queued
  gcode_path         text,                 -- written by the slicer worker
  printer_file       text,                 -- path inside Moonraker's gcodes root
  estimated_seconds  integer,
  filament_grams     numeric(8,2),
  progress           numeric(5,1) NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  error_message      text,
  slicer_log         text,
  queued_at          timestamptz NOT NULL DEFAULT now(),
  sliced_at          timestamptz,
  started_at         timestamptz,
  finished_at        timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
-- Worker and bridge scan by status; keep the hot set small.
CREATE INDEX IF NOT EXISTS gw_print_jobs_active_idx
  ON public.gw_print_jobs (status, queued_at)
  WHERE status IN ('queued', 'slicing', 'sliced', 'sending', 'printing');
CREATE INDEX IF NOT EXISTS gw_print_jobs_printer_idx
  ON public.gw_print_jobs (printer_id, status, queued_at);
CREATE INDEX IF NOT EXISTS gw_print_jobs_tenant_idx
  ON public.gw_print_jobs (tenant_id, created_at DESC);

DROP TRIGGER IF EXISTS gw_print_jobs_tenant ON public.gw_print_jobs;
CREATE TRIGGER gw_print_jobs_tenant
  BEFORE INSERT ON public.gw_print_jobs
  FOR EACH ROW EXECUTE FUNCTION public.set_tenant_id_default();
DROP TRIGGER IF EXISTS gw_print_jobs_touch ON public.gw_print_jobs;
CREATE TRIGGER gw_print_jobs_touch
  BEFORE UPDATE ON public.gw_print_jobs
  FOR EACH ROW EXECUTE FUNCTION public.gw_print_touch_updated_at();

-- -------------------------------------------------------------------- RLS
ALTER TABLE public.gw_print_designs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gw_printers      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gw_print_jobs    ENABLE ROW LEVEL SECURITY;

-- Tenant fence on all three (restrictive: ANDed with everything below).
DROP POLICY IF EXISTS tenant_isolation_restrict ON public.gw_print_designs;
CREATE POLICY tenant_isolation_restrict ON public.gw_print_designs AS RESTRICTIVE FOR ALL
  USING (tenant_id = public.current_tenant_id()) WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS tenant_isolation_restrict ON public.gw_printers;
CREATE POLICY tenant_isolation_restrict ON public.gw_printers AS RESTRICTIVE FOR ALL
  USING (tenant_id = public.current_tenant_id()) WITH CHECK (tenant_id = public.current_tenant_id());
DROP POLICY IF EXISTS tenant_isolation_restrict ON public.gw_print_jobs;
CREATE POLICY tenant_isolation_restrict ON public.gw_print_jobs AS RESTRICTIVE FOR ALL
  USING (tenant_id = public.current_tenant_id()) WITH CHECK (tenant_id = public.current_tenant_id());

-- Staff = admins and teaching roles, same test gw_studio_videos uses.
CREATE OR REPLACE FUNCTION public.gw_print_is_staff()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.gw_profiles p
     WHERE p.user_id = auth.uid()
       AND (p.is_admin OR p.is_super_admin OR p.role IN ('instructor', 'teacher', 'conductor', 'director'))
  );
$$;

-- Designs: owner or staff read; owner writes.
DROP POLICY IF EXISTS print_designs_read ON public.gw_print_designs;
CREATE POLICY print_designs_read ON public.gw_print_designs FOR SELECT
  USING (owner_user_id = auth.uid() OR public.gw_print_is_staff());
DROP POLICY IF EXISTS print_designs_insert ON public.gw_print_designs;
CREATE POLICY print_designs_insert ON public.gw_print_designs FOR INSERT
  WITH CHECK (owner_user_id = auth.uid());
DROP POLICY IF EXISTS print_designs_update ON public.gw_print_designs;
CREATE POLICY print_designs_update ON public.gw_print_designs FOR UPDATE
  USING (owner_user_id = auth.uid()) WITH CHECK (owner_user_id = auth.uid());
DROP POLICY IF EXISTS print_designs_delete ON public.gw_print_designs;
CREATE POLICY print_designs_delete ON public.gw_print_designs FOR DELETE
  USING (owner_user_id = auth.uid());

-- Printers: any signed-in tenant member can see them (to pick one when
-- printing); staff manage them. The token hash is never selected by the app.
DROP POLICY IF EXISTS printers_read ON public.gw_printers;
CREATE POLICY printers_read ON public.gw_printers FOR SELECT
  USING (auth.uid() IS NOT NULL);
DROP POLICY IF EXISTS printers_insert ON public.gw_printers;
CREATE POLICY printers_insert ON public.gw_printers FOR INSERT
  WITH CHECK (created_by = auth.uid() AND public.gw_print_is_staff());
DROP POLICY IF EXISTS printers_update ON public.gw_printers;
CREATE POLICY printers_update ON public.gw_printers FOR UPDATE
  USING (public.gw_print_is_staff()) WITH CHECK (public.gw_print_is_staff());
DROP POLICY IF EXISTS printers_delete ON public.gw_printers;
CREATE POLICY printers_delete ON public.gw_printers FOR DELETE
  USING (public.gw_print_is_staff());

-- Jobs: owner or staff read; owner queues; owner or staff may update (the
-- app only ever sets status = 'cancelled'; workers use the service role).
DROP POLICY IF EXISTS print_jobs_read ON public.gw_print_jobs;
CREATE POLICY print_jobs_read ON public.gw_print_jobs FOR SELECT
  USING (owner_user_id = auth.uid() OR public.gw_print_is_staff());
DROP POLICY IF EXISTS print_jobs_insert ON public.gw_print_jobs;
CREATE POLICY print_jobs_insert ON public.gw_print_jobs FOR INSERT
  WITH CHECK (owner_user_id = auth.uid());
DROP POLICY IF EXISTS print_jobs_update ON public.gw_print_jobs;
CREATE POLICY print_jobs_update ON public.gw_print_jobs FOR UPDATE
  USING (owner_user_id = auth.uid() OR public.gw_print_is_staff())
  WITH CHECK (owner_user_id = auth.uid() OR public.gw_print_is_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.gw_print_designs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gw_printers      TO authenticated;
GRANT SELECT, INSERT, UPDATE         ON public.gw_print_jobs    TO authenticated;

-- ---------------------------------------------------------------- storage
INSERT INTO storage.buckets (id, name, public)
VALUES ('print-studio', 'print-studio', false)
ON CONFLICT (id) DO NOTHING;

-- Path shape <tenant_id>/... ; scope by the first folder like studio-video.
DROP POLICY IF EXISTS print_studio_tenant_read ON storage.objects;
CREATE POLICY print_studio_tenant_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'print-studio'
         AND (storage.foldername(name))[1] = public.current_tenant_id()::text);
DROP POLICY IF EXISTS print_studio_tenant_write ON storage.objects;
CREATE POLICY print_studio_tenant_write ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'print-studio'
              AND (storage.foldername(name))[1] = public.current_tenant_id()::text);
DROP POLICY IF EXISTS print_studio_tenant_update ON storage.objects;
CREATE POLICY print_studio_tenant_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'print-studio'
         AND (storage.foldername(name))[1] = public.current_tenant_id()::text);
DROP POLICY IF EXISTS print_studio_tenant_delete ON storage.objects;
CREATE POLICY print_studio_tenant_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'print-studio'
         AND (storage.foldername(name))[1] = public.current_tenant_id()::text);

-- storage_auth_select lets any authenticated user read a NON-sensitive
-- bucket (see 20260808300000). Mark this one sensitive so the per-bucket
-- tenant policies above are what actually scopes reads.
CREATE OR REPLACE FUNCTION public.is_sensitive_bucket(p_bucket_id text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT p_bucket_id IN (
    'w9-forms', 'id-documents', 'signed-contracts', 'contract-documents',
    'contract-signatures', 'tour-contracts', 'budget-documents', 'receipts',
    'excuse-documents', 'executive-board-files', 'hair-nail-photos',
    'performer-documents', 'personal-scores',
    'studio', 'studio-video', 'parttrack',
    'songwriting',
    'personal-docs',
    'assignment-submissions',
    -- Added 2026-12-14. Print Studio models and G-code. See header.
    'print-studio'
  )
$function$;

COMMIT;
