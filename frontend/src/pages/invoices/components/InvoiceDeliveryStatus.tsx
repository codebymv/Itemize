import {useEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Button} from '@/components/ui/button';
import {useSingleFlightAction} from '@/hooks/useSingleFlightAction';
import {getInvoiceDeliveryStatus,invoiceDeliveryMessage,retryInvoiceDelivery} from '@/services/invoicesGraphql';
const providerMessages: Record<string,string> = {
  delivered: 'Email delivered.', opened: 'Email delivered and opened.', clicked: 'Email link clicked.',
  bounced: 'Email bounced. Check the recipient address before sending another email.',
  unsubscribed: 'Recipient reported this email as spam.', failed: 'Email delivery failed.',
  suppressed: 'Email was suppressed by the delivery provider.', delivery_delayed: 'Email delivery is delayed.',
};
/** `returned` is the whole story of an email that came back, until a newer one is on its way. The receipt knows only the last event, which may be about a copy. */
export function InvoiceDeliveryStatus({invoiceId,organizationId,onBlocked,sending=false,returned}:{invoiceId:number;organizationId:number;onBlocked:(value:boolean)=>void;sending?:boolean;returned?:string}) {
  const {pending,run}=useSingleFlightAction();
  const [error,setError]=useState('');
  const query=useQuery({queryKey:['invoice-delivery',organizationId,invoiceId],queryFn:()=>getInvoiceDeliveryStatus(invoiceId,organizationId),
    retry:false,refetchInterval:q=>['QUEUED','PROCESSING','RETRY'].includes(q.state.data?.status??'')?3000:false});
  const receipt=query.data;
  const {refetch}=query;
  useEffect(()=>{if(!sending) void refetch();},[sending,refetch]);
  // An email that a cancelled invoice stopped is over too. The invoice may be open again and needs its next one.
  const outstanding=Boolean(receipt && !['SENT','CANCELLED'].includes(receipt.status));
  const blocked=query.isFetching || query.isPending || query.isError || outstanding;
  useEffect(()=>onBlocked(blocked),[blocked,onBlocked]);
  const retry=()=>run(async()=>{setError('');try{await retryInvoiceDelivery(receipt!.deliveryId,organizationId);await query.refetch();}catch{setError('Could not retry this delivery. Refresh its status before trying again.');}});
  // A first send has no history to report, so the form opens without a notice.
  if (query.isPending || (!receipt && !query.isError)) return null;
  return <div className="flex w-fit max-w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-border bg-muted p-3 text-sm" aria-live="polite">
    <p>{query.isError?'Email delivery status is unavailable. Refresh before sending.':receipt && ((!outstanding && returned) || providerMessages[receipt.providerStatus ?? ""] || invoiceDeliveryMessage(receipt.status))}</p>
    {outstanding && receipt && <p className="text-xs text-muted-foreground">Delivery #{receipt.deliveryId}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={query.isFetching||pending} onClick={()=>void query.refetch()}>Refresh status</Button>
      {receipt?.canRetry && <Button type="button" size="sm" variant="outline" disabled={pending} onClick={()=>void retry()}>{pending?'Queuing retry...':'Retry original email'}</Button>}
    </div>
    {receipt && ['DEAD_LETTER','RECONCILIATION_REQUIRED'].includes(receipt.status) && !receipt.canRetry && <p className="text-muted-foreground">Contact support with this delivery number. Sending is paused while the outcome is reviewed.</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
