import React, { useCallback, useEffect, useState } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { CardAccentProvider, contrastTextFor } from '@/lib/cardAccent';
import { CardHeader, CardTitle } from "@/components/ui/card";
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions';
import { useCardFrames } from '@/hooks/useCardFrames';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChevronDown, MoreVertical, Edit3, Trash2, X, Check, StickyNote, Share2, Archive } from 'lucide-react';
import { cn } from "@/lib/utils";
import { ColorPicker } from '@/components/ui/color-picker';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/hooks/use-toast';
import { useNoteCardLogic } from '@/hooks/useNoteCardLogic';
import { Note } from '@/types';
import { RichNoteContent } from './RichNoteContent';
import { CategorySelector } from '../CategorySelector';
import { WorkspaceContactLink } from '@/components/workspace/WorkspaceContactLink';

import { Category } from '@/types';
import { DeleteDialog } from '../ui/delete-dialog';
import { WorkspaceContentCard } from '../workspace/WorkspaceContentCard';

interface NoteCardProps {
  note: Note;
  onUpdate: (noteId: number, updatedData: Partial<Omit<Note, 'id' | 'user_id' | 'created_at'>>) => Promise<void>;
  onDelete: (noteId: number) => Promise<void>;
  onShare: (noteId: number) => void;
  existingCategories: Category[];
  onCollapsibleChange?: (isOpen: boolean) => void;
  isCollapsed?: boolean;
  onToggleCollapsed?: () => void;
  updateCategory: (categoryName: string, updatedData: Partial<Category>) => Promise<void>;
}

const NoteCard: React.FC<NoteCardProps> = ({
  note,
  onUpdate,
  onDelete,
  onShare,
  existingCategories,
  onCollapsibleChange,
  isCollapsed,
  onToggleCollapsed,
  updateCategory
}) => {
  // State for delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const canShare = useLaunch().has('sharing') || Boolean(note.is_public);
  
  const {
    // Title for display
    noteTitle,

    // Collapsible
    isCollapsibleOpen, setIsCollapsibleOpen,

    // Title editing
    isEditing, setIsEditing, editTitle, setEditTitle, handleEditTitle,

    // Note operations
    handleDeleteNote,

    // Color
    handleSaveNoteColor,
    isSavingColor,
    
    // Category editing
    isEditingCategory, setIsEditingCategory,
    showNewCategoryInput, setShowNewCategoryInput,
    newCategory, setNewCategory, 
    isSavingCategory,
    handleEditCategory, handleAddCustomCategory, handleUpdateCategoryColor,
    
    // Content
    isEditingContent, setIsEditingContent,
    editContent, setEditContent, handleEditContent,
    
    // Refs
    titleEditRef, contentEditRef
  } = useNoteCardLogic({ note, onUpdate, onDelete, isCollapsed, onToggleCollapsed, updateCategory });

  // Handle sharing
  const handleShareNote = useCallback(() => {
    onShare(note.id);
  }, [note.id, onShare]);
  const actions = useWorkspaceActions({ source: 'note', card: note }, { onShare: handleShareNote });
  const frames = useCardFrames({ source: 'note', card: note });

  // Handle delete confirmation
  const handleDeleteConfirmation = () => {
    setShowDeleteModal(true);
  };

  // Handle actual delete
  const handleConfirmDelete = async () => {
    try {
      await onDelete(note.id);
      return true;
    } catch (error) {
      return false;
    }
  };

  // Implement click outside handler for title editing
  useEffect(() => {
    if (!isEditing) return;
    
    const handleClickOutside = (event: MouseEvent) => {
      if (
        titleEditRef.current && 
        !titleEditRef.current.contains(event.target as Node)
      ) {
        handleEditTitle();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isEditing, handleEditTitle, titleEditRef]);

  const { toast } = useToast();
  const [currentColorPreview, setCurrentColorPreview] = React.useState(note.color_value || '#FFFFE0');

  React.useEffect(() => {
    setCurrentColorPreview(note.color_value || '#FFFFE0');
  }, [note.color_value]);

  const categoryColor = existingCategories.find(c => c.name === note.category)?.color_value;
  const noteDisplayColor = note.color_value || categoryColor || '#FFFFE0'; // Default to light yellow if no color is set

  return (
    <CardAccentProvider color={noteDisplayColor}>
    <Collapsible
      open={isCollapsibleOpen}
      onOpenChange={(open) => {
        // If using external collapsible state, call the toggle function when state should change
        if (onToggleCollapsed && isCollapsed !== undefined) {
          // Only toggle if the current state is different from desired state
          const currentlyOpen = !isCollapsed;
          if (currentlyOpen !== open) {
            onToggleCollapsed();
          }
        } else {
          // Use internal state management
          setIsCollapsibleOpen(open);
        }
        onCollapsibleChange?.(open);
      }}
      className="w-full"
      style={{ '--note-color': noteDisplayColor, '--card-accent': noteDisplayColor, '--card-accent-contrast': contrastTextFor(noteDisplayColor) } as React.CSSProperties}
    >
      <WorkspaceContentCard className="h-full flex flex-col">
        <CardHeader className="pb-2">
          <div className="flex justify-between items-center">
            {isEditing ? (
              <div className="flex gap-1 w-full">
                <Input
                  ref={titleEditRef}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="h-8"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleEditTitle();
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleEditTitle}
                  className="h-8 w-8 p-0"
                >
                  <Check className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setIsEditing(false)}
                  className="h-8 w-8 p-0"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <ColorPicker
                    color={noteDisplayColor}
                    onChange={(newColor) => {
                      setCurrentColorPreview(newColor);
                    }}
                    onSave={async (finalColor) => { 
                      // Only save if color actually changed from original note color
                      if (finalColor !== (note.color_value || '#FFFFE0')) {
                        try {
                          await handleSaveNoteColor(finalColor);
                        } catch (error) {
                          toast({
                            title: 'Error',
                            description: 'Could not save color. Reverting preview.',
                            variant: 'destructive',
                          });
                          setCurrentColorPreview(note.color_value || '#FFFFE0'); // Revert preview on save error
                        }
                      }
                    }}
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 p-0 rounded-full flex items-center justify-center relative"
                      aria-label="Change note color"
                      disabled={isSavingColor}
                    >
                      <span
                        className="inline-block w-3 h-3 rounded-full border transition-colors duration-150"
                        style={{ backgroundColor: noteDisplayColor, borderColor: '#d1d5db' }}
                      />
                      {isSavingColor && (
                        <div className="absolute inset-0 flex items-center justify-center rounded-full" style={{ backgroundColor: 'rgba(255, 255, 255, 0.8)' }}>
                          <Spinner size="xs" variant="current" />
                        </div>
                      )}
                    </Button>
                  </ColorPicker>
                  <StickyNote className="h-4 w-4" style={{ color: 'var(--note-color)' }} />
                  <CardTitle 
                    className="text-lg font-medium cursor-pointer font-raleway"
                    onClick={() => setIsEditing(true)}
                  >
                    {noteTitle}
                  </CardTitle>
                </div>
                <div className="flex">
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label="Toggle note details">
                      <ChevronDown className={cn(
                        "h-4 w-4 transition-transform",
                        isCollapsibleOpen ? "" : "transform rotate-180"
                      )}/>
                    </Button>
                  </CollapsibleTrigger>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" className="h-8 w-8 p-0" aria-label="Note actions">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setIsEditing(true)} className="group/menu font-raleway">
                        <Edit3 className="mr-2 h-4 w-4" />
                        Edit Title
                      </DropdownMenuItem>
                      {canShare && (
                        <DropdownMenuItem onClick={handleShareNote} className="group/menu font-raleway">
                          <Share2 className="mr-2 h-4 w-4" />
                          Share
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => actions.run('archive')} className="group/menu font-raleway">
                        <Archive className="mr-2 h-4 w-4" />
                        Archive
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={handleDeleteConfirmation} className="text-destructive focus:text-destructive">
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete Note
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </>
            )}
          </div>
        </CardHeader>

        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-6">
        <CategorySelector
          className="mb-0 px-0"
          currentCategory={note.category || ''}
          categoryColor={categoryColor}
          itemColor={note.color_value}
          existingCategories={existingCategories}
          isEditingCategory={isEditingCategory}
          showNewCategoryInput={showNewCategoryInput}
          newCategory={newCategory}
          isSavingCategory={isSavingCategory}
          setNewCategory={setNewCategory}
          setIsEditingCategory={setIsEditingCategory}
          setShowNewCategoryInput={setShowNewCategoryInput}
          handleEditCategory={handleEditCategory}
          handleAddCustomCategory={handleAddCustomCategory}
          handleUpdateCategoryColor={handleUpdateCategoryColor}
        />
        <WorkspaceContactLink
          className="mb-0 px-0"
          contactId={note.contact_id}
          contactName={note.contact_name}
          onChange={(contactId, contactName) =>
            onUpdate(note.id, { contact_id: contactId, contact_name: contactName })
          }
        />
        </div>

        <CollapsibleContent className="flex-1">
          <div
            className="rounded-lg mx-2 md:mx-6 mb-6 flex-1 flex flex-col bg-card"
            style={{
              border: `2px solid ${noteDisplayColor} !important`,
              borderColor: `${noteDisplayColor} !important`,
              height: `${Math.max(180, (note.height || 300) - 120)}px` // Increased default height
            }}
          >
            <RichNoteContent
              content={note.content}
              isEditingContent={isEditingContent}
              editContent={editContent}
              setEditContent={setEditContent}
              setIsEditingContent={setIsEditingContent}
              handleEditContent={handleEditContent}
              contentEditRef={contentEditRef}
              noteCategory={note.category}
              noteColor={noteDisplayColor}
              noteId={note.id}
              onAutoSave={(content: string) => onUpdate(note.id, { content })}
              updatedAt={note.updated_at}
              contactId={note.contact_id ?? null}
              references={note.references}
              actions={actions}
              frames={frames}
              onLinkContact={(contactId, contactName) =>
                onUpdate(note.id, { contact_id: contactId, contact_name: contactName })
              }
            />
          </div>
        </CollapsibleContent>
      </WorkspaceContentCard>

      {/* Delete confirmation modal */}
      <DeleteDialog
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        itemType="note"
        itemTitle={note.title}
        itemColor={noteDisplayColor}
        onConfirm={handleConfirmDelete}
      />
    </Collapsible>
    </CardAccentProvider>
  );
};

export default NoteCard;
