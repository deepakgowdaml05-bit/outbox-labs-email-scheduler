import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { getDb, hashPassword, verifyPassword, type UserRecord } from '../db.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
  name: z.string().min(1).max(80).optional(),
});

const switchProfileSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(80),
});

function createSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7).toISOString();

  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(token, userId, expiresAt, now.toISOString());

  return { token, expiresAt };
}

function mapUser(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    authProvider: String(row.auth_provider),
    createdAt: String(row.created_at),
  };
}

export function getUserFromRequest(req: Request): UserRecord | null {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  const db = getDb();
  const row = db
    .prepare(`
      SELECT u.id, u.name, u.email, u.avatar_url, u.auth_provider, u.created_at, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token) as Record<string, unknown> | undefined;

  if (!row) return null;
  if (Date.parse(String(row.expires_at)) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return mapUser(row);
}

router.post('/login', (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid credentials payload', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as
    | Record<string, unknown>
    | undefined;

  let user: UserRecord;
  if (existing) {
    const passwordHash = existing.password_hash ? String(existing.password_hash) : '';
    if (passwordHash && !verifyPassword(parsed.data.password, passwordHash)) {
      res.status(401).json({ error: 'Incorrect email or password' });
      return;
    }
    user = mapUser(existing);
  } else {
    const id = `user-${crypto.randomUUID()}`;
    const displayName =
      parsed.data.name?.trim() ||
      email
        .split('@')[0]
        .split(/[._-]/)
        .filter(Boolean)
        .map((part) => part[0].toUpperCase() + part.slice(1))
        .join(' ');
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, avatar_url, auth_provider, created_at)
      VALUES (?, ?, ?, ?, ?, 'password', ?)
    `).run(id, displayName, email, hashPassword(parsed.data.password), null, now);

    user = {
      id,
      name: displayName,
      email,
      avatarUrl: null,
      authProvider: 'password',
      createdAt: now,
    };
  }

  const session = createSession(user.id);
  res.json({ user, token: session.token, expiresAt: session.expiresAt });
});

router.get('/google/status', (_req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID || config.google.clientId;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || config.google.clientSecret;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || config.google.redirectUri;
  res.json({
    configured: Boolean(clientId && clientSecret),
    redirectUri,
  });
});

router.get('/google/start', (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID || config.google.clientId;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || config.google.clientSecret;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || config.google.redirectUri;
  const frontendUrl = process.env.FRONTEND_URL || config.frontendUrl;

  if (!clientId || !clientSecret) {
    if (req.query.format === 'json') {
      res.status(503).json({
        error: 'Google OAuth is not configured on the server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.',
      });
      return;
    }
    res.redirect(`${frontendUrl}/?auth_error=google_not_configured`);
    return;
  }

  const db = getDb();
  const state = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  // Prune expired OAuth states and persist the new single-use CSRF state token
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(now.toISOString());
  db.prepare(`
    INSERT INTO oauth_states (state, expires_at, created_at)
    VALUES (?, ?, ?)
  `).run(state, expiresAt, now.toISOString());

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'offline',
    prompt: 'select_account',
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

router.get('/google/callback', async (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID || config.google.clientId;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || config.google.clientSecret;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI || config.google.redirectUri;
  const frontendUrl = process.env.FRONTEND_URL || config.frontendUrl;

  const oauthError = typeof req.query.error === 'string' ? req.query.error : null;
  if (oauthError) {
    res.redirect(`${frontendUrl}/?auth_error=${encodeURIComponent(oauthError)}`);
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!clientId || !clientSecret) {
    res.redirect(`${frontendUrl}/?auth_error=google_not_configured`);
    return;
  }

  if (!code || !state) {
    res.redirect(`${frontendUrl}/?auth_error=missing_oauth_params`);
    return;
  }

  const db = getDb();
  const stateRow = db
    .prepare('SELECT state, expires_at FROM oauth_states WHERE state = ?')
    .get(state) as { state: string; expires_at: string } | undefined;

  if (!stateRow || Date.parse(stateRow.expires_at) < Date.now()) {
    db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
    res.redirect(`${frontendUrl}/?auth_error=invalid_oauth_state`);
    return;
  }
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      const errBody = await tokenRes.text();
      console.error('[auth:google] Token exchange failed:', tokenRes.status, errBody);
      res.redirect(`${frontendUrl}/?auth_error=google_token_exchange_failed`);
      return;
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      res.redirect(`${frontendUrl}/?auth_error=google_missing_access_token`);
      return;
    }

    const userInfoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    if (!userInfoRes.ok) {
      res.redirect(`${frontendUrl}/?auth_error=google_userinfo_failed`);
      return;
    }

    const profile = (await userInfoRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profile.email || profile.email_verified === false) {
      res.redirect(`${frontendUrl}/?auth_error=google_unverified_email`);
      return;
    }

    const email = profile.email.trim().toLowerCase();
    const displayName = profile.name?.trim() || email.split('@')[0];
    const avatarUrl = profile.picture ?? null;
    const nowIso = new Date().toISOString();

    const existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as
      | Record<string, unknown>
      | undefined;

    let userId: string;
    if (existing) {
      userId = String(existing.id);
      db.prepare(`
        UPDATE users
        SET name = ?, avatar_url = ?, auth_provider = 'google'
        WHERE id = ?
      `).run(displayName, avatarUrl, userId);
    } else {
      userId = `user-${crypto.randomUUID()}`;
      db.prepare(`
        INSERT INTO users (id, name, email, password_hash, avatar_url, auth_provider, created_at)
        VALUES (?, ?, ?, NULL, ?, 'google', ?)
      `).run(userId, displayName, email, avatarUrl, nowIso);
    }

    const session = createSession(userId);
    res.redirect(`${frontendUrl}/#token=${encodeURIComponent(session.token)}`);
  } catch (err) {
    console.error('[auth:google] Callback error:', err);
    res.redirect(`${frontendUrl}/?auth_error=google_callback_error`);
  }
});

router.post('/switch-profile', (req: Request, res: Response) => {
  const currentUser = getUserFromRequest(req);
  if (!currentUser) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const parsed = switchProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile payload' });
    return;
  }

  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const name = parsed.data.name.trim();
  const existing = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email) as
    | Record<string, unknown>
    | undefined;

  let user: UserRecord;
  if (existing) {
    user = mapUser(existing);
  } else {
    const id = `user-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, avatar_url, auth_provider, created_at)
      VALUES (?, ?, ?, NULL, NULL, 'profile', ?)
    `).run(id, name, email, now);

    user = {
      id,
      name,
      email,
      avatarUrl: null,
      authProvider: 'profile',
      createdAt: now,
    };
  }

  const session = createSession(user.id);
  res.json({ user, token: session.token, expiresAt: session.expiresAt });
});

router.get('/me', (req: Request, res: Response) => {
  const user = getUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  res.json({ user });
});

router.post('/logout', (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

export default router;
