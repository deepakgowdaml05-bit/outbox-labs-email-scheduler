import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Bold,
  Clock,
  FileText,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Paperclip,
  Quote,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Upload,
  X,
} from 'lucide-react';
import { parseRecipientListFile, scheduleEmails } from '../api';
import type { AttachmentItem, RecipientInput, StatusCounts, User } from '../types';
import { formatBytes, formatRowTimestamp } from '../utils/date';
import { SendLaterPopover } from './SendLaterPopover';

interface ComposeModalProps {
  open: boolean;
  user: User;
  onClose: () => void;
  onScheduled: (info: { scheduledCount: number; counts: StatusCounts }) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export function ComposeModal({ open, user, onClose, onScheduled }: ComposeModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const listFileRef = useRef<HTMLInputElement | null>(null);
  const attachmentFileRef = useRef<HTMLInputElement | null>(null);

  const [fromName, setFromName] = useState(user.name);
  const [fromEmail, setFromEmail] = useState(user.email);
  const [recipients, setRecipients] = useState<RecipientInput[]>([]);
  const [recipientDraft, setRecipientDraft] = useState('');
  const [showAllRecipients, setShowAllRecipients] = useState(false);
  const [subject, setSubject] = useState('');
  const [delayBetweenEmailsSec, setDelayBetweenEmailsSec] = useState('2');
  const [hourlyLimit, setHourlyLimit] = useState('50');
  const [scheduledAtUtc, setScheduledAtUtc] = useState<string | null>(null);
  const [showSendLater, setShowSendLater] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [listNotice, setListNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setFromName(user.name);
    setFromEmail(user.email);
  }, [user]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function resetForm() {
    setRecipients([]);
    setRecipientDraft('');
    setShowAllRecipients(false);
    setSubject('');
    setDelayBetweenEmailsSec('2');
    setHourlyLimit('50');
    setScheduledAtUtc(null);
    setShowSendLater(false);
    setAttachments([]);
    setListNotice(null);
    setError(null);
    if (editorRef.current) {
      editorRef.current.innerHTML = '';
    }
  }

  function handleCloseModal() {
    setShowSendLater(false);
    onClose();
  }

  function addRecipientsFromText(raw: string) {
    const tokens = raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (tokens.length === 0) return;

    const existing = new Set(recipients.map((r) => r.email.toLowerCase()));
    const added: RecipientInput[] = [];
    const invalid: string[] = [];

    for (const token of tokens) {
      const normalized = token.toLowerCase();
      if (!EMAIL_RE.test(normalized)) {
        invalid.push(token);
      } else if (!existing.has(normalized)) {
        existing.add(normalized);
        added.push({ email: normalized });
      }
    }

    if (added.length > 0) {
      setRecipients((prev) => [...prev, ...added]);
    }

    if (invalid.length > 0) {
      setError(`Skipped invalid email(s): ${invalid.join(', ')}`);
    } else {
      setError(null);
    }
    setRecipientDraft('');
  }

  function handleRecipientKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
      if (recipientDraft.trim()) {
        e.preventDefault();
        addRecipientsFromText(recipientDraft);
      }
    } else if (e.key === 'Backspace' && !recipientDraft && recipients.length > 0) {
      setRecipients((prev) => prev.slice(0, -1));
    }
  }

  function handleRecipientPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    if (text && /[\s,;\n]/.test(text)) {
      e.preventDefault();
      addRecipientsFromText(text);
    }
  }

  async function handleListFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    try {
      const parsed = await parseRecipientListFile(file);
      const existing = new Set(recipients.map((r) => r.email.toLowerCase()));
      const uniqueAdded = parsed.recipients.filter((r) => !existing.has(r.email.toLowerCase()));
      setRecipients((prev) => [...prev, ...uniqueAdded]);
      setListNotice(
        `Imported ${uniqueAdded.length} recipient(s) from ${file.name}` +
          (parsed.duplicatesRemoved ? ` · ${parsed.duplicatesRemoved} duplicate(s) skipped` : '') +
          (parsed.invalidEntries.length ? ` · ${parsed.invalidEntries.length} invalid` : '')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse uploaded list');
    }
  }

  async function handleAttachmentChange(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const maxBytes = 3 * 1024 * 1024;
    const loaded: AttachmentItem[] = [];

    for (const file of files) {
      if (file.size > maxBytes) {
        setError(`Attachment "${file.name}" exceeds 3 MB limit.`);
        continue;
      }
      const base64 = await readFileAsBase64(file);
      loaded.push({
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        size: file.size,
        contentBase64: base64,
      });
    }

    if (loaded.length > 0) {
      setAttachments((prev) => [...prev, ...loaded]);
    }
  }

  function execRichCommand(command: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
  }

  function handleInsertLink() {
    const url = window.prompt('Enter URL (https://...)');
    if (url && /^https?:\/\//i.test(url.trim())) {
      execRichCommand('createLink', url.trim());
    }
  }

  async function handleSubmit() {
    setError(null);
    // Commit any typed draft email first
    let finalRecipients = [...recipients];
    if (recipientDraft.trim()) {
      const candidate = recipientDraft.trim().toLowerCase();
      if (!EMAIL_RE.test(candidate)) {
        setError(`Invalid recipient email: ${recipientDraft}`);
        return;
      }
      if (!finalRecipients.some((r) => r.email === candidate)) {
        finalRecipients = [...finalRecipients, { email: candidate }];
      }
    }

    if (finalRecipients.length === 0) {
      setError('Add at least one recipient email or upload a CSV/TXT/JSON list.');
      return;
    }

    if (!subject.trim()) {
      setError('Please enter a subject.');
      return;
    }

    const htmlBody = editorRef.current?.innerHTML?.trim() || '';
    const textBody = editorRef.current?.textContent?.trim() || '';
    if (!textBody && !htmlBody) {
      setError('Please write your email message.');
      return;
    }

    const delaySec = Math.max(0, Number.parseFloat(delayBetweenEmailsSec) || 0);
    const limitPerHr = Math.max(0, Number.parseInt(hourlyLimit, 10) || 0);

    setSubmitting(true);
    try {
      const res = await scheduleEmails({
        fromName: fromName.trim() || user.name,
        fromEmail: fromEmail.trim() || user.email,
        to: finalRecipients,
        subject: subject.trim(),
        bodyHtml: htmlBody || `<p>${textBody}</p>`,
        scheduledAtUtc,
        delayBetweenEmailsSec: delaySec,
        hourlyLimit: limitPerHr,
        attachments,
      });

      resetForm();
      onScheduled({ scheduledCount: res.scheduledCount, counts: res.counts });
      handleCloseModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule email');
    } finally {
      setSubmitting(false);
    }
  }

  const visibleLimit = 4;
  const displayedRecipients = showAllRecipients ? recipients : recipients.slice(0, visibleLimit);
  const overflowCount = Math.max(0, recipients.length - visibleLimit);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="compose-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        handleCloseModal();
      }}
      className="m-auto w-[min(96vw,880px)] max-h-[92vh] rounded-2xl bg-white border border-slate-200 shadow-2xl p-0 overflow-visible open:flex open:flex-col"
    >
      {/* Top Compose Header */}
      <header className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200 bg-white rounded-t-2xl">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Close compose dialog"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 id="compose-modal-title" className="text-base font-bold text-slate-900">
            Compose New Email
          </h1>
        </div>

        <div className="flex items-center gap-2 relative">
          <input
            ref={attachmentFileRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleAttachmentChange}
          />
          <button
            type="button"
            onClick={() => attachmentFileRef.current?.click()}
            aria-label="Attach files"
            title="Attach files"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowSendLater((v) => !v)}
            aria-expanded={showSendLater}
            title="Schedule Send Later"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
              scheduledAtUtc
                ? 'bg-orange-50 border-orange-200 text-orange-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>
              {scheduledAtUtc ? formatRowTimestamp(scheduledAtUtc) : 'Send Later'}
            </span>
          </button>

          {showSendLater && (
            <SendLaterPopover
              selectedUtcIso={scheduledAtUtc}
              onApply={(iso) => setScheduledAtUtc(iso)}
              onClose={() => setShowSendLater(false)}
            />
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#00A651] hover:bg-[#008f45] text-white text-xs font-semibold px-5 py-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{scheduledAtUtc ? 'Schedule' : 'Send'}</span>
          </button>
        </div>
      </header>

      {/* Compose Body */}
      <div className="overflow-y-auto px-6 py-4 space-y-3 flex-1">
        {error && (
          <div
            role="alert"
            className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2 text-xs text-red-700 flex items-center justify-between gap-2"
          >
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {listNotice && (
          <div
            role="status"
            className="rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2 text-xs text-emerald-800 flex items-center justify-between gap-2"
          >
            <span>{listNotice}</span>
            <button type="button" onClick={() => setListNotice(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* From */}
        <div className="flex items-center gap-3 border-b border-slate-100 pb-2.5">
          <label htmlFor="compose-from" className="w-16 text-xs font-medium text-slate-500 shrink-0">
            From
          </label>
          <input
            id="compose-from"
            type="email"
            value={fromEmail}
            onChange={(e) => setFromEmail(e.target.value)}
            className="flex-1 text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 focus:bg-white focus:border-emerald-600 focus:outline-none"
          />
        </div>

        {/* To + Upload List */}
        <div className="flex items-start gap-3 border-b border-slate-100 pb-2.5">
          <label htmlFor="compose-to" className="w-16 text-xs font-medium text-slate-500 pt-2 shrink-0">
            To
          </label>
          <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
            {displayedRecipients.map((recipient) => (
              <span
                key={recipient.email}
                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2.5 py-0.5 text-xs font-medium"
              >
                <span>{recipient.name ? `${recipient.name} <${recipient.email}>` : recipient.email}</span>
                <button
                  type="button"
                  aria-label={`Remove ${recipient.email}`}
                  onClick={() =>
                    setRecipients((prev) => prev.filter((r) => r.email !== recipient.email))
                  }
                  className="hover:text-emerald-950 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}

            {overflowCount > 0 && !showAllRecipients && (
              <button
                type="button"
                onClick={() => setShowAllRecipients(true)}
                className="inline-flex items-center rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 px-2.5 py-0.5 text-xs font-semibold cursor-pointer"
              >
                +{overflowCount}
              </button>
            )}

            {showAllRecipients && recipients.length > visibleLimit && (
              <button
                type="button"
                onClick={() => setShowAllRecipients(false)}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-800 px-1.5 cursor-pointer"
              >
                Collapse
              </button>
            )}

            <input
              id="compose-to"
              type="text"
              value={recipientDraft}
              onChange={(e) => setRecipientDraft(e.target.value)}
              onKeyDown={handleRecipientKeyDown}
              onPaste={handleRecipientPaste}
              onBlur={() => {
                if (recipientDraft.trim()) addRecipientsFromText(recipientDraft);
              }}
              placeholder={recipients.length === 0 ? 'recipient@example.com (press Enter or comma)' : 'Add more…'}
              className="flex-1 min-w-[180px] text-sm text-slate-800 py-1 focus:outline-none placeholder:text-slate-400"
            />
          </div>

          <input
            ref={listFileRef}
            type="file"
            accept=".csv,.txt,.json,text/csv,text/plain,application/json"
            className="hidden"
            onChange={handleListFileChange}
          />
          <button
            type="button"
            onClick={() => listFileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100/70 text-emerald-700 text-xs font-semibold px-3 py-1.5 shrink-0 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload List</span>
          </button>
        </div>

        {/* Subject */}
        <div className="flex items-center gap-3 border-b border-slate-100 pb-2.5">
          <label htmlFor="compose-subject" className="w-16 text-xs font-medium text-slate-500 shrink-0">
            Subject
          </label>
          <input
            id="compose-subject"
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject line"
            className="flex-1 text-sm font-medium text-slate-900 py-1 focus:outline-none placeholder:text-slate-400"
          />
        </div>

        {/* Pacing Controls: Delay between 2 emails + Hourly Limit */}
        <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 pb-3 pt-1">
          <div className="flex items-center gap-2">
            <label htmlFor="delay-between" className="text-xs font-medium text-slate-600">
              Delay between 2 emails (sec)
            </label>
            <input
              id="delay-between"
              type="number"
              min={0}
              max={86400}
              value={delayBetweenEmailsSec}
              onChange={(e) => setDelayBetweenEmailsSec(e.target.value)}
              className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="hourly-limit" className="text-xs font-medium text-slate-600">
              Hourly Limit
            </label>
            <input
              id="hourly-limit"
              type="number"
              min={0}
              max={100000}
              value={hourlyLimit}
              onChange={(e) => setHourlyLimit(e.target.value)}
              className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800 focus:bg-white focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {recipients.length > 0 && (
            <span className="text-[11px] text-slate-400 ml-auto">
              {recipients.length} recipient(s) ·{' '}
              {Number(hourlyLimit) > 0 ? `Max ${hourlyLimit}/UTC hr` : 'No hourly cap'}
            </span>
          )}
        </div>

        {/* Rich Text Editor + Toolbar */}
        <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
          <div
            role="toolbar"
            aria-label="Text formatting"
            className="flex flex-wrap items-center gap-1 px-3 py-2 border-b border-slate-100 bg-slate-50/70"
          >
            <ToolbarButton label="Bold" onClick={() => execRichCommand('bold')}>
              <Bold className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Italic" onClick={() => execRichCommand('italic')}>
              <Italic className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Underline" onClick={() => execRichCommand('underline')}>
              <Underline className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Strikethrough" onClick={() => execRichCommand('strikeThrough')}>
              <Strikethrough className="w-3.5 h-3.5" />
            </ToolbarButton>
            <span className="w-px h-4 bg-slate-200 mx-1" aria-hidden="true" />
            <ToolbarButton label="Bullet List" onClick={() => execRichCommand('insertUnorderedList')}>
              <List className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Numbered List" onClick={() => execRichCommand('insertOrderedList')}>
              <ListOrdered className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Blockquote" onClick={() => execRichCommand('formatBlock', 'blockquote')}>
              <Quote className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Insert Link" onClick={handleInsertLink}>
              <Link2 className="w-3.5 h-3.5" />
            </ToolbarButton>
            <ToolbarButton label="Clear Formatting" onClick={() => execRichCommand('removeFormat')}>
              <RemoveFormatting className="w-3.5 h-3.5" />
            </ToolbarButton>
          </div>

          <div
            ref={editorRef}
            contentEditable
            role="textbox"
            aria-multiline="true"
            aria-label="Email body"
            data-placeholder="Type your reply or campaign message..."
            className="min-h-[200px] max-h-[320px] overflow-y-auto p-4 text-sm text-slate-800 leading-relaxed focus:outline-none empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:text-slate-600"
          />
        </div>

        {/* Attachment Chips */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {attachments.map((att, idx) => (
              <div
                key={`${att.filename}-${idx}`}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <FileText className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-medium text-slate-700 max-w-[180px] truncate">
                  {att.filename}
                </span>
                <span className="text-slate-400">{formatBytes(att.size)}</span>
                <button
                  type="button"
                  aria-label={`Remove attachment ${att.filename}`}
                  onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="p-1.5 rounded hover:bg-slate-200/70 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
    >
      {children}
    </button>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}
