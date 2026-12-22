import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Menu,
  X,
  FileText,
  Folder,
  Search,
  ChevronRight,
  ChevronDown,
  HelpCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageLayout } from '@/components/layout/PageLayout';
import { ShellBackButton } from '@/components/layout/ShellBackButton';
import { useSafeShellBack } from '@/components/layout/useSafeShellBack';
import { EmptyState } from '@/components/feedback/EmptyState';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/ui/skeleton';
import {
  docsService,
  DocStructure,
  GETTING_STARTED_PATH,
  formatDocName,
  groupHelpStructure,
  parentPaths,
  findItemByPath,
  helpSectionOffered,
  trimHelpContent,
} from '../services/docsService';
import { PUBLIC_SHELL_WIDTH } from '@/components/layout/PageContainer';
import { cn } from '@/lib/utils';
import { useAuthState } from '@/contexts/AuthContext';
import { useLaunch } from '@/contexts/launch-access';

/** The page already has its h1, so an article's own headings each sit one level below. */
const ARTICLE_HEADINGS = { h1: 'h2', h2: 'h3', h3: 'h4', h4: 'h5' } as const;

const DocsPage: React.FC = () => {
  const { '*': docPath } = useParams<{ '*': string }>();
  const { currentUser } = useAuthState();
  const navigate = useNavigate();
  const navigateBack = useSafeShellBack(currentUser ? '/canvas' : '/home');
  const access = useLaunch();
  // A signed-in workspace reads help for the tools it is offered. Visitors read all of it.
  const scoped = !!currentUser && !access.legacy && !access.loading && !access.error;
  const sectionHidden = scoped && !!docPath && !helpSectionOffered(docPath, access.has);
  const [markdownContent, setMarkdownContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [docStructure, setDocStructure] = useState<DocStructure[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);

  const searching = searchQuery.trim().length > 0;

  const sidebarBg = 'bg-card';
  const textColor = 'text-foreground';
  const mutedTextColor = 'text-muted-foreground';
  const borderColor = 'border-border';
  const hoverBg = 'hover:bg-accent';
  const activeBg = 'bg-theme-tint text-primary dark:text-icon-accent';

  const filterDocStructure = (items: DocStructure[], query: string): DocStructure[] => {
    if (!query.trim()) return items;
    const searchLower = query.toLowerCase();

    const filterItems = (nodes: DocStructure[]): DocStructure[] => {
      const filtered: DocStructure[] = [];
      for (const item of nodes) {
        const nameMatches = formatDocName(item.name).toLowerCase().includes(searchLower);
        const pathMatches = item.path.toLowerCase().includes(searchLower);
        if (item.children) {
          const filteredChildren = filterItems(item.children);
          if (nameMatches || pathMatches || filteredChildren.length > 0) {
            filtered.push({
              ...item,
              children: filteredChildren.length > 0 ? filteredChildren : item.children,
            });
          }
        } else if (nameMatches || pathMatches) {
          filtered.push(item);
        }
      }
      return filtered;
    };

    return filterItems(items);
  };

  const toggleFolder = useCallback((folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  }, []);

  const renderDocTree = (items: DocStructure[], level = 0) => {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const isFolder = item.type === 'folder';
      const isExpanded = searching || expandedFolders.has(item.path);
      const isActive = docPath === item.path;

      if (isFolder) {
        return (
          <div key={item.path}>
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() => toggleFolder(item.path)}
              className={`flex w-full items-center px-3 py-2 rounded-lg text-sm transition-colors duration-150 ${textColor} ${hoverBg}`}
              style={{ paddingLeft: `${level * 16 + 12}px`, fontFamily: '"Raleway", sans-serif' }}
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4 mr-2 flex-shrink-0 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 mr-2 flex-shrink-0 text-muted-foreground" />
              )}
              <Folder className="h-4 w-4 mr-2 flex-shrink-0 text-icon-accent" />
              <span className="truncate font-medium text-left">{formatDocName(item.name)}</span>
            </button>
            {isExpanded && item.children && (
              <div className="mt-0.5">{renderDocTree(item.children, level + 1)}</div>
            )}
          </div>
        );
      }

      return (
        <div key={item.path}>
          <Link
            to={`/help/${item.path}`}
            className={`flex items-center px-3 py-2 rounded-lg text-sm transition-colors duration-150 ${
              isActive ? `${activeBg} shadow-sm` : `${textColor} ${hoverBg}`
            }`}
            style={{ paddingLeft: `${level * 16 + 12}px`, fontFamily: '"Raleway", sans-serif' }}
            onClick={() => setIsSidebarOpen(false)}
          >
            <FileText className="h-4 w-4 mr-2 flex-shrink-0 text-icon-accent" />
            <span className="truncate font-medium">{formatDocName(item.name)}</span>
          </Link>
        </div>
      );
    });
  };

  useEffect(() => {
    if (!docPath || docPath === '/' || sectionHidden) {
      navigate(`/help/${GETTING_STARTED_PATH}`, { replace: true });
    }
  }, [docPath, navigate, sectionHidden]);

  useEffect(() => {
    if (!docPath) return;
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      for (const path of parentPaths(docPath)) next.add(path);
      return next;
    });
  }, [docPath]);

  useEffect(() => {
    if (!docPath || docPath === '/' || sectionHidden) return;

    const fetchDocStructure = async () => {
      try {
        const structure = await docsService.getDocStructure();
        const structureData = Array.isArray(structure) ? structure : [];
        setDocStructure(groupHelpStructure(structureData));
      } catch {
        setDocStructure([]);
      }
    };

    const fetchDocContent = async () => {
      setLoading(true);
      try {
        setError(null);
        const structure = await docsService.getDocStructure();
        const grouped = groupHelpStructure(Array.isArray(structure) ? structure : []);
        const isFolder = findItemByPath(grouped, docPath)?.type === 'folder';
        const content = isFolder
          ? docsService.generateFolderContent(docPath, grouped)
          : await docsService.getDocContent(docPath);
        setMarkdownContent(content);
      } catch {
        setError("We couldn't load this help article. Try again.");
        setMarkdownContent('');
      } finally {
        setLoading(false);
      }
    };

    fetchDocStructure();
    fetchDocContent();
  }, [docPath, loadAttempt, sectionHidden]);

  useEffect(() => {
    if (isSidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isSidebarOpen]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const activeElement = document.activeElement;
        if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')) {
          return;
        }
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const backButton = (
    <ShellBackButton
      label={currentUser ? 'Back to previous page' : 'Back to Itemize home'}
      onClick={navigateBack}
    />
  );

  const offeredDocs = scoped
    ? docStructure.filter((item) => helpSectionOffered(item.path, access.has))
    : docStructure;
  const filteredDocs = filterDocStructure(offeredDocs, searchQuery);
  const searchResultCount = filteredDocs.reduce((total, item) => {
    const countItems = (items: DocStructure[]): number =>
      items.reduce((sum, node) => sum + 1 + (node.children ? countItems(node.children) : 0), 0);
    return total + countItems([item]);
  }, 0);

  const renderSearchField = (withShortcutRef = false) => (
    <div>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          ref={withShortcutRef ? searchInputRef : undefined}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search help... (Press /)"
          className={`w-full pl-10 pr-4 py-2 rounded-lg border ${borderColor} bg-background text-foreground placeholder:text-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent transition-colors`}
        />
        {searchQuery && (
          <Button
            variant="ghost"
            size="iconCompact"
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          >
            <X className="w-4 h-4" />
          </Button>
        )}
      </div>
      {searchQuery && (
        <div className={`mt-2 text-xs ${mutedTextColor}`}>
          {searchResultCount === 0
            ? 'No results found'
            : `${searchResultCount} result${searchResultCount === 1 ? '' : 's'} found`}
        </div>
      )}
    </div>
  );

  const renderTree = () =>
    loading && docStructure.length === 0 ? (
      <p className={`text-sm text-center py-4 ${mutedTextColor}`}>Loading structure...</p>
    ) : filteredDocs.length === 0 && searchQuery ? (
      <EmptyState
        icon={Search}
        kind="results"
        title={`No results for "${searchQuery}"`}
        size="compact"
        actionLabel="Clear search"
        onAction={() => setSearchQuery('')}
      />
    ) : (
      <div className="space-y-0.5">{renderDocTree(filteredDocs)}</div>
    );

  const docsNav = (
    <nav aria-label="Help topics" className={`hidden md:flex flex-col w-72 lg:w-80 shrink-0 max-h-[calc(100vh-12rem)] overflow-hidden ${sidebarBg} border ${borderColor} rounded-lg`}>
      <div className="p-4 border-b border-border">{renderSearchField(true)}</div>
      <div className="flex-1 overflow-y-auto p-4 pt-2">{renderTree()}</div>
    </nav>
  );

  const article = error ? (
    <ErrorState
      kind="section"
      title="Unable to load help content"
      description={error}
      onAction={() => setLoadAttempt((current) => current + 1)}
    />
  ) : loading && !markdownContent ? (
    <div className="space-y-3 p-2">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-5/6" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  ) : (
    <div
      className="prose prose-lg max-w-none dark:prose-invert px-4 sm:px-6 py-4
        prose-headings:text-foreground prose-headings:font-bold
        prose-h2:text-4xl prose-h2:mt-0 prose-h2:mb-4
        prose-h3:text-2xl prose-h3:mt-8 prose-h3:mb-4
        prose-h4:text-xl prose-h4:mt-6 prose-h4:mb-3
        prose-p:text-muted-foreground prose-p:leading-relaxed prose-p:my-4
        prose-a:text-icon-accent prose-a:no-underline hover:prose-a:underline
        prose-strong:text-foreground prose-strong:font-semibold
        prose-code:text-icon-accent prose-code:bg-secondary prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-sm prose-code:before:content-none prose-code:after:content-none
        prose-pre:bg-secondary prose-pre:border prose-pre:border-border prose-pre:text-foreground
        prose-blockquote:border-l-blue-600 prose-blockquote:border-l-4 prose-blockquote:text-muted-foreground prose-blockquote:italic
        prose-ul:text-muted-foreground prose-ul:my-4
        prose-ol:text-muted-foreground prose-ol:my-4
        prose-li:my-1
        prose-table:text-muted-foreground
        prose-th:bg-secondary prose-th:text-foreground prose-th:font-semibold
        prose-td:border-border
        prose-hr:border-border prose-hr:my-8"
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={ARTICLE_HEADINGS}>
        {scoped ? trimHelpContent(markdownContent, access.has) : markdownContent}
      </ReactMarkdown>
    </div>
  );

  return (
    <>
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-20 md:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}
      <div
        className={`w-80 ${sidebarBg} fixed inset-y-0 left-0 transform transition-transform duration-300 ease-in-out md:hidden z-30 border-r ${borderColor} flex flex-col ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="p-4 border-b border-border">{renderSearchField()}</div>
        <div className="flex-1 overflow-y-auto p-4 pt-2">{renderTree()}</div>
      </div>

      <PageLayout
        title="HELP"
        icon={<HelpCircle className="h-5 w-5 text-icon-accent flex-shrink-0" />}
        leading={backButton}
        frame="split"
        nav={docsNav}
        headerTools={{
          secondaryAction: (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="md:hidden"
              aria-label="Open help menu"
              onClick={() => setIsSidebarOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>
          ),
        }}
        className={cn('flex-1', !currentUser && PUBLIC_SHELL_WIDTH)}
      >
        {article}
      </PageLayout>
    </>
  );
};

export default DocsPage;
