import React from 'react';
import { Key, FileText, Eye, EyeOff, Copy, Pencil, Trash2, Check, X, GripVertical } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { VaultItem } from '@/types';
import { cn } from '@/lib/utils';

interface VaultItemRowProps {
  item: VaultItem;
  isVisible: boolean;
  isEditing: boolean;
  editingLabel: string;
  editingValue: string;
  onToggleVisibility: () => void;
  onCopy: () => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onDelete: () => void;
  onEditingLabelChange: (value: string) => void;
  onEditingValueChange: (value: string) => void;
  isDragging?: boolean;
  dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
  vaultColor?: string;
}

export const VaultItemRow: React.FC<VaultItemRowProps> = ({
  item,
  isVisible,
  isEditing,
  editingLabel,
  editingValue,
  onToggleVisibility,
  onCopy,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onEditingLabelChange,
  onEditingValueChange,
  isDragging,
  dragHandleProps,
  vaultColor
}) => {
  const isKeyValue = item.item_type === 'key_value';
  const maskedValue = '••••••••••••';
  
  if (isEditing) {
    return (
      <div className={cn(
        "flex flex-col gap-2 p-3 rounded-lg border bg-muted/30",
        isDragging && "opacity-50"
      )}>
        <div className="flex items-center gap-2">
          {isKeyValue ? (
            <Key className="h-4 w-4 flex-shrink-0" style={{ color: vaultColor || 'hsl(var(--muted-foreground))' }} />
          ) : (
            <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
          )}
          <Input
            value={editingLabel}
            onChange={(e) => onEditingLabelChange(e.target.value)}
            placeholder={isKeyValue ? "KEY_NAME" : "Note title"}
            className="h-8 font-mono text-sm"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
          />
        </div>
        
        {isKeyValue ? (
          <Input
            value={editingValue}
            onChange={(e) => onEditingValueChange(e.target.value)}
            placeholder="Value"
            className="h-8 font-mono text-sm"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        ) : (
          <Textarea
            value={editingValue}
            onChange={(e) => onEditingValueChange(e.target.value)}
            placeholder="Secure note content..."
            className="font-mono text-sm min-h-[80px]"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        )}
        
        <div className="flex items-center gap-1 justify-end">
          <Button
            size="compact"
            variant="ghost"
            onClick={onSaveEdit}
          >
            <Check />
            Save
          </Button>
          <Button
            size="compact"
            variant="ghost"
            onClick={onCancelEdit}
          >
            <X />
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className={cn(
      "group interaction-row flex items-start gap-2 rounded-lg p-2",
      isDragging && "opacity-50 bg-muted/50"
    )}>
      {/* Drag handle */}
      <div
        {...dragHandleProps}
        className="interaction-reveal touch-target-mobile flex cursor-grab touch-pan-y items-center justify-center active:cursor-grabbing"
        aria-label={`Reorder ${item.label}`}
      >
        <GripVertical className="h-4 w-4 text-muted-foreground" />
      </div>
      
      {/* Item type icon */}
      <div className="flex-shrink-0 pt-0.5">
        {isKeyValue ? (
          <Key className="h-4 w-4" style={{ color: vaultColor || 'hsl(var(--muted-foreground))' }} />
        ) : (
          <FileText className="h-4 w-4 text-muted-foreground" />
        )}
      </div>
      
      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-medium truncate">
            {item.label}
          </span>
          {isKeyValue && (
            <span className="text-muted-foreground">=</span>
          )}
        </div>
        
        <div className="mt-1">
          {isKeyValue ? (
            <code className={cn(
              "font-mono text-sm break-all",
              !isVisible && "text-muted-foreground"
            )}>
              {isVisible ? item.value : maskedValue}
            </code>
          ) : (
            <p className={cn(
              "text-sm whitespace-pre-wrap break-words",
              !isVisible && "text-muted-foreground"
            )}>
              {isVisible ? item.value : maskedValue}
            </p>
          )}
        </div>
      </div>
      
      {/* Actions */}
      <div className="interaction-reveal flex items-center gap-1">
        <Button
          size="iconMini"
          variant="ghost"
          onClick={onToggleVisibility}
          title={isVisible ? "Hide value" : "Show value"}
          aria-label={`${isVisible ? 'Hide' : 'Show'} ${item.label}`}
        >
          {isVisible ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </Button>
        
        <Button
          size="iconMini"
          variant="ghost"
          onClick={onCopy}
          title="Copy value"
          aria-label={`Copy ${item.label}`}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
        
        <Button
          size="iconMini"
          variant="ghost"
          onClick={onStartEdit}
          title="Edit item"
          aria-label={`Edit ${item.label}`}
        >
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        
        <Button
          size="iconMini"
          variant="destructiveGhost"
          onClick={onDelete}
          title="Delete item"
          aria-label={`Delete ${item.label}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
};
