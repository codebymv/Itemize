import { useId, useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, Columns3, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { NativeSelect } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/Spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useSingleFlightAction } from '@/hooks/useSingleFlightAction';
import { useStableMutationKey } from '@/hooks/useStableMutationKey';
import { saveCsv } from '@/lib/csv';
import { formatNumber } from '@/lib/numberFormat';
import { cn } from '@/lib/utils';
import { importContactsCSV, type ImportResult } from '@/services/contactsApi';
import {
    COLUMN_USES,
    decodeSheet,
    planImport,
    readSheet,
    type ColumnUse,
    type ContactSheet,
    type RowNote,
} from '../contactCsv';

interface ImportContactsModalProps {
    organizationId: number;
    onClose: () => void;
    onImported: () => void;
}

type Step = 'upload' | 'preview' | 'importing' | 'complete';
type Outcome = { added: number; there: number; leftOut: number; notAdded: RowNote[] };

const PREVIEW_ROWS = 5;
const LISTED_ROWS = 100;
const DESCRIPTIONS: Record<Step, string> = {
    upload: 'Choose a CSV file from Excel, Google Sheets or another app.',
    preview: 'Check the list before it is added.',
    importing: 'Adding your contacts.',
    complete: 'Import finished.',
};

const contactCount = (count: number): string => `${formatNumber(count)} ${count === 1 ? 'contact' : 'contacts'}`;

const importError = (error: unknown): string => {
    const { response } = (error ?? {}) as { response?: { status?: number; data?: { error?: string } } };
    if (response?.status === 413) return 'This list is too large to add in one go. Split it and import each part.';
    if (response?.data?.error) return response.data.error;
    return response
        ? 'The import did not go through. Try again.'
        // The same attempt is recognised, so trying again cannot add anyone twice.
        : 'The connection dropped. Try again, and nobody is added twice.';
};

function Figures({ items }: { items: Array<{ label: string; value: number }> }) {
    return (
        <dl className="flex gap-3">
            {items.map(({ label, value }) => (
                <div
                    key={label}
                    className={cn(
                        'flex min-w-0 flex-col-reverse justify-end rounded-lg bg-muted/50 p-3',
                        items.length > 1 ? 'flex-1' : 'pr-8',
                    )}
                >
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">{formatNumber(value)}</dd>
                </div>
            ))}
        </dl>
    );
}

function RowNotes({ title, notes }: { title: string; notes: RowNote[] }) {
    const titleId = useId();
    if (notes.length === 0) return null;
    return (
        <section aria-labelledby={titleId} className="space-y-2">
            <h3 id={titleId} className="text-sm font-medium">{title}</h3>
            {/* Focusable, so the keyboard can scroll it. */}
            <ul tabIndex={0} aria-labelledby={titleId} className="max-h-40 divide-y overflow-y-auto rounded-lg border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {notes.slice(0, LISTED_ROWS).map(({ row, who, text }) => (
                    <li key={row} className="flex gap-3 px-3 py-2">
                        <span className="w-16 shrink-0 tabular-nums text-muted-foreground">Row {row}</span>
                        <span className="min-w-0 break-words">
                            {who && <span className="font-medium">{who.slice(0, 80)}: </span>}{text}
                        </span>
                    </li>
                ))}
                {notes.length > LISTED_ROWS && (
                    <li className="px-3 py-2 text-muted-foreground">And {formatNumber(notes.length - LISTED_ROWS)} more</li>
                )}
            </ul>
        </section>
    );
}

export function ImportContactsModal({ organizationId, onClose, onImported }: ImportContactsModalProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const fieldId = useId();
    const [step, setStep] = useState<Step>('upload');
    const [file, setFile] = useState({ name: '', text: '' });
    const [sheet, setSheet] = useState<ContactSheet | null>(null);
    const [uses, setUses] = useState<ContactSheet['uses']>([]);
    const [matching, setMatching] = useState(false);
    const [skipRepeats, setSkipRepeats] = useState(true);
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    const [error, setError] = useState<string | null>(null);
    const { pending, run, dismissIfIdle } = useSingleFlightAction();
    const { keyFor, reset } = useStableMutationKey('contact-import');

    const plan = useMemo(() => (sheet ? planImport(sheet, uses, skipRepeats) : null), [sheet, uses, skipRepeats]);
    const ready = plan?.ready ?? [];
    // Exports from other apps carry dozens of columns that nobody filled in.
    const columns = useMemo(() => (sheet?.columns ?? []).flatMap((name, index) => {
        const sample = sheet?.rows.find(({ values }) => values[index]?.trim())?.values[index].trim();
        return sample ? [{ name, index, sample }] : [];
    }), [sheet]);

    const show = (text: string, hasHeadings?: boolean) => {
        const next = readSheet(text, hasHeadings);
        setSheet(next);
        setUses(next.uses);
        // Nothing says who these people are, so ask.
        setMatching(open => open || !next.uses.some(use => use === 'full_name' || use === 'first_name' || use === 'last_name'));
        setError(null);
    };

    const readFile = async (chosen: File | undefined) => {
        if (!chosen) return;
        reset();
        setError(null);
        try {
            const text = decodeSheet(await chosen.arrayBuffer());
            setMatching(false);
            show(text);
            setFile({ name: chosen.name, text });
            setStep('preview');
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : 'That file could not be read.');
        }
    };

    const handleDrop = (event: DragEvent) => {
        event.preventDefault();
        void readFile(event.dataTransfer.files[0]);
    };

    const handleImport = () => run(async () => {
        if (!plan) return;
        setStep('importing');
        setError(null);
        const contacts = plan.ready.map(({ contact }) => contact);
        let result: ImportResult;
        try {
            result = await importContactsCSV(contacts, organizationId, {
                idempotencyKey: keyFor(JSON.stringify({ organizationId, contacts, skipRepeats })),
                skipDuplicates: skipRepeats,
            });
        } catch (reason) {
            setError(importError(reason));
            setStep('preview');
            return;
        }
        reset();
        // The answer counts places in the request. People look for the row in their own file.
        const note = (place: number, text: string): RowNote => {
            const { row, contact } = plan.ready[place - 1];
            return { row, who: [contact.first_name, contact.last_name].filter(Boolean).join(' ') || contact.company || contact.email || '', text };
        };
        setOutcome({
            added: result.imported,
            there: result.skipped + plan.repeated.length,
            leftOut: result.errorCount + plan.leftOut.length,
            notAdded: [
                ...plan.leftOut,
                ...plan.repeated,
                ...result.skippedRows.map(place => note(place, 'Already in your contacts')),
                ...result.errors.map(({ row, error: text }) => note(row, text)),
            ].sort((one, two) => one.row - two.row),
        });
        setStep('complete');
        if (result.imported > 0) onImported();
    });

    const saveNotAdded = () => {
        if (!sheet || !outcome) return;
        const source = new Map(sheet.rows.map(({ row, values }) => [row, values]));
        saveCsv('contacts-not-added', [
            [...sheet.columns, 'Why'],
            ...outcome.notAdded.map(({ row, text }) => {
                const values = source.get(row) ?? [];
                return [...sheet.columns.map((_, index) => values[index] ?? ''), text];
            }),
        ]);
    };

    const startAgain = () => {
        reset();
        setError(null);
        setSheet(null);
        setStep('upload');
    };

    return (
        <Dialog open onOpenChange={(open) => {
            if (!open) dismissIfIdle(() => { reset(); onClose(); });
        }}>
            <ModalContent size="lg" aria-busy={pending ? 'true' : undefined}>
                <ModalHeader icon={FileSpreadsheet} title="Import contacts" description={DESCRIPTIONS[step]} />
                <ModalBody className="space-y-5">
                    {error && (
                        <Alert variant="destructive">
                            <AlertTriangle className="h-4 w-4" />
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}

                    {step === 'upload' && (
                        <div
                            className="flex flex-col items-center gap-4 rounded-lg border-2 border-dashed p-8 text-center"
                            onDragOver={event => event.preventDefault()}
                            onDrop={handleDrop}
                        >
                            <Upload className="h-10 w-10 text-muted-foreground" />
                            <p className="font-medium">Drop your file here</p>
                            <Button variant="outline" onClick={() => fileInputRef.current?.click()}>Choose file</Button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                aria-label="Contact list file"
                                // Workbooks are offered so that choosing one can say what to do instead.
                                accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv"
                                className="hidden"
                                onChange={(event) => {
                                    const chosen = event.target.files?.[0];
                                    void readFile(chosen);
                                    // Lets the same file be chosen again after it has been corrected.
                                    event.target.value = '';
                                }}
                            />
                        </div>
                    )}

                    {step === 'preview' && sheet && plan && (
                        <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="min-w-0 break-all text-sm font-medium">{file.name}</p>
                                <Button
                                    variant="outline"
                                    size="toolbar"
                                    aria-expanded={matching}
                                    aria-controls={`${fieldId}-columns`}
                                    onClick={() => setMatching(open => !open)}
                                >
                                    <Columns3 className="h-4 w-4" />
                                    Match columns
                                </Button>
                            </div>

                            {matching && (
                                <div id={`${fieldId}-columns`} className="space-y-4 rounded-lg border p-4">
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        {columns.map(({ name, index, sample }) => (
                                            <div key={index} className="min-w-0 space-y-1.5">
                                                <Label htmlFor={`${fieldId}-${index}`} className="block truncate">{name}</Label>
                                                <NativeSelect
                                                    id={`${fieldId}-${index}`}
                                                    aria-describedby={`${fieldId}-${index}-sample`}
                                                    value={uses[index] ?? ''}
                                                    onChange={event => setUses(current => current.map((use, at) =>
                                                        (at === index ? (event.target.value || null) as ColumnUse | null : use)))}
                                                >
                                                    <option value="">Leave out</option>
                                                    {COLUMN_USES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                                                </NativeSelect>
                                                <p id={`${fieldId}-${index}-sample`} className="truncate text-xs text-muted-foreground">{sample}</p>
                                            </div>
                                        ))}
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Checkbox
                                            id={`${fieldId}-headings`}
                                            checked={sheet.hasHeadings}
                                            onCheckedChange={(checked) => {
                                                try {
                                                    show(file.text, checked === true);
                                                } catch (reason) {
                                                    setError(reason instanceof Error ? reason.message : 'That file could not be read.');
                                                }
                                            }}
                                        />
                                        <Label htmlFor={`${fieldId}-headings`} className="cursor-pointer">The first row is column names</Label>
                                    </div>
                                </div>
                            )}

                            <Figures items={[
                                { label: 'Ready to add', value: ready.length },
                                ...(plan.repeated.length > 0 ? [{ label: 'Repeated', value: plan.repeated.length }] : []),
                                ...(plan.leftOut.length > 0 ? [{ label: 'Left out', value: plan.leftOut.length }] : []),
                            ]} />

                            {ready.length > 0 && (
                                <div className="overflow-hidden rounded-lg border">
                                    {/* Four columns on a wide screen, two lines each on a phone. */}
                                    <Table className="sm:table-fixed">
                                        <TableHeader className="max-sm:sr-only">
                                            <TableRow>
                                                <TableHead>Name</TableHead>
                                                <TableHead>Email</TableHead>
                                                <TableHead>Phone</TableHead>
                                                <TableHead>Company</TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {ready.slice(0, PREVIEW_ROWS).map(({ row, contact }) => (
                                                <TableRow key={row} className="max-sm:grid max-sm:grid-cols-2 max-sm:py-2">
                                                    {[
                                                        [contact.first_name, contact.last_name].filter(Boolean).join(' '),
                                                        contact.email,
                                                        contact.phone,
                                                        contact.company,
                                                    ].map((value, index) => (
                                                        <TableCell key={index} className="truncate max-sm:px-3 max-sm:py-1" title={value}>{value || '—'}</TableCell>
                                                    ))}
                                                </TableRow>
                                            ))}
                                        </TableBody>
                                    </Table>
                                    {ready.length > PREVIEW_ROWS && (
                                        <p className="border-t bg-muted/50 px-4 py-2 text-sm text-muted-foreground">
                                            And {formatNumber(ready.length - PREVIEW_ROWS)} more
                                        </p>
                                    )}
                                </div>
                            )}

                            <RowNotes title="Not added" notes={[...plan.leftOut, ...plan.repeated].sort((one, two) => one.row - two.row)} />
                            <RowNotes title="Added with a change" notes={plan.changed} />

                            <div className="flex items-center gap-2">
                                <Checkbox
                                    id={`${fieldId}-repeats`}
                                    checked={skipRepeats}
                                    onCheckedChange={checked => setSkipRepeats(checked === true)}
                                />
                                <Label htmlFor={`${fieldId}-repeats`} className="cursor-pointer">Skip people who are already in your contacts</Label>
                            </div>
                        </>
                    )}

                    {step === 'importing' && (
                        <div className="py-8 text-center" role="status">
                            <Spinner size="xl" variant="brand" className="mx-auto mb-4" />
                            <p className="text-muted-foreground">Adding {contactCount(ready.length)}</p>
                        </div>
                    )}

                    {step === 'complete' && outcome && (
                        <>
                            <div role="status">
                                <Figures items={[
                                    { label: 'Added', value: outcome.added },
                                    ...(outcome.there > 0 ? [{ label: 'Already there', value: outcome.there }] : []),
                                    ...(outcome.leftOut > 0 ? [{ label: 'Left out', value: outcome.leftOut }] : []),
                                ]} />
                            </div>
                            <RowNotes title="Not added" notes={outcome.notAdded} />
                        </>
                    )}
                </ModalBody>
                <ModalFooter>
                    {step === 'upload' && <Button variant="outline" onClick={onClose}>Cancel</Button>}
                    {step === 'preview' && (
                        <>
                            <Button variant="outline" onClick={startAgain}>Choose another file</Button>
                            <Button onClick={handleImport} disabled={ready.length === 0}>Add {contactCount(ready.length)}</Button>
                        </>
                    )}
                    {step === 'complete' && (
                        <>
                            {outcome && outcome.notAdded.length > 0 && (
                                <Button variant="outline" onClick={saveNotAdded}>
                                    <Download className="h-4 w-4" />
                                    Save rows not added
                                </Button>
                            )}
                            <Button onClick={onClose}>Done</Button>
                        </>
                    )}
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}

export default ImportContactsModal;
