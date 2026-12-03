export type EmailStatus =
  | 'scheduled'
  | 'processing'
  | 'retrying'
  | 'sent'
  | 'failed'
  | 'cancelled';

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  authProvider: string;
  createdAt: string;
}

export interface AttachmentItem {
  filename: string;
  contentType: string;
  size: number;
  contentBase64?: string;
}

export interface RecipientInput {
  email: string;
  name?: string;
}

export interface EmailItem {
  id: string;
  campaignId: string | null;
  userId: string | null;
  fromName: string;
  fromEmail: string;
  toEmail: string;
  toName: string | null;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  snippet: string;
  attachments: AttachmentItem[];
  status: EmailStatus;
  isStarred: boolean;
  scheduledForUtc: string;
  sentAtUtc: string | null;
  delayBetweenEmailsSec: number;
  hourlyLimit: number;
  bullmqJobId: string | null;
  attempts: number;
  maxAttempts: number;
  messageId: string | null;
  previewUrl: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailEvent {
  id: number;
  emailId: string;
  status: string;
  message: string;
  attempt: number;
  createdAt: string;
}

export interface StatusCounts {
  scheduled: number;
  sent: number;
  failed: number;
  starred: number;
}

export interface EmailsListResponse {
  items: EmailItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  counts: StatusCounts;
}

export interface EmailDetailResponse {
  email: EmailItem;
  events: EmailEvent[];
  retryInfo: {
    attempts: number;
    maxAttempts: number;
    canRetry: boolean;
    canCancel: boolean;
  };
}

export interface ParsedListResponse {
  recipients: RecipientInput[];
  invalidEntries: string[];
  duplicatesRemoved: number;
}
