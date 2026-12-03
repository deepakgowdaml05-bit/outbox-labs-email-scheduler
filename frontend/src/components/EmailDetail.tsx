import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type { EmailDetailResponse } from '../types';
import { formatBytes, formatDetailTimestamp } from '../utils/date';
import { setSafeElementHtml } from '../utils/sanitize';

interface EmailDetailProps {
  detail: EmailDetailResponse | null;
  loading: boolean;
  actionLoading: boolean;
  onBack: () => void;
  onToggleStar: (id: string, nextStarred: boolean) => void;
  onCancelJob: (id: string) => void;
  onRetryJob: (id: string) => void;
}

export function EmailDetail({
  detail,
  loading,
  actionLoading,
  onBack,
  onToggleStar,
  onCancelJob,
  onRetryJob,
}: EmailDetailProps) {
  const bodyContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (bodyContainerRef.current && detail?.email) {
      setSafeElementHtml(bodyContainerRef.current, detail.email.bodyHtml);
    }
  }, [detail]);

  if (loading || !detail) {
    return (
      <section className="flex-1 flex flex-col items-center justify-center bg-white text-slate-400 gap-2 p-8">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
        <span className="text-sm">Loading message details…</span>
      </section>
    );
  }

  const { email, events, retryInfo } = detail;
  const senderInitials = email.fromName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  return (
    <section className="flex-1 flex flex-col min-w-0 bg-white overflow-y-auto">
      {/* Top Toolbar */}
      <header className="border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-4 sticky top-0 bg-white/95 backdrop-blur-xs z-10">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to email list"
            className="p-2 rounded-lg hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-lg font-bold text-slate-900 truncate">{email.subject}</h1>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
              email.status === 'sent'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : email.status === 'failed'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : email.status === 'cancelled'
                    ? 'bg-slate-100 text-slate-600 border-slate-200'
                    : 'bg-orange-50 text-orange-700 border-orange-200'
            }`}
          >
            {email.status.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            aria-label={email.isStarred ? 'Unstar email' : 'Star email'}
            aria-pressed={email.isStarred}
            onClick={() => onToggleStar(email.id, !email.isStarred)}
            className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            <Star
              className={`w-4 h-4 ${
                email.isStarred ? 'fill-amber-400 text-amber-400' : 'text-slate-400'
              }`}
            />
          </button>

          {retryInfo.canRetry && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => onRetryJob(email.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00A651] hover:bg-[#008f45] text-white text-xs font-semibold px-3 py-2 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry Now</span>
            </button>
          )}

          {retryInfo.canCancel && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => onCancelJob(email.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold px-3 py-2 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Cancel Scheduled</span>
            </button>
          )}
        </div>
      </header>

      <div className="max-w-4xl w-full mx-auto px-6 py-6 space-y-6">
        {/* Sender / Recipient Metadata */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-[#00A651] text-white font-bold text-sm flex items-center justify-center shrink-0">
              {senderInitials || 'OB'}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">{email.fromName}</span>
                <span className="text-xs text-slate-500">&lt;{email.fromEmail}&gt;</span>
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                to{' '}
                <span className="text-slate-700 font-medium">
                  {email.toName ? `${email.toName} <${email.toEmail}>` : email.toEmail}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <span className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                  Delay: {email.delayBetweenEmailsSec}s
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                  Hourly Limit: {email.hourlyLimit > 0 ? `${email.hourlyLimit}/hr` : 'Unlimited'}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                  Attempts: {email.attempts}/{email.maxAttempts}
                </span>
                {email.bullmqJobId && (
                  <span className="inline-flex items-center gap-1 text-[11px] bg-slate-100 text-slate-500 px-2 py-0.5 rounded font-mono">
                    Job: {email.bullmqJobId}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="text-right text-xs text-slate-500">
            <div className="flex items-center justify-end gap-1 font-medium text-slate-700">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>
                {email.sentAtUtc
                  ? `Sent ${formatDetailTimestamp(email.sentAtUtc)}`
                  : `Scheduled ${formatDetailTimestamp(email.scheduledForUtc)}`}
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
              UTC: {email.sentAtUtc ?? email.scheduledForUtc}
            </div>
          </div>
        </div>

        {/* Ethereal Preview URL Banner */}
        {email.previewUrl && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-emerald-900">
                Ethereal SMTP Delivery Captured
              </div>
              {email.messageId && (
                <div className="text-[11px] text-emerald-700 font-mono truncate mt-0.5">
                  Message-ID: {email.messageId}
                </div>
              )}
            </div>
            <a
              href={email.previewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#00A651] hover:bg-[#008f45] text-white text-xs font-semibold px-3.5 py-2 transition-colors shrink-0"
            >
              <span>Open Ethereal Preview</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* Error Banner */}
        {email.lastError && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex items-start gap-3">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div className="text-xs text-red-800">
              <div className="font-semibold mb-0.5">Delivery Error</div>
              <div className="font-mono break-all">{email.lastError}</div>
            </div>
          </div>
        )}

        {/* Sanitized Formatted Body */}
        <article className="rounded-xl border border-slate-200 bg-white p-6">
          <div
            ref={bodyContainerRef}
            className="prose prose-sm max-w-none text-slate-800 leading-relaxed [&_a]:text-emerald-700 [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:text-slate-600"
          />
        </article>

        {/* Attachments Section */}
        {email.attachments.length > 0 && (
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Attachments ({email.attachments.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {email.attachments.map((att, idx) => {
                const isImage = att.contentType.startsWith('image/') && Boolean(att.contentBase64);
                const dataUrl = att.contentBase64
                  ? `data:${att.contentType};base64,${att.contentBase64}`
                  : null;

                return (
                  <div
                    key={`${att.filename}-${idx}`}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex items-center gap-3"
                  >
                    {isImage && dataUrl ? (
                      <img
                        src={dataUrl}
                        alt={att.filename}
                        className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-800 truncate">
                        {att.filename}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatBytes(att.size)} · {att.contentType}
                      </div>
                    </div>
                    {dataUrl && (
                      <a
                        href={dataUrl}
                        download={att.filename}
                        aria-label={`Download ${att.filename}`}
                        className="p-2 rounded-lg hover:bg-white text-slate-500 hover:text-slate-800"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Job Status History / Audit Trail */}
        {events.length > 0 && (
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              BullMQ Delivery Timeline
            </h2>
            <ol className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-slate-50/40">
              {events.map((ev) => (
                <li key={ev.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <span className="inline-block font-semibold uppercase tracking-wide text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700 mr-2">
                      {ev.status}
                    </span>
                    <span className="text-slate-700">{ev.message}</span>
                  </div>
                  <span className="text-[11px] text-slate-400 shrink-0 whitespace-nowrap">
                    {formatDetailTimestamp(ev.createdAt)}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
