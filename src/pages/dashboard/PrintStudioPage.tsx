import { useState } from 'react';
import { Printer } from 'lucide-react';
import { UniversalLayout } from '@/components/layout/UniversalLayout';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useModuleAccess } from '@/hooks/useModuleAccess';
import { useUserRole } from '@/hooks/useUserRole';
import { useDesigns, type PrintDesign } from '@/hooks/usePrintStudio';
import { DesignWorkbench } from '@/components/print-studio/DesignWorkbench';
import { DesignList } from '@/components/print-studio/DesignList';
import { PrintJobDialog } from '@/components/print-studio/PrintJobDialog';
import { JobsTable } from '@/components/print-studio/JobsTable';
import { PrintersPanel } from '@/components/print-studio/PrintersPanel';

/**
 * 3D Print Studio: write a Sculta script, preview it, save it, queue it on a
 * connected printer, and watch it print. Opt-in module (print_studio).
 */
export default function PrintStudioPage() {
  const { hasAccess, isLoading: accessLoading } = useModuleAccess('print_studio');
  const { isAdmin, isExecutiveBoard } = useUserRole();
  const { data: designs, isLoading } = useDesigns();
  const [selected, setSelected] = useState<PrintDesign | null>(null);
  const [printing, setPrinting] = useState<PrintDesign | null>(null);
  const [tab, setTab] = useState('design');

  const canManagePrinters = !!(isAdmin?.() || isExecutiveBoard?.());

  return (
    <UniversalLayout showHeader={false} showFooter={false}>
      <DashboardShell>
        <div className="container max-w-7xl py-6 space-y-6">
          <header className="flex items-start gap-3">
            <div className="h-10 w-10 shrink-0 flex items-center justify-center bg-primary/10 text-primary">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">3D Print Studio</h1>
              <p className="text-sm text-muted-foreground">Model a part in a few lines, preview it, and send it to your printer.</p>
            </div>
          </header>

          {!accessLoading && !hasAccess ? (
            <Card>
              <CardContent className="p-6 text-sm text-muted-foreground">
                Print Studio isn't turned on for this workspace yet. It needs a connected 3D printer, so it's enabled per organization. Ask GleeWorld support to switch it on.
              </CardContent>
            </Card>
          ) : (
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList>
                <TabsTrigger value="design">Design</TabsTrigger>
                <TabsTrigger value="jobs">Jobs</TabsTrigger>
                <TabsTrigger value="printers">Printers</TabsTrigger>
              </TabsList>

              <TabsContent value="design" className="mt-4">
                <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
                  <DesignWorkbench
                    design={selected}
                    onSaved={(d) => setSelected(d)}
                    onPrint={(d) => setPrinting(d)}
                    onNew={() => setSelected(null)}
                  />
                  <DesignList
                    designs={designs}
                    loading={isLoading}
                    selectedId={selected?.id ?? null}
                    onSelect={(d) => setSelected(d)}
                    onPrint={(d) => setPrinting(d)}
                  />
                </div>
              </TabsContent>

              <TabsContent value="jobs" className="mt-4">
                <JobsTable />
              </TabsContent>

              <TabsContent value="printers" className="mt-4">
                <PrintersPanel canManage={canManagePrinters} />
              </TabsContent>
            </Tabs>
          )}
        </div>

        <PrintJobDialog
          design={printing}
          open={!!printing}
          onOpenChange={(o) => { if (!o) setPrinting(null); }}
          onQueued={() => setTab('jobs')}
        />
      </DashboardShell>
    </UniversalLayout>
  );
}
