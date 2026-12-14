import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useCancelJob, useJobs, usePrinters } from '@/hooks/usePrintStudio';
import { CANCELLABLE, QUALITIES, formatDuration } from '@/lib/printStudio/printStudio';
import { JobStatusBadge } from './StatusBadge';

export function JobsTable() {
  const { data: jobs, isLoading } = useJobs();
  const { data: printers } = usePrinters();
  const cancel = useCancelJob();
  const printerName = (id: string) => printers?.find((p) => p.id === id)?.name ?? 'Printer';

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Print jobs</CardTitle></CardHeader>
      <CardContent className="p-0">
        {isLoading && <div className="p-4 space-y-2"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>}
        {!isLoading && !jobs?.length && (
          <p className="p-4 text-sm text-muted-foreground">No prints yet. Save a design and press Print to queue one.</p>
        )}
        {!!jobs?.length && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Design</TableHead>
                  <TableHead>Printer</TableHead>
                  <TableHead>Settings</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Estimate</TableHead>
                  <TableHead className="w-[1%]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell className="font-medium">
                      <div>{j.title}{j.copies > 1 ? ` ×${j.copies}` : ''}</div>
                      <div className="text-xs text-muted-foreground">{new Date(j.queued_at).toLocaleString()}</div>
                    </TableCell>
                    <TableCell>{printerName(j.printer_id)}</TableCell>
                    <TableCell className="text-sm">
                      {j.material} · {QUALITIES.find((q) => q.value === j.quality)?.label ?? j.quality} · {j.infill_pct}%{j.supports ? ' · supports' : ''}
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1.5 min-w-[140px]">
                        <JobStatusBadge status={j.status} />
                        {j.status === 'printing' && (
                          <div className="flex items-center gap-2">
                            <Progress value={Number(j.progress) || 0} className="h-1.5" aria-label="Print progress" />
                            <span className="text-xs tabular-nums text-muted-foreground">{Math.round(Number(j.progress) || 0)}%</span>
                          </div>
                        )}
                        {j.status === 'failed' && j.error_message && (
                          <div className="text-xs text-destructive break-words max-w-xs">{j.error_message}</div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {formatDuration(j.estimated_seconds) ?? '–'}
                      {j.filament_grams ? <div className="text-xs text-muted-foreground">{Math.round(Number(j.filament_grams))} g</div> : null}
                    </TableCell>
                    <TableCell>
                      {CANCELLABLE.includes(j.status) && (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="ghost" size="sm">Cancel</Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Cancel this print?</AlertDialogTitle>
                              <AlertDialogDescription>
                                {j.status === 'printing'
                                  ? 'The printer will stop within a few seconds and the part will be left unfinished on the bed.'
                                  : 'The job is removed from the queue before it reaches the printer.'}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Keep printing</AlertDialogCancel>
                              <AlertDialogAction onClick={() => cancel.mutate(j.id, { onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not cancel') })}>
                                Cancel print
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
