import type { ReactNode, RefObject } from 'react';
import { Send, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { useFocusReturn } from '@/hooks/useFocusReturn';

interface SendWindowProps {
    icon?: LucideIcon;
    title: string;
    /** What goes to whom. */
    description: ReactNode;
    /** The word on the button. */
    action: string;
    ready: boolean;
    sending: boolean;
    onSend: () => void;
    onClose: () => void;
    /** The document beside the email, for one whose words can be changed. */
    twoColumns?: boolean;
    /** What was pressed to open it, for a window that loaded something first. */
    openedBy?: Element | null;
    /** A field that has to be changed before anything can go out. */
    startIn?: RefObject<HTMLInputElement>;
    children: ReactNode;
}

/** The window every estimate, invoice and reminder goes out through: the document as the customer gets it, and one button. Mounted while it is open. */
export function SendWindow({ icon = Send, title, description, action, ready, sending, onSend, onClose, twoColumns = false, openedBy, startIn, children }: SendWindowProps) {
    const returnFocus = useFocusReturn(openedBy);
    return (
        <Dialog open onOpenChange={(open) => { if (!open && !sending) onClose(); }}>
            <ModalContent
                size={twoColumns ? 'xl' : 'lg'}
                className="focus:outline-none"
                onCloseAutoFocus={returnFocus}
                // The keyboard starts on the window, so a phone doesn't open its keys over the document.
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    (startIn?.current ?? event.currentTarget as HTMLElement).focus();
                    startIn?.current?.select();
                }}
            >
                <ModalHeader icon={icon} title={title} description={description} />
                <ModalBody className={twoColumns ? 'grid grid-cols-1 content-start gap-6 lg:grid-cols-2' : 'space-y-4'}>{children}</ModalBody>
                <ModalFooter className="flex-row max-sm:[&>button]:min-w-fit max-sm:[&>button]:flex-1 max-sm:[&>button]:px-3">
                    <Button type="button" variant="outline" disabled={sending} onClick={onClose}>Not yet</Button>
                    <Button type="button" disabled={!ready || sending} aria-busy={sending || undefined} onClick={onSend}>
                        <Send />
                        {sending ? 'Sending...' : action}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Dialog>
    );
}
