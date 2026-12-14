// Data access for Print Studio. Tables are tenant-scoped by RLS and
// tenant_id is filled by a DB trigger, so inserts only name the owner.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  ACTIVE, makeBridgeToken,
  type DesignStats, type JobStatus, type Material, type PrintUnit, type PrinterStatus, type Quality,
} from '@/lib/printStudio/printStudio';

const BUCKET = 'print-studio';

export interface PrintDesign {
  id: string;
  owner_user_id: string;
  title: string;
  code: string;
  unit: PrintUnit;
  preview_path: string | null;
  model_path: string | null;
  stats: DesignStats;
  created_at: string;
  updated_at: string;
}

export interface Printer {
  id: string;
  name: string;
  model: string;
  nozzle_mm: number;
  status: PrinterStatus;
  state: Record<string, unknown>;
  bridge_version: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export interface PrintJob {
  id: string;
  owner_user_id: string;
  design_id: string | null;
  printer_id: string;
  title: string;
  status: JobStatus;
  material: Material;
  quality: Quality;
  infill_pct: number;
  supports: boolean;
  copies: number;
  estimated_seconds: number | null;
  filament_grams: number | null;
  progress: number;
  error_message: string | null;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface EvalResult {
  ok: boolean;
  error?: string;
  text?: string | null;
  warnings?: string[];
  stats?: DesignStats;
  png_base64?: string;
  model_path?: string;
  preview_path?: string;
}

const keys = {
  designs: ['print-designs'] as const,
  printers: ['print-printers'] as const,
  jobs: ['print-jobs'] as const,
};

// Columns the app reads for printers. bridge_token_hash is deliberately
// never selected.
const PRINTER_COLUMNS = 'id, name, model, nozzle_mm, status, state, bridge_version, last_seen_at, created_at';

export function useDesigns() {
  return useQuery<PrintDesign[]>({
    queryKey: keys.designs,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_print_designs')
        .select('id, owner_user_id, title, code, unit, preview_path, model_path, stats, created_at, updated_at')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as PrintDesign[];
    },
  });
}

export function useSaveDesign() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: { id?: string; title: string; code: string; unit: PrintUnit }) => {
      if (!user) throw new Error('Sign in to save designs');
      const title = input.title.trim() || 'Untitled design';
      if (input.id) {
        const { data, error } = await supabase
          .from('gw_print_designs')
          .update({ title, code: input.code, unit: input.unit })
          .eq('id', input.id)
          .select('id, owner_user_id, title, code, unit, preview_path, model_path, stats, created_at, updated_at')
          .single();
        if (error) throw error;
        return data as PrintDesign;
      }
      const { data, error } = await supabase
        .from('gw_print_designs')
        .insert({ owner_user_id: user.id, title, code: input.code, unit: input.unit })
        .select('id, owner_user_id, title, code, unit, preview_path, model_path, stats, created_at, updated_at')
        .single();
      if (error) throw error;
      return data as PrintDesign;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.designs }),
  });
}

export function useDeleteDesign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (design: PrintDesign) => {
      const { error } = await supabase.from('gw_print_designs').delete().eq('id', design.id);
      if (error) throw error;
      const paths = [design.model_path, design.preview_path].filter(Boolean) as string[];
      if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.designs }),
  });
}

/** Run the script on the Sculta service. 'export' also saves 3MF + preview for the design. */
export async function evalDesign(args: { action: 'preview' | 'export'; code: string; unit: PrintUnit; design_id?: string }): Promise<EvalResult> {
  const { data, error } = await supabase.functions.invoke('sculta-eval', { body: args });
  if (error) {
    // supabase-js hides the JSON body on non-2xx; try to surface it.
    const ctx = (error as { context?: Response }).context;
    const body = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null;
    return { ok: false, error: body?.error ?? error.message ?? 'The modeling service did not answer' };
  }
  return (data ?? { ok: false, error: 'Empty response from the modeling service' }) as EvalResult;
}

export function usePrinters() {
  return useQuery<Printer[]>({
    queryKey: keys.printers,
    queryFn: async () => {
      const { data, error } = await supabase.from('gw_printers').select(PRINTER_COLUMNS).order('created_at');
      if (error) throw error;
      return (data ?? []) as Printer[];
    },
    refetchInterval: 15_000,
  });
}

export function useAddPrinter() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: { name: string; model: string }) => {
      if (!user) throw new Error('Sign in to add a printer');
      const { token, hash } = await makeBridgeToken();
      const { data, error } = await supabase
        .from('gw_printers')
        .insert({ created_by: user.id, name: input.name.trim(), model: input.model, bridge_token_hash: hash })
        .select(PRINTER_COLUMNS)
        .single();
      if (error) throw error;
      return { printer: data as Printer, token };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.printers }),
  });
}

export function useRemovePrinter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('gw_printers').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.printers });
      qc.invalidateQueries({ queryKey: keys.jobs });
    },
  });
}

export function useJobs() {
  return useQuery<PrintJob[]>({
    queryKey: keys.jobs,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gw_print_jobs')
        .select('id, owner_user_id, design_id, printer_id, title, status, material, quality, infill_pct, supports, copies, estimated_seconds, filament_grams, progress, error_message, queued_at, started_at, finished_at')
        .order('queued_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as PrintJob[];
    },
    // Poll faster while something is slicing or printing.
    refetchInterval: (query) => {
      const jobs = query.state.data as PrintJob[] | undefined;
      return jobs?.some((j) => ACTIVE.includes(j.status)) ? 5_000 : 30_000;
    },
  });
}

export function useCreateJob() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (input: {
      design: PrintDesign; printer_id: string; material: Material; quality: Quality;
      infill_pct: number; supports: boolean; copies: number;
    }) => {
      if (!user) throw new Error('Sign in to print');
      if (!input.design.model_path) throw new Error('Save the design first so there is a model to slice');
      const { data, error } = await supabase
        .from('gw_print_jobs')
        .insert({
          owner_user_id: user.id,
          design_id: input.design.id,
          printer_id: input.printer_id,
          title: input.design.title,
          material: input.material,
          quality: input.quality,
          infill_pct: input.infill_pct,
          supports: input.supports,
          copies: input.copies,
          model_path: input.design.model_path,
        })
        .select('id')
        .single();
      if (error) throw error;
      return data as { id: string };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.jobs }),
  });
}

export function useCancelJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('gw_print_jobs')
        .update({ status: 'cancelled', finished_at: new Date().toISOString() })
        .eq('id', id)
        .in('status', ACTIVE);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.jobs }),
  });
}

/** Short-lived URL for a stored preview/model. */
export function useSignedUrl(path: string | null | undefined, expiresIn = 3600) {
  return useQuery<string | null>({
    queryKey: ['print-signed-url', path],
    enabled: !!path,
    staleTime: (expiresIn - 60) * 1000,
    queryFn: async () => {
      if (!path) return null;
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresIn);
      if (error) throw error;
      return data?.signedUrl ?? null;
    },
  });
}
