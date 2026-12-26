import { useEffect, useRef } from 'react';
import { toast } from '@/hooks/use-toast';
import { reloadForMissingPart } from '@/lib/reloadOnStaleChunk';

const REASON = {
  unreachable: "Itemize can't be reached. Try again when the connection is back.",
  unsaved: "Save what you're working on, then try again.",
  broken: 'Part of it is missing. Try again in a moment.',
};

/** Search could not be downloaded: close it and say why, instead of a button that does nothing. */
export function MissingSearch({ onClose }: { onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current();
    void reloadForMissingPart().then((outcome) => {
      if (outcome !== 'reloading') toast({ title: "Search couldn't be opened", description: REASON[outcome] });
    });
  }, []);
  return null;
}
