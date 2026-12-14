import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useCreateJob, usePrinters, type PrintDesign } from '@/hooks/usePrintStudio';
import {
  MATERIALS, PRINTER_STATUS, QUALITIES, effectivePrinterStatus, validateJobOptions,
  type Material, type Quality,
} from '@/lib/printStudio/printStudio';

interface Props {
  design: PrintDesign | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onQueued?: () => void;
}

export function PrintJobDialog({ design, open, onOpenChange, onQueued }: Props) {
  const { data: printers } = usePrinters();
  const create = useCreateJob();
  const [printerId, setPrinterId] = useState('');
  const [material, setMaterial] = useState<Material>('PLA');
  const [quality, setQuality] = useState<Quality>('standard');
  const [infill, setInfill] = useState(15);
  const [supports, setSupports] = useState(false);
  const [copies, setCopies] = useState(1);

  const now = Date.now();
  const withStatus = useMemo(
    () => (printers ?? []).map((p) => ({ ...p, live: effectivePrinterStatus(p.status, p.last_seen_at, now) })),
    [printers, now],
  );

  useEffect(() => {
    if (!printerId && withStatus.length) {
      const idle = withStatus.find((p) => p.live === 'idle') ?? withStatus[0];
      setPrinterId(idle.id);
    }
  }, [withStatus, printerId]);

  const problem = validateJobOptions({ infill_pct: infill, copies });
  const chosen = withStatus.find((p) => p.id === printerId);

  async function queue() {
    if (!design || !printerId || problem) return;
    try {
      await create.mutateAsync({ design, printer_id: printerId, material, quality, infill_pct: infill, supports, copies });
      toast.success('Print queued', { description: 'It will slice first, then start when the printer is free.' });
      onOpenChange(false);
      onQueued?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not queue the print');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Print {design?.title ?? 'design'}</DialogTitle>
          <DialogDescription>Choose the printer and how it should be printed. Slicing happens on the server.</DialogDescription>
        </DialogHeader>

        {!withStatus.length ? (
          <p className="text-sm text-muted-foreground">No printer is connected yet. Add one under the Printers tab first.</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pj-printer">Printer</Label>
              <Select value={printerId} onValueChange={setPrinterId}>
                <SelectTrigger id="pj-printer"><SelectValue placeholder="Choose a printer" /></SelectTrigger>
                <SelectContent>
                  {withStatus.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name} · {PRINTER_STATUS[p.live]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {chosen && chosen.live !== 'idle' && (
                <p className="text-xs text-muted-foreground">
                  {chosen.live === 'offline' ? 'This printer is offline; the job will wait until its bridge checks in.' : 'This printer is busy; the job will start when it is free.'}
                </p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pj-material">Material</Label>
                <Select value={material} onValueChange={(v) => setMaterial(v as Material)}>
                  <SelectTrigger id="pj-material"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MATERIALS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{MATERIALS.find((m) => m.value === material)?.hint}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pj-quality">Quality</Label>
                <Select value={quality} onValueChange={(v) => setQuality(v as Quality)}>
                  <SelectTrigger id="pj-quality"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {QUALITIES.map((q) => <SelectItem key={q.value} value={q.value}>{q.label} · {q.layer}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{QUALITIES.find((q) => q.value === quality)?.hint}</p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pj-infill">Infill (%)</Label>
                <Input id="pj-infill" type="number" inputMode="numeric" min={0} max={100} step={5} value={infill}
                  onChange={(e) => setInfill(Number(e.target.value))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pj-copies">Copies</Label>
                <Input id="pj-copies" type="number" inputMode="numeric" min={1} max={20} value={copies}
                  onChange={(e) => setCopies(Number(e.target.value))} />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 border border-border p-3">
              <div>
                <Label htmlFor="pj-supports">Supports</Label>
                <p className="text-xs text-muted-foreground">Add tree supports under overhangs. Turn on for arches and handles that hang in the air.</p>
              </div>
              <Switch id="pj-supports" checked={supports} onCheckedChange={setSupports} />
            </div>

            {problem && <p className="text-sm text-destructive">{problem}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={queue} disabled={!design || !printerId || !!problem || create.isPending || !withStatus.length}>
            {create.isPending && <LoaderCircle className="h-4 w-4 animate-spin" />}
            Queue print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
