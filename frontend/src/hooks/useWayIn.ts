import { Eye, Pencil, type LucideIcon } from 'lucide-react';
import { useReadOnlyArea } from '@/contexts/read-only-area';

/**
 * The word and the icon on the way into a record: `edit` where it can be changed and
 * `view` where nobody can any more. A member who may only look opens both.
 */
export function useWayIn(EditIcon: LucideIcon = Pencil) {
  const readOnly = useReadOnlyArea();
  const view = { word: readOnly ? 'Open' : 'View', Icon: Eye };
  return { edit: readOnly ? view : { word: 'Edit', Icon: EditIcon }, view };
}
