import { Printer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useDeleteDesign, useSignedUrl, type PrintDesign } from '@/hooks/usePrintStudio';
import { formatSize } from '@/lib/printStudio/printStudio';
import { toast } from 'sonner';

interface Props {
  designs: PrintDesign[] | undefined;
  loading: boolean;
  selectedId: string | null;
  onSelect: (d: PrintDesign) => void;
  onPrint: (d: PrintDesign) => void;
}

export function DesignList({ designs, loading, selectedId, onSelect, onPrint }: Props) {
  const del = useDeleteDesign();
  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Your designs</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {loading && <><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></>}
        {!loading && !designs?.length && (
          <p className="text-sm text-muted-foreground">Nothing saved yet. Write a script on the left and press Save design.</p>
        )}
        {designs?.map((d) => (
          <div
            key={d.id}
            className={cn('flex items-center gap-3 border border-border p-2', selectedId === d.id && 'border-primary bg-primary/5')}
          >
            <Thumb path={d.preview_path} title={d.title} />
            <button type="button" onClick={() => onSelect(d)} className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <div className="truncate text-sm font-medium">{d.title}</div>
              <div className="truncate text-xs text-muted-foreground">
                {formatSize(d.stats?.size, d.unit) ?? (d.model_path ? 'Saved' : 'Not exported yet')}
              </div>
            </button>
            <Button variant="ghost" size="icon" aria-label={`Print ${d.title}`} disabled={!d.model_path} onClick={() => onPrint(d)}>
              <Printer className="h-4 w-4" />
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={`Delete ${d.title}`}><Trash2 className="h-4 w-4" /></Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete “{d.title}”?</AlertDialogTitle>
                  <AlertDialogDescription>The script and its saved model are removed. Jobs already queued keep their own copy.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep it</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => del.mutate(d, { onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not delete') })}
                  >
                    Delete design
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Thumb({ path, title }: { path: string | null; title: string }) {
  const { data: url } = useSignedUrl(path);
  return (
    <div className="h-12 w-12 shrink-0 bg-muted/40 border border-border overflow-hidden">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span className="sr-only">{title}</span>}
    </div>
  );
}
