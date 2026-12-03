import { useCallback, useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  cancelScheduledEmail,
  fetchCurrentUser,
  fetchEmailDetail,
  fetchEmails,
  getStoredToken,
  logoutSession,
  retryEmail,
  setStoredToken,
  switchSenderProfile,
  toggleEmailStar,
} from './api';
import { ComposeModal } from './components/ComposeModal';
import { EmailDetail } from './components/EmailDetail';
import { EmailList, type StatusFilter } from './components/EmailList';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar, type NavTab } from './components/Sidebar';
import type { EmailDetailResponse, EmailItem, StatusCounts, User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('scheduled');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<EmailItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [counts, setCounts] = useState<StatusCounts>({
    scheduled: 0,
    sent: 0,
    failed: 0,
    starred: 0,
  });
  const [listLoading, setListLoading] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EmailDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailActionLoading, setDetailActionLoading] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashToken = hashParams.get('token');
    if (hashToken) {
      setStoredToken(hashToken);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    const searchParams = new URLSearchParams(window.location.search);
    const oauthErr = searchParams.get('auth_error');
    if (oauthErr) {
      const errorMessages: Record<string, string> = {
        google_not_configured:
          'Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env and restart the API.',
        access_denied: 'Google sign-in was cancelled.',
        invalid_oauth_state: 'Google OAuth session expired. Please try again.',
        google_unverified_email: 'Your Google account email is not verified.',
      };
      setAuthError(errorMessages[oauthErr] ?? `Google sign-in failed (${oauthErr}).`);
      searchParams.delete('auth_error');
      const nextSearch = searchParams.toString();
      window.history.replaceState(
        null,
        '',
        window.location.pathname + (nextSearch ? `?${nextSearch}` : '')
      );
    }

    const token = hashToken || getStoredToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }

    fetchCurrentUser()
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null))
      .finally(() => setAuthChecking(false));
  }, []);

  const loadEmails = useCallback(async () => {
    if (!user) return;
    setListLoading(true);
    try {
      const effectiveStatus =
        statusFilter !== 'all'
          ? statusFilter
          : activeTab === 'starred'
            ? 'all'
            : activeTab;

      const res = await fetchEmails({
        status: effectiveStatus,
        q: searchQuery.trim() || undefined,
        starred: activeTab === 'starred',
        page,
        limit: 25,
      });

      setItems(res.items);
      setTotal(res.pagination.total);
      setTotalPages(res.pagination.totalPages);
      setCounts(res.counts);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to fetch emails',
      });
    } finally {
      setListLoading(false);
    }
  }, [user, activeTab, statusFilter, searchQuery, page]);

  useEffect(() => {
    void loadEmails();
  }, [loadEmails]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await fetchEmailDetail(id);
      setDetail(res);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load email details',
      });
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  // Refresh the UI every 4s only while visible emails are actively transitioning
  useEffect(() => {
    if (!user) return;
    const now = Date.now();
    const hasActiveListItems = items.some(
      (item) =>
        item.status === 'processing' ||
        item.status === 'retrying' ||
        (item.status === 'scheduled' && Date.parse(item.scheduledForUtc) <= now + 60_000)
    );
    const hasActiveDetail =
      detail &&
      (detail.email.status === 'processing' ||
        detail.email.status === 'retrying' ||
        (detail.email.status === 'scheduled' &&
          Date.parse(detail.email.scheduledForUtc) <= now + 60_000));

    if (!hasActiveListItems && !hasActiveDetail) return;

    const timer = window.setInterval(() => {
      void loadEmails();
      if (selectedId) {
        void loadDetail(selectedId);
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, [user, items, detail, selectedId, loadEmails, loadDetail]);

  async function handleToggleStar(id: string, nextStarred: boolean) {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isStarred: nextStarred } : item))
    );
    if (detail?.email.id === id) {
      setDetail((prev) =>
        prev ? { ...prev, email: { ...prev.email, isStarred: nextStarred } } : prev
      );
    }

    try {
      const res = await toggleEmailStar(id, nextStarred);
      setCounts(res.counts);
      if (activeTab === 'starred' && !nextStarred) {
        void loadEmails();
      }
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to update star',
      });
      void loadEmails();
    }
  }

  async function handleCancelJob(id: string) {
    setDetailActionLoading(true);
    try {
      await cancelScheduledEmail(id);
      setBanner({ type: 'success', text: 'Scheduled email job cancelled and removed from queue.' });
      setSelectedId(null);
      await loadEmails();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel job',
      });
    } finally {
      setDetailActionLoading(false);
    }
  }

  async function handleRetryJob(id: string) {
    setDetailActionLoading(true);
    try {
      await retryEmail(id);
      setBanner({ type: 'success', text: 'Email re-queued in BullMQ for immediate delivery.' });
      await Promise.all([loadDetail(id), loadEmails()]);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to retry job',
      });
    } finally {
      setDetailActionLoading(false);
    }
  }

  async function handleSwitchIdentity(name: string, email: string) {
    try {
      const res = await switchSenderProfile(name, email);
      setStoredToken(res.token);
      setUser(res.user);
      setBanner({ type: 'success', text: `Switched active sender to ${res.user.name} (${res.user.email})` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to switch identity',
      });
    }
  }

  async function handleLogout() {
    await logoutSession().catch(() => setStoredToken(null));
    setUser(null);
    setSelectedId(null);
  }

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
        <span className="text-sm">Restoring session…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        initialError={authError}
        onLoginSuccess={(loggedInUser) => {
          setAuthError(null);
          setUser(loggedInUser);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-white">
      <Sidebar
        user={user}
        activeTab={activeTab}
        counts={counts}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          setStatusFilter('all');
          setPage(1);
          setSelectedId(null);
        }}
        onOpenCompose={() => setComposeOpen(true)}
        onSwitchIdentity={handleSwitchIdentity}
        onLogout={handleLogout}
      />

      <main className="flex-1 flex flex-col min-w-0">
        {banner && (
          <div
            role="status"
            className={`px-5 py-2.5 text-xs font-medium flex items-center justify-between gap-2 border-b ${
              banner.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {selectedId ? (
          <EmailDetail
            detail={detail}
            loading={detailLoading}
            actionLoading={detailActionLoading}
            onBack={() => setSelectedId(null)}
            onToggleStar={handleToggleStar}
            onCancelJob={handleCancelJob}
            onRetryJob={handleRetryJob}
          />
        ) : (
          <EmailList
            activeTab={activeTab}
            items={items}
            loading={listLoading}
            searchQuery={searchQuery}
            statusFilter={statusFilter}
            page={page}
            totalPages={totalPages}
            total={total}
            onSearchChange={(q) => {
              setSearchQuery(q);
              setPage(1);
            }}
            onStatusFilterChange={(f) => {
              setStatusFilter(f);
              setPage(1);
            }}
            onRefresh={() => void loadEmails()}
            onSelectEmail={(id) => setSelectedId(id)}
            onToggleStar={handleToggleStar}
            onPageChange={(nextPage) => setPage(nextPage)}
            onOpenCompose={() => setComposeOpen(true)}
          />
        )}
      </main>

      <ComposeModal
        open={composeOpen}
        user={user}
        onClose={() => setComposeOpen(false)}
        onScheduled={({ scheduledCount, counts: updatedCounts }) => {
          setCounts(updatedCounts);
          setActiveTab('scheduled');
          setStatusFilter('all');
          setSelectedId(null);
          setBanner({
            type: 'success',
            text: `Scheduled ${scheduledCount} email job(s) via BullMQ + Redis.`,
          });
          void loadEmails();
        }}
      />
    </div>
  );
}

export default App;
