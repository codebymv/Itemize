import { Cookie } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { Switch } from '@/components/ui/switch';

export type CookieCategory = 'essential' | 'analytics' | 'marketing';

export interface CookieCategoryOption {
  id: CookieCategory;
  name: string;
  description: string;
  required: boolean;
}

interface CookieSettingsDialogProps {
  categories: ReadonlyArray<CookieCategoryOption>;
  isEnabled: (id: CookieCategory) => boolean;
  onToggle: (id: CookieCategory) => void;
  onClose: () => void;
  onSave: () => void;
}

/** Loaded only when someone opens the settings, so the banner stays small. */
export function CookieSettingsDialog({
  categories,
  isEnabled,
  onToggle,
  onClose,
  onSave,
}: CookieSettingsDialogProps) {
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <ModalContent size="sm">
        <ModalHeader
          icon={Cookie}
          title="Cookie settings"
          description="Choose which optional cookies this site may use."
        />
        <ModalBody className="space-y-3">
          {categories.map((category) => (
            <div key={category.id} className="flex items-center justify-between gap-3 rounded-md bg-muted/50 p-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{category.name}</span>
                  {category.required ? <span className="text-xs text-muted-foreground">Required</span> : null}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{category.description}</p>
              </div>
              <Switch
                aria-label={`${category.name} cookies`}
                checked={category.required || isEnabled(category.id)}
                onCheckedChange={() => onToggle(category.id)}
                disabled={category.required}
              />
            </div>
          ))}
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={onSave}>
            Save
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  );
}
