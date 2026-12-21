import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { CardAccentProvider, contrastTextFor } from '@/lib/cardAccent';
import { CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { useListCardLogic } from '@/hooks/useListCardLogic';
import { ListCardProps, Category } from '@/types';
import { ListCardHeader } from './ListCardHeader';
import { CategorySelector } from '@/components/workspace/CategorySelector';
import { WorkspaceContactLink } from '@/components/workspace/WorkspaceContactLink';
import { useListMentionContext } from '@/hooks/useListMentionContext';
import { useWorkspaceActions } from '@/hooks/useWorkspaceActions';
import { useCardFrames } from '@/hooks/useCardFrames';
import { ListItemRow } from './ListItemRow';
import { ListProgressBar } from './ListProgressBar';
import { ListItemAdd } from './ListItemAdd';
import { DeleteDialog } from '@/components/ui/delete-dialog';
import { WorkspaceContentCard } from '@/components/workspace/WorkspaceContentCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';

const ListCard: React.FC<ListCardProps> = ({
  list,
  onUpdate,
  onDelete,
  onShare,
  existingCategories,
  isCollapsed,
  onToggleCollapsed,
  addCategory,
  updateCategory
}) => {
  // Memoized component to prevent unnecessary re-renders

  // State for delete confirmation modal
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const {
    // Collapsible
    isCollapsibleOpen, setIsCollapsibleOpen,

    // Title editing
    isEditing, setIsEditing, editTitle, setEditTitle, handleEditTitle,

    // List operations
    handleDeleteList,

    // Color
    handleSaveListColor, // New: function to save color
    isSavingColor,       // New: state for color saving status
    
    // Category editing
    isEditingCategory, setIsEditingCategory,
    showNewCategoryInput, setShowNewCategoryInput,
    newCategory, setNewCategory, 
    isSavingCategory,
    handleEditCategory, handleAddCustomCategory, handleUpdateCategoryColor,
    
    // Items
    newItemText, setNewItemText,
    editingItemId, editingItemText, setEditingItemText,
    handleAddItem, toggleItemCompleted, removeItem,
    startEditingItem, handleEditItem,
    
    // AI suggestions
    isLoadingSuggestions, suggestionError,
    handleGetSuggestion, handleAcceptSuggestion,
    currentSuggestion, currentInputSuggestion, aiEnabled, clearSuggestions,
    
    // Refs
    titleEditRef, newItemInputRef
  } = useListCardLogic({ list, onUpdate, onDelete, isCollapsed, onToggleCollapsed, existingCategories, addCategory, updateCategory });
  // Handle sharing
  const handleShareList = useCallback(() => {
    onShare(list.id);
  }, [list.id, onShare]);
  const actions = useWorkspaceActions({ source: 'list', card: list }, { onShare: handleShareList });
  const handleArchiveList = useCallback(() => actions.run('archive'), [actions]);
  const frames = useCardFrames({ source: 'list', card: list });
  const mention = useListMentionContext(list.contact_id, actions, frames);

  // Handle delete confirmation
  const handleDeleteConfirmation = () => {
    setShowDeleteModal(true);
  };

  // Handle actual delete
  const handleConfirmDelete = async () => {
    return await onDelete(list.id);
  };

  // Drag and drop sensors
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Handle drag end event
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      const oldIndex = list.items.findIndex((item) => item.id === active.id);
      const newIndex = list.items.findIndex((item) => item.id === over.id);

      const reorderedItems = arrayMove(list.items, oldIndex, newIndex);
      
      // Update the list with reordered items
      const updatedList = { ...list, items: reorderedItems };
      onUpdate(updatedList);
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

  // Memoize calculations to prevent unnecessary re-renders and flashing
  const { totalItems, completedItems, progress } = useMemo(() => {
    const total = list.items.length;
    const completed = list.items.filter(item => item.completed).length;
    const progressPercent = total > 0 ? (completed / total) * 100 : 0;
    return { totalItems: total, completedItems: completed, progress: progressPercent };
  }, [list.items]);

  const categoryColor = useMemo(() => 
    existingCategories.find(c => c.name === list.type)?.color_value,
    [existingCategories, list.type]
  );
  
  const listDisplayColor = useMemo(() => 
    list.color_value || categoryColor || '#808080',
    [list.color_value, categoryColor]
  );

  // Memoize the items array for SortableContext to prevent unnecessary re-renders during drag operations
  const sortableItemIds = useMemo(() => 
    list.items.map(item => item.id),
    [list.items]
  );

  return (
    <CardAccentProvider color={listDisplayColor}>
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
        }
      }}
      className="w-full"
      style={{ '--list-color': listDisplayColor, '--card-accent': listDisplayColor, '--card-accent-contrast': contrastTextFor(listDisplayColor) } as React.CSSProperties}
    >
      <WorkspaceContentCard>
        <ListCardHeader
          isShared={Boolean(list.is_public)}
          title={list.title}
          listColor={list.color_value} // Use list.color_value
          isEditing={isEditing}
          editTitle={editTitle}
          isCollapsibleOpen={isCollapsibleOpen}
          setEditTitle={setEditTitle}
          setIsEditing={setIsEditing}
          handleEditTitle={handleEditTitle}
          handleDeleteList={handleDeleteConfirmation}
          handleShareList={handleShareList}
          handleArchiveList={handleArchiveList}
          titleEditRef={titleEditRef}
          onColorSave={handleSaveListColor} // New prop
          isSavingColor={isSavingColor}     // New prop
        />

        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-6">
        <CategorySelector
          className="mb-0 px-0"
          currentCategory={list.type}
          categoryColor={categoryColor}
          itemColor={list.color_value}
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
          contactId={list.contact_id}
          contactName={list.contact_name}
          onChange={(contactId, contactName) =>
            onUpdate({ ...list, contact_id: contactId, contact_name: contactName })
          }
        />
        </div>

        <CollapsibleContent>
          <CardContent flush>
            {totalItems > 0 && (
              <ListProgressBar
                progress={progress}
                totalItems={totalItems}
                completedItems={completedItems}
                // color will be handled by CSS variable --list-color
              />
            )}
            
            <div className="px-6 py-2 space-y-0.5">
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={sortableItemIds}
                  strategy={verticalListSortingStrategy}
                >
                  {list.items.map((item) => (
                    <ListItemRow
                      key={item.id}
                      item={item}
                      editingItemId={editingItemId}
                      editingItemText={editingItemText}
                      setEditingItemText={setEditingItemText}
                      toggleItemCompleted={toggleItemCompleted}
                      startEditingItem={startEditingItem}
                      handleEditItem={handleEditItem}
                      removeItem={removeItem}
                      mention={mention}
                      references={list.references}
                    />
                  ))}
                </SortableContext>
              </DndContext>
              {list.items.length === 0 && (
                <EmptyState kind="inline" title="No items yet" className="py-3" />
              )}
            </div>
            
            <ListItemAdd
              newItemText={newItemText}
              setNewItemText={setNewItemText}
              handleAddItem={handleAddItem}
              inputRef={newItemInputRef}
              currentInputSuggestion={currentInputSuggestion}
              currentSuggestion={currentSuggestion}
              handleAcceptSuggestion={handleAcceptSuggestion}
              handleGetSuggestion={handleGetSuggestion}
              aiEnabled={aiEnabled}
              isLoadingSuggestions={isLoadingSuggestions}
              suggestionError={suggestionError}
              dismissSuggestion={clearSuggestions}
              mention={mention}
            />
          </CardContent>
        </CollapsibleContent>
      </WorkspaceContentCard>

      {/* Delete confirmation modal */}
      <DeleteDialog
        open={showDeleteModal}
        onOpenChange={setShowDeleteModal}
        itemType="list"
        itemTitle={list.title}
        itemColor={listDisplayColor}
        onConfirm={handleConfirmDelete}
      />
    </Collapsible>
    </CardAccentProvider>
  );
};

// Export without memo to prevent shallow comparison issues with object references
export default ListCard;
