import { BRAND_BLUE } from '@/lib/brand';
import { useOnPaidPlan } from '@/contexts/SubscriptionContext';

interface PoweredByItemizeProps {
    /** Side padding of the page it closes, which the banner runs through. */
    inset: number | string;
    radius?: string;
}

const hide = (event: React.SyntheticEvent<HTMLImageElement>) => {
    event.currentTarget.style.display = 'none';
};

/** The foot of a document, as the PDF prints it: a banner, or one small line on a paid plan. */
export function PoweredByItemize({ inset, radius }: PoweredByItemizeProps) {
    if (useOnPaidPlan()) {
        return (
            <p style={{ margin: 'auto 0 0', padding: '16px 0', textAlign: 'center', fontSize: '11px', color: '#64748b' }}>
                Powered by Itemize
            </p>
        );
    }
    // The space above belongs to the banner: on a full page the last line would touch the blue.
    return (
        <div style={{ marginTop: 'auto', paddingTop: '16px' }}>
            <div
                className="invoice-preview-powered-footer"
                style={{
                    margin: `0 calc(-1 * ${typeof inset === 'number' ? `${inset}px` : inset}) 0`,
                    padding: '16px 24px',
                    backgroundColor: BRAND_BLUE,
                    borderRadius: radius,
                    textAlign: 'center',
                    color: '#ffffff',
                    fontSize: '14px',
                }}
            >
                <span style={{ marginRight: '8px' }}>Powered by</span>
                <span
                    style={{
                        backgroundColor: '#ffffff',
                        color: '#111827',
                        padding: '8px 12px',
                        borderRadius: '6px',
                        display: 'inline-flex',
                        verticalAlign: 'middle',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.1)',
                    }}
                >
                    <img src="/icon.png" alt="" style={{ height: '24px', width: 'auto' }} onError={hide} />
                    <img src="/textblack.webp" alt="Itemize" style={{ height: '20px', width: 'auto' }} />
                </span>
            </div>
        </div>
    );
}
