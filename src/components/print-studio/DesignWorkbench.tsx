import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Box, LoaderCircle, Play, Printer, Save, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { evalDesign, useSaveDesign, useSignedUrl, type EvalResult, type PrintDesign } from '@/hooks/usePrintStudio';
import {
  STARTER_CODE, UNITS, formatSize, formatVolume, type PrintUnit,
} from '@/lib/printStudio/printStudio';

interface Props {
  design: PrintDesign | null;
  onSaved: (design: PrintDesign) => void;
  onPrint: (design: PrintDesign) => void;
  onNew: () => void;
}

/**
 * The left half of the Design tab: script in, preview out.
 *
 * "Preview" runs the script on the Sculta service and shows the 4-view
 * render. "Save design" stores the script, then exports the 3MF + preview
 * into storage so a job can be queued from it.
 */
export function DesignWorkbench({ design, onSaved, onPrint, onNew }: Props) {
  const [title, setTitle] = useState(design?.title ?? 'New design');
  const [code, setCode] = useState(design?.code ?? STARTER_CODE);
  const [unit, setUnit] = useState<PrintUnit>(design?.unit ?? 'mm');
  const [result, setResult] = useState<EvalResult | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  const save = useSaveDesign();

  // Switching designs resets the editor to that design.
  useEffect(() => {
    setTitle(design?.title ?? 'New design');
    setCode(design?.code ?? STARTER_CODE);
    setUnit(design?.unit ?? 'mm');
    setResult(null);
  }, [design?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !design || design.code !== code || design.unit !== unit || design.title !== title;
  const previewSrc = result?.png_base64 ? `data:image/png;base64,${result.png_base64}` : null;
  const stats = result?.stats ?? (dirty ? undefined : design?.stats);
  const sizeText = useMemo(() => formatSize(stats?.size, unit), [stats, unit]);
  const volumeText = useMemo(() => formatVolume(stats?.volume, unit), [stats, unit]);

  async function runPreview() {
    setBusy('preview');
    try {
      const r = await evalDesign({ action: 'preview', code, unit });
      setResult(r);
      if (!r.ok) toast.error(r.error ?? 'The script did not evaluate');
    } finally {
      setBusy(null);
    }
  }

  async function runSave() {
    setBusy('save');
    try {
      const saved = await save.mutateAsync({ id: design?.id, title, code, unit });
      const r = await evalDesign({ action: 'export', code, unit, design_id: saved.id });
      setResult(r);
      if (!r.ok) {
        toast.warning('Design saved, but it could not be exported for printing', { description: r.error });
        onSaved(saved);
        return;
      }
      toast.success('Design saved and ready to print');
      onSaved({ ...saved, model_path: r.model_path ?? saved.model_path, preview_path: r.preview_path ?? saved.preview_path, stats: r.stats ?? saved.stats });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the design');
    } finally {
      setBusy(null);
    }
  }

  const canPrint = !!design?.model_path && !dirty;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Script</CardTitle>
            <Button variant="ghost" size="sm" onClick={onNew}>New design</Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
            <div className="space-y-1.5">
              <Label htmlFor="ps-title">Name</Label>
              <Input id="ps-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ps-unit">Units</Label>
              <Select value={unit} onValueChange={(v) => setUnit(v as PrintUnit)}>
                <SelectTrigger id="ps-unit"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {UNITS.map((u) => <SelectItem key={u.value} value={u.value}>{u.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ps-code">Sculta script</Label>
            <Textarea
              id="ps-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              className="min-h-[320px] font-mono text-sm leading-relaxed"
            />
            <p className="text-xs text-muted-foreground">
              Shapes pipe into operations: <code className="font-mono">box(40, 20, 6) | cut(cyl(5, 10))</code>. Start with <code className="font-mono">units("mm")</code> for a part you mean to print.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={runPreview} disabled={busy !== null || !code.trim()}>
              {busy === 'preview' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Preview
            </Button>
            <Button onClick={runSave} disabled={busy !== null || !code.trim()}>
              {busy === 'save' ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save design
            </Button>
            <Button variant="secondary" onClick={() => design && onPrint(design)} disabled={!canPrint} title={canPrint ? undefined : 'Save the design first'}>
              <Printer className="h-4 w-4" />
              Print…
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Preview</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="aspect-square w-full bg-muted/40 border border-border flex items-center justify-center overflow-hidden">
            {previewSrc ? (
              <img src={previewSrc} alt={`Four-view render of ${title}`} className="h-full w-full object-contain" />
            ) : design?.preview_path && !dirty ? (
              <SavedPreview path={design.preview_path} title={title} />
            ) : (
              <div className="text-center text-sm text-muted-foreground px-6">
                <Box className="h-8 w-8 mx-auto mb-2 opacity-60" />
                Press Preview to render the script from the front, right, top and an angle.
              </div>
            )}
          </div>

          {result && !result.ok && (
            <div className="flex gap-2 text-sm text-destructive">
              <TriangleAlert className="h-4 w-4 mt-0.5 shrink-0" />
              <div className="min-w-0 break-words">{result.error}</div>
            </div>
          )}

          {stats && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Size</dt><dd>{sizeText ?? '–'}</dd>
              <dt className="text-muted-foreground">Volume</dt><dd>{volumeText ?? '–'}</dd>
              <dt className="text-muted-foreground">Parts</dt><dd>{stats.parts ?? '–'}</dd>
              <dt className="text-muted-foreground">Watertight</dt>
              <dd>{stats.watertight === false ? <span className="text-destructive">No, cannot print</span> : 'Yes'}</dd>
            </dl>
          )}

          {!!result?.warnings?.length && (
            <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
              {result.warnings.slice(0, 6).map((w, i) => <li key={i} className="break-words">{String(w)}</li>)}
            </ul>
          )}

          {result?.text && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">Sculta output</summary>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono bg-muted/40 p-2">{result.text}</pre>
            </details>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SavedPreview({ path, title }: { path: string; title: string }) {
  const { data: url } = useSignedUrl(path);
  if (!url) return <div className="text-sm text-muted-foreground">Loading preview…</div>;
  return <img src={url} alt={`Saved render of ${title}`} className="h-full w-full object-contain" />;
}
