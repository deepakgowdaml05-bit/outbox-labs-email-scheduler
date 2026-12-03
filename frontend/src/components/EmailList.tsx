import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Filter,
  Loader2,
  Paperclip,
  RefreshCw,
  Search,
  Star,
} from 'lucide-react';
import type { EmailItem } from '../types';
import { formatRowTimestamp } from '../utils/date';
import type { NavTab } from './Sidebar';

export type StatusFilter = 'all' | 'scheduled' | 'processing' | 'retrying' | 'sent' | 'failed';

interface EmailListProps {
  activeTab: NavTab;
  items: EmailItem[];
  loading: boolean;
  searchQuery: string;
  statusFilter: StatusFilter;
  page: number;
  totalPages: number;
  total: number;
  onSearchChange: (q: string) => void;
  onStatusFilterChange: (filter: StatusFilter) => void;
  onRefresh: () => void;
  onSelectEmail: (id: string) => void;
  onToggleStar: (id: string, nextStarred: boolean) => void;
  onPageChange: (page: number) => void;
  onOpenCompose: () => void;
}

export function EmailList({
  activeTab,
  items,
  loading,
  searchQuery,
  statusFilter,
  page,
  totalPages,
  total,
  onSearchChange,
  onStatusFilterChange,
  onRefresh,
  onSelectEmail,
  onToggleStar,
  onPageChange,
  onOpenCompose,
}: EmailListProps) {
  function renderStatusBadge(email: EmailItem) {
    switch (email.status) {
      case 'scheduled':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 border border-orange-200 text-orange-700 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
            <Clock className="w-3 h-3 shrink-0" />
            <span>{formatRowTimestamp(email.scheduledForUtc)}</span>
          </span>
        );
      case 'processing':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 text-sky-700 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span>Sending…</span>
          </span>
        );
      case 'retrying':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span>
              Retrying ({email.attempts}/{email.maxAttempts})
            </span>
          </span>
        );
      case 'sent':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 text-slate-700 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
            <span>Sent</span>
          </span>
        );
      case 'failed':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 text-red-700 px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span>Failed</span>
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center rounded-full bg-slate-100 text-slate-600 px-2.5 py-0.5 text-[11px] font-medium">
            {email.status}
          </span>
        );
    }
  }

  return (
    <section className="flex-1 flex flex-col min-w-0 bg-white">
      {/* Top Search + Filter + Refresh Bar */}
      <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center gap-3">
        <search className="flex-1 min-w-[220px]">
          <form
            onSubmit={(e) => e.preventDefault()}
            className="relative flex items-center"
          >
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
            <input
              type="search"
              name="q"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search recipients, subject, or message..."
              aria-label="Search emails"
              className="w-full rounded-full bg-[#F5F6F8] border border-transparent focus:border-slate-300 focus:bg-white pl-9 pr-4 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none transition-colors"
            />
          </form>
        </search>

        <div className="flex items-center gap-2">
          <div className="relative flex items-center">
            <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
            <select
              aria-label="Filter by job status"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as StatusFilter)}
              className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer"
            >
              <option value="all">Status: Tab default</option>
              <option value="scheduled">Scheduled only</option>
              <option value="processing">Processing</option>
              <option value="retrying">Retrying</option>
              <option value="sent">Sent</option>
              <option value="failed">Failed</option>
            </select>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh email list"
            title="Refresh"
            className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Email Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {loading && items.length === 0 ? (
          <div className="py-20 flex flex-col items-center justify-center text-slate-400 gap-2">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            <span className="text-sm">Loading emails…</span>
          </div>
        ) : items.length === 0 ? (
          <div className="py-20 px-6 flex flex-col items-center justify-center text-center">
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mb-3 text-slate-400">
              <Clock className="w-5 h-5" />
            </div>
            <h2 className="text-base font-semibold text-slate-800 mb-1">
              No {activeTab === 'starred' ? 'starred' : activeTab} emails yet
            </h2>
            <p className="text-sm text-slate-500 max-w-sm mb-4">
              {searchQuery
                ? 'Try clearing your search or status filter.'
                : 'Compose a new email or upload a recipient list to schedule jobs with BullMQ + Ethereal.'}
            </p>
            <button
              type="button"
              onClick={onOpenCompose}
              className="rounded-full bg-[#00A651] hover:bg-[#008f45] text-white text-xs font-semibold px-4 py-2 transition-colors cursor-pointer"
            >
              Compose New Email
            </button>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              onClick={() => onSelectEmail(item.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectEmail(item.id);
                }
              }}
              className="group flex items-center gap-3 px-5 py-3.5 hover:bg-slate-50/90 transition-colors cursor-pointer text-left"
            >
              {/* Recipient column */}
              <div className="w-44 sm:w-52 shrink-0 truncate text-xs font-semibold text-slate-800">
                To: {item.toName || item.toEmail}
              </div>

              {/* Status badge */}
              <div className="shrink-0">{renderStatusBadge(item)}</div>

              {/* Subject + Snippet */}
              <div className="flex-1 min-w-0 truncate text-sm">
                <span className="font-semibold text-slate-900">{item.subject}</span>
                {item.snippet && (
                  <span className="text-slate-500 font-normal"> — {item.snippet}</span>
                )}
              </div>

              {/* Attachment indicator */}
              {item.attachments.length > 0 && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 shrink-0"
                  title={`${item.attachments.length} attachment(s)`}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{item.attachments.length}</span>
                </span>
              )}

              {/* Star button */}
              <button
                type="button"
                aria-label={item.isStarred ? 'Unstar email' : 'Star email'}
                aria-pressed={item.isStarred}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStar(item.id, !item.isStarred);
                }}
                className="p-1.5 rounded-full hover:bg-slate-200/70 transition-colors shrink-0 cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    item.isStarred
                      ? 'fill-amber-400 text-amber-400'
                      : 'text-slate-300 group-hover:text-slate-400'
                  }`}
                />
              </button>
            </div>
          ))
        )}
      </div>

      {/* Pagination Footer */}
      {total > 0 && (
        <footer className="border-t border-slate-200 px-5 py-2.5 flex items-center justify-between text-xs text-slate-500 bg-slate-50/50">
          <span>
            Showing page {page} of {totalPages} ({total} total)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </footer>
      )}
    </section>
  );
}
