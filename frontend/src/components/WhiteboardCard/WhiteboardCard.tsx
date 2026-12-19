import React, { useEffect, useRef, useState } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { CardAccentProvider, contrastTextFor, defaultCardAccent } from '@/lib/cardAccent';
import { CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChevronDown, MoreVertical, Edit3, Trash2, X, Check, Palette, Share2, Archive } from 'lucide-react';
import { useWorkspaceArchive } from '@/hooks/useWorkspaceArchive';
import { cn } from "@/lib/utils";
import { ColorPicker } from '@/components/ui/color-picker';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/hooks/use-toast';
import { useCoarsePointer } from '@/hooks/use-coarse-pointer';
import { useElementSize } from '@/hooks/useElementSize';
import { useWhiteboardCardLogic } from '../../hooks/useWhiteboardCardLogic';
import { WhiteboardCardProps, Category } from '../../types';
import { WhiteboardCanvas } from './WhiteboardCanvas';
import { CategorySelector } from '../CategorySelector';
import { WorkspaceContactLink } from '@/components/workspace/WorkspaceContactLink';
import { DeleteDialog } from '../ui/delete-dialog';
import { WorkspaceContentCard } from '../workspace/WorkspaceContentCard';



const MIN_MOBILE_WHITEBOARD_HEIGHT = 400;

const WhiteboardCard: React.FC<WhiteboardCardProps> = ({
  whiteboard,
  onUpdate,
  onDelete,
  onShare,
  existingCategories,
  isCollapsed,
  onToggleCollapsed,
  updateCategory
}) => {
  const categoryColor = existingCategories.find(c => c.name === whiteboard.category)?.color_value;
  const whiteboardDisplayColor = whiteboard.color_value || categoryColor || defaultCardAccent(); // Default to blue if no color is set

  const coarsePointer = useCoarsePointer();
  const canShare = useLaunch().has('sharing') || Boolean(whiteboard.is_public);
  const [scaledCanvasHeight, setScaledCanvasHeight] = useState<number | undefined>(undefined);

  // State for delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  // Color preview state for ColorPicker
  const [currentColorPreview, setCurrentColorPreview] = useState(whiteboard.color_value || defaultCardAccent());

  // Toast for error notifications
  const { toast } = useToast();

  const whiteboardContainerRef = useRef<HTMLDivElement>(null);
  // Scale-to-fit and touch panning engage when the host is narrower than the
  // board or the pointer is a finger — never on the viewport width alone.
  const { width: hostWidth } = useElementSize(whiteboardContainerRef);
  const isMobile = coarsePointer || (hostWidth > 0 && hostWidth < (whiteboard.canvas_width || 620));

  // Sync color preview when whiteboard color changes externally
  useEffect(() => {
    setCurrentColorPreview(whiteboard.color_value || defaultCardAccent());
  }, [whiteboard.color_value]);

  

  const {
    // Title for display
    whiteboardTitle,
    
    // Collapsible
    isCollapsibleOpen, setIsCollapsibleOpen,
    
    // Title editing
    isEditing, setIsEditing, editTitle, setEditTitle, handleEditTitle,
    
    // Whiteboard operations
    handleDeleteWhiteboard,

    // Color
    handleSaveWhiteboardColor,
    isSavingColor,
    
    // Category editing
    isEditingCategory, setIsEditingCategory,
    showNewCategoryInput, setShowNewCategoryInput,
    newCategory, setNewCategory, 
    isSavingCategory,
    handleEditCategory, handleAddCustomCategory, handleUpdateCategoryColor,
    
    // Canvas
    handleCanvasChange,
    handleCanvasSave,
    
    // Refs
    titleEditRef
  } = useWhiteboardCardLogic({ whiteboard, onUpdate, onDelete, isCollapsed, onToggleCollapsed, updateCategory });

  // Handle sharing
  const { archive } = useWorkspaceArchive();
  const handleShareWhiteboard = () => {
    onShare(whiteboard.id);
  };

  // Handle delete confirmation
  const handleDeleteConfirmation = () => {
    setShowDeleteModal(true);
  };

  // Handle actual delete
  const handleConfirmDelete = async () => {
    try {
      await onDelete(whiteboard.id);
      return true;
    } catch (error) {
      return false;
    }
  };

  return (
    <CardAccentProvider color={whiteboardDisplayColor}>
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
      }}
      className="w-full"
      style={{ '--whiteboard-color': whiteboardDisplayColor, '--card-accent': whiteboardDisplayColor, '--card-accent-contrast': contrastTextFor(whiteboardDisplayColor) } as React.CSSProperties}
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
                    color={whiteboardDisplayColor}
                    onChange={(newColor) => {
                      setCurrentColorPreview(newColor);
                    }}
                    onSave={async (finalColor) => { 
                      // Only save if color actually changed from original whiteboard color
                      if (finalColor !== (whiteboard.color_value || defaultCardAccent())) {
                        try {
                          await handleSaveWhiteboardColor(finalColor);
                        } catch (error) {
                          toast({
                            title: 'Error',
                            description: 'Could not save color. Reverting preview.',
                            variant: 'destructive',
                          });
                          setCurrentColorPreview(whiteboard.color_value || defaultCardAccent()); // Revert preview on save error
                        }
                      }
                    }}
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 p-0 rounded-full flex items-center justify-center relative"
                      aria-label="Change whiteboard color"
                      disabled={isSavingColor}
                    >
                      <span
                        className="inline-block w-3 h-3 rounded-full border border-border transition-colors duration-150"
                        style={{ backgroundColor: whiteboardDisplayColor }}
                      />
                      {isSavingColor && (
                        <div className="absolute inset-0 flex items-center justify-center bg-background/50 rounded-full">
                          <Spinner size="xs" variant="current" />
                        </div>
                      )}
                    </Button>
                  </ColorPicker>
                  <Palette className="h-4 w-4" style={{ color: 'var(--whiteboard-color)' }} />
                  <CardTitle 
                    data-whiteboard-title
                    className="text-lg font-medium cursor-pointer font-raleway"
                    onClick={() => setIsEditing(true)}
                  >
                    {whiteboardTitle}
                  </CardTitle>
                </div>
                <div className="flex">
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label="Toggle whiteboard details">
                      <ChevronDown className={cn(
                        "h-4 w-4 transition-transform",
                        isCollapsibleOpen ? "" : "transform rotate-180"
                      )}/>
                    </Button>
                  </CollapsibleTrigger>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" className="h-8 w-8 p-0" aria-label="Whiteboard actions">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setIsEditing(true)} className="group/menu font-raleway">
                        <Edit3 className="mr-2 h-4 w-4" />
                        Edit Title
                      </DropdownMenuItem>
                      {canShare && (
                        <DropdownMenuItem onClick={handleShareWhiteboard} className="group/menu font-raleway">
                          <Share2 className="mr-2 h-4 w-4" />
                          Share
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => void archive('whiteboard', whiteboard.id)} className="group/menu font-raleway">
                        <Archive className="mr-2 h-4 w-4" />
                        Archive
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={handleDeleteConfirmation} className="text-destructive focus:text-destructive">
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete Whiteboard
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
          currentCategory={whiteboard.category || ''}
          categoryColor={categoryColor}
          itemColor={whiteboard.color_value}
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
          contactId={whiteboard.contact_id}
          contactName={whiteboard.contact_name}
          onChange={(contactId, contactName) =>
            onUpdate(whiteboard.id, { contact_id: contactId, contact_name: contactName })
          }
        />
        </div>

        <CollapsibleContent className="flex-1">
          <div 
            className="rounded-lg mx-6 mb-6 flex-1 flex flex-col relative" 
            style={{ 
              backgroundColor: '#ffffff',
              border: `2px solid ${whiteboardDisplayColor} !important`,
              borderColor: `${whiteboardDisplayColor} !important`,
              height: isMobile && scaledCanvasHeight !== undefined ? `${Math.max(MIN_MOBILE_WHITEBOARD_HEIGHT, scaledCanvasHeight - 120)}px` : `${Math.max(530, (whiteboard.canvas_height || 620) - 120)}px`
            }}
            ref={whiteboardContainerRef}
          >
            <WhiteboardCanvas
              whiteboard={whiteboard}
              onCanvasChange={handleCanvasChange}
              onSave={handleCanvasSave}
              whiteboardColor={whiteboardDisplayColor}
              isMobile={isMobile}
              onScaledHeightChange={setScaledCanvasHeight}
              updatedAt={whiteboard.updated_at}
              aiEnabled={true} // Placeholder for now, assuming AI is enabled for whiteboards
            />
            
            
          </div>
        </CollapsibleContent>
      </WorkspaceContentCard>

      {/* Delete confirmation modal */}
      <DeleteDialog
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        itemType="whiteboard"
        itemTitle={whiteboard.title}
        itemColor={whiteboardDisplayColor}
        onConfirm={handleConfirmDelete}
      />
    </Collapsible>
    </CardAccentProvider>
  );
};

export default WhiteboardCard;
