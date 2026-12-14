import { useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useAddPrinter, usePrinters, useRemovePrinter, type Printer } from '@/hooks/usePrintStudio';
import { PRINTER_MODELS, effectivePrinterStatus } from '@/lib/printStudio/printStudio';
import { PrinterStatusBadge } from './StatusBadge';

export function PrintersPanel({ canManage }: { canManage: boolean }) {
  const { data: printers, isLoading } = usePrinters();
  const remove = useRemovePrinter();
  const [adding, setAdding] = useState(false);
  const now = Date.now();

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Printers</CardTitle>
            {canManage && (
              <Button size="sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" />Add printer</Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {isLoading && <Skeleton className="h-16 w-full" />}
          {!isLoading && !printers?.length && (
            <p className="text-sm text-muted-foreground">
              No printer yet. {canManage ? 'Add one to get a bridge token, then run the bridge on the printer.' : 'Ask a director to add one.'}
            </p>
          )}
          {printers?.map((p) => <PrinterRow key={p.id} printer={p} now={now} canManage={canManage} onRemove={() => remove.mutate(p.id, { onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not remove') })} />)}
        </CardContent>
      </Card>
      <AddPrinterDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}

function PrinterRow({ printer, now, canManage, onRemove }: { printer: Printer; now: number; canManage: boolean; onRemove: () => void }) {
  const live = effectivePrinterStatus(printer.status, printer.last_seen_at, now);
  const st = printer.state as { nozzle_temp?: number; bed_temp?: number; filename?: string };
  return (
    <div className="flex flex-wrap items-center gap-3 border border-border p-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium">{printer.name}</span>
          <PrinterStatusBadge status={live} />
        </div>
        <div className="text-xs text-muted-foreground mt-0.5">
          {printer.model} · {printer.nozzle_mm} mm nozzle
          {printer.last_seen_at ? ` · last seen ${new Date(printer.last_seen_at).toLocaleTimeString()}` : ' · bridge has not checked in yet'}
          {live !== 'offline' && st.nozzle_temp != null ? ` · nozzle ${Math.round(st.nozzle_temp)}°, bed ${Math.round(st.bed_temp ?? 0)}°` : ''}
        </div>
      </div>
      {canManage && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={`Remove ${printer.name}`}><Trash2 className="h-4 w-4" /></Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove “{printer.name}”?</AlertDialogTitle>
              <AlertDialogDescription>Its bridge token stops working and its job history is removed. You can add it again with a new token.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction onClick={onRemove}>Remove printer</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}

function AddPrinterDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const add = useAddPrinter();
  const [name, setName] = useState('');
  const [model, setModel] = useState(PRINTER_MODELS[0]);
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function close(o: boolean) {
    if (!o) { setToken(null); setName(''); setCopied(false); }
    onOpenChange(o);
  }

  async function submit() {
    try {
      const { token: t } = await add.mutateAsync({ name: name.trim() || model, model });
      setToken(t);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not add the printer');
    }
  }

  async function copy() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy; select the token and copy it by hand');
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        {!token ? (
          <>
            <DialogHeader>
              <DialogTitle>Add a printer</DialogTitle>
              <DialogDescription>You'll get a token to paste into the bridge that runs on the printer.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="ap-name">Name</Label>
                <Input id="ap-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Music office K2" maxLength={60} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ap-model">Model</Label>
                <Select value={model} onValueChange={setModel}>
                  <SelectTrigger id="ap-model"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRINTER_MODELS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
              <Button onClick={submit} disabled={add.isPending}>
                {add.isPending && <LoaderCircle className="h-4 w-4 animate-spin" />}
                Create token
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Printer added</DialogTitle>
              <DialogDescription>Copy this token now. It is shown once and stored only as a hash.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Input readOnly value={token} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                <Button variant="outline" size="icon" onClick={copy} aria-label="Copy token">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <ol className="list-decimal pl-5 text-sm space-y-1 text-muted-foreground">
                <li>Enable root on the printer (Settings → Root account information).</li>
                <li>Copy <code className="font-mono">worker/print-bridge/bridge.py</code> to the printer and put this token in its env file.</li>
                <li>Start the bridge. The printer shows as Idle here within a few seconds.</li>
              </ol>
              <p className="text-xs text-muted-foreground">Full steps are in the repo under worker/print-bridge/README.md.</p>
            </div>
            <DialogFooter>
              <Button onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
