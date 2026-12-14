import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { JOB_STATUS, PRINTER_STATUS, type JobStatus, type PrinterStatus } from '@/lib/printStudio/printStudio';

// Tone classes derive from theme tokens only, so they hold up under any
// tenant palette.
const TONE: Record<string, string> = {
  muted: 'bg-muted text-muted-foreground border-transparent',
  info: 'bg-secondary text-secondary-foreground border-transparent',
  active: 'bg-primary/10 text-primary border-primary/30',
  ok: 'bg-primary text-primary-foreground border-transparent',
  bad: 'bg-destructive/10 text-destructive border-destructive/30',
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const s = JOB_STATUS[status] ?? { label: status, tone: 'muted' as const };
  return <Badge variant="outline" className={cn('font-medium', TONE[s.tone])}>{s.label}</Badge>;
}

export function PrinterStatusBadge({ status }: { status: PrinterStatus }) {
  const tone = status === 'printing' ? 'active' : status === 'idle' ? 'ok' : status === 'error' ? 'bad' : status === 'paused' ? 'info' : 'muted';
  return (
    <Badge variant="outline" className={cn('font-medium gap-1.5', TONE[tone])}>
      <span className={cn('inline-block h-2 w-2 rounded-full', status === 'offline' ? 'bg-muted-foreground/50' : 'bg-current')} aria-hidden />
      {PRINTER_STATUS[status] ?? status}
    </Badge>
  );
}
