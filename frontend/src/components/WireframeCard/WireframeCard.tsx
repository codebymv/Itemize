/**
 * WireframeCard Component
 * Card wrapper for React Flow based wireframe diagrams
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useLaunch } from '@/contexts/launch-access';
import { CardAccentProvider, contrastTextFor, defaultCardAccent } from '@/lib/cardAccent';
import { CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChevronDown, MoreVertical, Edit3, Trash2, X, Check, GitBranch, Share2, Archive } from 'lucide-react';
import { useWorkspaceArchive } from '@/hooks/useWorkspaceArchive';
import { cn } from "@/lib/utils";
import { ColorPicker } from '@/components/ui/color-picker';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/hooks/use-toast';
import { useWireframeCardLogic } from '@/hooks/useWireframeCardLogic';
import { WireframeCardProps } from '@/types';
import WireframeCanvas from './WireframeCanvas';
import { CategorySelector } from '../CategorySelector';
import { WorkspaceContactLink } from '@/components/workspace/WorkspaceContactLink';
import { DeleteDialog } from '../ui/delete-dialog';
import { WorkspaceContentCard } from '../workspace/WorkspaceContentCard';

const WireframeCard: React.FC<WireframeCardProps> = ({
  wireframe,
  onUpdate,
  onDelete,
  onShare,
  existingCategories,
  isCollapsed,
  onToggleCollapsed,
  updateCategory
}) => {
  const categoryColor = existingCategories.find(c => c.name === wireframe.category)?.color_value;
  const wireframeDisplayColor = wireframe.color_value || categoryColor || defaultCardAccent();

  // State for delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const canShare = useLaunch().has('sharing') || Boolean(wireframe.is_public);

  // Color preview state for ColorPicker
  const [currentColorPreview, setCurrentColorPreview] = useState(wireframe.color_value || defaultCardAccent());

  // Toast for error notifications
  const { toast } = useToast();

  // Sync color preview when wireframe color changes externally
  useEffect(() => {
    setCurrentColorPreview(wireframe.color_value || defaultCardAccent());
  }, [wireframe.color_value]);

  const {
    wireframeTitle,
    isCollapsibleOpen, setIsCollapsibleOpen,
    isEditing, setIsEditing, editTitle, setEditTitle, handleEditTitle,
    handleDeleteWireframe,
    handleSaveWireframeColor,
    isSavingColor,
    isEditingCategory, setIsEditingCategory,
    showNewCategoryInput, setShowNewCategoryInput,
    newCategory, setNewCategory, 
    isSavingCategory,
    handleEditCategory, handleAddCustomCategory, handleUpdateCategoryColor,
    handleFlowDataSave,
    titleEditRef
  } = useWireframeCardLogic({ wireframe, onUpdate, onDelete, isCollapsed, onToggleCollapsed, updateCategory });

  // Handle sharing
  const { archive } = useWorkspaceArchive();
  const handleShareWireframe = () => {
    onShare(wireframe.id);
  };

  // Handle delete confirmation
  const handleDeleteConfirmation = () => {
    setShowDeleteModal(true);
  };

  // Handle actual delete
  const handleConfirmDelete = async () => {
    try {
      await onDelete(wireframe.id);
      return true;
    } catch (error) {
      return false;
    }
  };

  const parsedFlowData = useMemo(() => {
    if (typeof wireframe.flow_data === 'string') {
      try {
        return JSON.parse(wireframe.flow_data);
      } catch {
        return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
      }
    }
    return wireframe.flow_data || { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }, [wireframe.flow_data]);

  return (
    <CardAccentProvider color={wireframeDisplayColor}>
    <Collapsible
      open={isCollapsibleOpen}
      onOpenChange={(open) => {
        if (onToggleCollapsed && isCollapsed !== undefined) {
          const currentlyOpen = !isCollapsed;
          if (currentlyOpen !== open) {
            onToggleCollapsed();
          }
        } else {
          setIsCollapsibleOpen(open);
        }
      }}
      className="w-full h-full flex flex-col"
      style={{ '--wireframe-color': wireframeDisplayColor, '--card-accent': wireframeDisplayColor, '--card-accent-contrast': contrastTextFor(wireframeDisplayColor) } as React.CSSProperties}
    >
      <WorkspaceContentCard className="@container h-full flex flex-col">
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
                    color={wireframeDisplayColor}
                    onChange={(newColor) => {
                      setCurrentColorPreview(newColor);
                    }}
                    onSave={async (finalColor) => { 
                      if (finalColor !== (wireframe.color_value || defaultCardAccent())) {
                        try {
                          await handleSaveWireframeColor(finalColor);
                        } catch (error) {
                          toast({
                            title: 'Error',
                            description: 'Could not save color. Reverting preview.',
                            variant: 'destructive',
                          });
                          setCurrentColorPreview(wireframe.color_value || defaultCardAccent());
                        }
                      }
                    }}
                  >
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 p-0 rounded-full flex items-center justify-center relative"
                      aria-label="Change wireframe color"
                      disabled={isSavingColor}
                    >
                      <span
                        className="inline-block w-3 h-3 rounded-full border border-border transition-colors duration-150"
                        style={{ backgroundColor: wireframeDisplayColor }}
                      />
                      {isSavingColor && (
                        <div className="absolute inset-0 flex items-center justify-center bg-background/50 rounded-full">
                          <Spinner size="xs" variant="current" />
                        </div>
                      )}
                    </Button>
                  </ColorPicker>
                  <GitBranch className="h-4 w-4" style={{ color: wireframeDisplayColor }} />
                  <CardTitle 
                    data-wireframe-title
                    className="text-lg font-medium cursor-pointer"
                    onClick={() => setIsEditing(true)}
                  >
                    {wireframeTitle}
                  </CardTitle>
                </div>
                <div className="flex">
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label="Toggle wireframe details">
                      <ChevronDown className={cn(
                        "h-4 w-4 transition-transform",
                        isCollapsibleOpen ? "" : "transform rotate-180"
                      )}/>
                    </Button>
                  </CollapsibleTrigger>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" className="h-8 w-8 p-0" aria-label="Wireframe actions">
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setIsEditing(true)} className="group/menu">
                        <Edit3 className="mr-2 h-4 w-4" />
                        Edit Title
                      </DropdownMenuItem>
                      {canShare && (
                        <DropdownMenuItem onClick={handleShareWireframe} className="group/menu font-raleway">
                          <Share2 className="mr-2 h-4 w-4" />
                          Share
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onClick={() => void archive('wireframe', wireframe.id)} className="group/menu font-raleway">
                        <Archive className="mr-2 h-4 w-4" />
                        Archive
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={handleDeleteConfirmation} className="text-destructive focus:text-destructive">
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete Wireframe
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
          currentCategory={wireframe.category || ''}
          categoryColor={categoryColor}
          itemColor={wireframe.color_value}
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
          contactId={wireframe.contact_id}
          contactName={wireframe.contact_name}
          onChange={(contactId, contactName) =>
            onUpdate(wireframe.id, { contact_id: contactId, contact_name: contactName })
          }
        />
        </div>

        <CollapsibleContent className="flex-1 flex flex-col min-h-0">
          <div
            className="relative mx-3 mb-6 flex min-h-[300px] flex-1 flex-col overflow-hidden rounded-lg sm:mx-6 @[40rem]:min-h-[400px]"
            style={{
              border: `2px solid ${wireframeDisplayColor}`,
            }}
          >
            <WireframeCanvas
              flowData={parsedFlowData}
              onFlowDataChange={handleFlowDataSave}
              readOnly={false}
            />
          </div>
        </CollapsibleContent>
      </WorkspaceContentCard>

      {/* Delete confirmation modal */}
      <DeleteDialog
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        itemType="wireframe"
        itemTitle={wireframe.title}
        itemColor={wireframeDisplayColor}
        onConfirm={handleConfirmDelete}
      />
    </Collapsible>
    </CardAccentProvider>
  );
};

export default WireframeCard;
