import type {
  AttachmentItem,
  EmailDetailResponse,
  EmailsListResponse,
  ParsedListResponse,
  RecipientInput,
  StatusCounts,
  User,
} from './types';

const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '/api')
  .replace(/^\uFEFF/, '')
  .trim()
  .replace(/\/+$/, '');
const API_BASE = RAW_API_BASE || '/api';
const TOKEN_KEY = 'outbox_auth_token';

export function getStoredToken(): string | null {
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  const text = await res.text();
  let data: ({ error?: string } & T) | null = null;
  try {
    data = text ? (JSON.parse(text) as { error?: string } & T) : ({} as { error?: string } & T);
  } catch {
    data = null;
  }

  if (!res.ok) {
    throw new Error(
      data?.error ||
        (res.status === 404 && API_BASE === '/api'
          ? 'Backend API not reachable at /api. Set VITE_API_BASE_URL to your deployed backend URL.'
          : `Request failed (${res.status})`)
    );
  }

  if (!data) {
    throw new Error(
      'Received non-JSON response from API. Ensure VITE_API_BASE_URL points to your backend server.'
    );
  }
  return data;
}

export async function loginWithPassword(
  email: string,
  password: string
): Promise<{ user: User; token: string }> {
  return request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function getGoogleAuthStartUrl(): string {
  return `${API_BASE}/auth/google/start`;
}

export async function fetchGoogleAuthStatus(): Promise<{
  configured: boolean;
  redirectUri: string;
}> {
  return request('/auth/google/status');
}

export async function switchSenderProfile(
  name: string,
  email: string
): Promise<{ user: User; token: string }> {
  return request('/auth/switch-profile', {
    method: 'POST',
    body: JSON.stringify({ name, email }),
  });
}

export async function fetchCurrentUser(): Promise<{ user: User }> {
  return request('/auth/me');
}

export async function logoutSession(): Promise<void> {
  await request('/auth/logout', { method: 'POST' });
  setStoredToken(null);
}

export async function fetchEmails(params: {
  status: string;
  q?: string;
  starred?: boolean;
  page?: number;
  limit?: number;
}): Promise<EmailsListResponse> {
  const qs = new URLSearchParams();
  qs.set('status', params.status);
  if (params.q) qs.set('q', params.q);
  if (params.starred) qs.set('starred', 'true');
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return request(`/emails?${qs.toString()}`);
}

export async function fetchEmailDetail(id: string): Promise<EmailDetailResponse> {
  return request(`/emails/${encodeURIComponent(id)}`);
}

export async function toggleEmailStar(
  id: string,
  isStarred: boolean
): Promise<{ id: string; isStarred: boolean; counts: StatusCounts }> {
  return request(`/emails/${encodeURIComponent(id)}/star`, {
    method: 'PATCH',
    body: JSON.stringify({ isStarred }),
  });
}

export async function cancelScheduledEmail(
  id: string
): Promise<{ id: string; status: string; counts: StatusCounts }> {
  return request(`/emails/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function retryEmail(
  id: string
): Promise<{ id: string; status: string; counts: StatusCounts }> {
  return request(`/emails/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
  });
}

export async function parseRecipientListFile(file: File): Promise<ParsedListResponse> {
  const form = new FormData();
  form.append('file', file);
  return request('/emails/parse-list', {
    method: 'POST',
    body: form,
  });
}

export async function scheduleEmails(payload: {
  fromName: string;
  fromEmail: string;
  to: RecipientInput[];
  subject: string;
  bodyHtml: string;
  scheduledAtUtc: string | null;
  delayBetweenEmailsSec: number;
  hourlyLimit: number;
  attachments: AttachmentItem[];
}): Promise<{
  campaignId: string;
  scheduledCount: number;
  failedToEnqueueCount: number;
  counts: StatusCounts;
}> {
  return request('/emails/schedule', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
