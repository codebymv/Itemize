import { Link } from 'react-router-dom';
import { Network } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { SectionCardTitle } from '@/components/ui/section-card-title';
import { buildCanvasFocusPath } from '@/lib/canvasFocus';
import type { WorkspaceReferenceSource } from '@/services/salesDocumentEditorGraphql';

/** Where a document is mentioned in the workspace. */
export function ReferencedIn({ sources, className }: { sources?: WorkspaceReferenceSource[]; className?: string }) {
    if (!sources?.length) return null;
    return (
        <Card className={className}>
            <CardHeader>
                <SectionCardTitle icon={Network}>Referenced in</SectionCardTitle>
            </CardHeader>
            <CardContent surface="inset">
                <div className="space-y-2">
                    {sources.map((source) => (
                        <Link
                            key={`${source.sourceType}-${source.sourceId}`}
                            to={buildCanvasFocusPath(source.sourceType, source.sourceId)}
                            className="interaction-row flex min-w-0 items-center justify-between gap-3 rounded-md border border-input p-3"
                            aria-label={`Open ${source.title || source.sourceType} on the canvas`}
                        >
                            <span className="min-w-0 truncate text-sm">{source.title || 'Untitled'}</span>
                            <Badge variant="outline" className="shrink-0 text-xs capitalize">{source.sourceType}</Badge>
                        </Link>
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}
