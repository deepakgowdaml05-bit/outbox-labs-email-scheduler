import nodemailer, { type Transporter } from 'nodemailer';
import { config } from './config.js';
import { getDb, getSetting, setSetting, type AttachmentPayload } from './db.js';

interface EtherealCredentials {
  user: string;
  pass: string;
  host: string;
  port: number;
  webUrl?: string;
}

export interface SendMailInput {
  fromName: string;
  fromEmail: string;
  toEmail: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
  attachments?: AttachmentPayload[];
}

export interface SendMailResult {
  messageId: string;
  previewUrl: string | null;
  accepted: string[];
  response: string;
  etherealUser: string;
}

let cachedTransporter: Transporter | null = null;
let cachedCredentials: EtherealCredentials | null = null;

async function resolveEtherealCredentials(): Promise<EtherealCredentials> {
  if (cachedCredentials) {
    return cachedCredentials;
  }

  if (config.ethereal.user && config.ethereal.pass) {
    cachedCredentials = {
      user: config.ethereal.user,
      pass: config.ethereal.pass,
      host: config.ethereal.host,
      port: config.ethereal.port,
    };
    return cachedCredentials;
  }

  const db = getDb();
  const storedRaw = getSetting(db, 'ethereal_account');
  if (storedRaw) {
    try {
      const parsed = JSON.parse(storedRaw) as EtherealCredentials;
      if (parsed.user && parsed.pass) {
        cachedCredentials = parsed;
        return parsed;
      }
    } catch {
      // Regenerate if corrupted
    }
  }

  const account = await nodemailer.createTestAccount();
  const creds: EtherealCredentials = {
    user: account.user,
    pass: account.pass,
    host: account.smtp.host,
    port: account.smtp.port,
    webUrl: account.web,
  };
  setSetting(db, 'ethereal_account', JSON.stringify(creds));
  cachedCredentials = creds;
  console.log(`[mailer] Auto-created Ethereal test account: ${creds.user}`);
  return creds;
}

export async function getMailerTransporter(): Promise<{
  transporter: Transporter;
  credentials: EtherealCredentials;
}> {
  const credentials = await resolveEtherealCredentials();
  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: credentials.host,
      port: credentials.port,
      secure: credentials.port === 465,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      auth: {
        user: credentials.user,
        pass: credentials.pass,
      },
    });
  }
  return { transporter: cachedTransporter, credentials };
}

async function sendViaBrevoHttps(input: SendMailInput, apiKey: string): Promise<SendMailResult> {
  const payload: Record<string, unknown> = {
    sender: { name: input.fromName || 'Outbox Labs', email: input.fromEmail },
    to: [{ email: input.toEmail, ...(input.toName ? { name: input.toName } : {}) }],
    subject: input.subject,
    htmlContent: input.html,
    textContent: input.text,
  };

  const attachments = (input.attachments ?? [])
    .filter((att) => Boolean(att.contentBase64))
    .map((att) => ({
      name: att.filename,
      content: att.contentBase64!,
    }));
  if (attachments.length > 0) {
    payload.attachment = attachments;
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
  if (!res.ok) {
    throw new Error(`Brevo API error (${res.status}): ${data.message || 'Send failed'}`);
  }

  return {
    messageId: data.messageId || `<brevo-${Date.now()}@outbox-labs>`,
    previewUrl: null,
    accepted: [input.toEmail],
    response: '201 Brevo HTTPS API',
    etherealUser: 'brevo-https-api',
  };
}

async function sendViaResendHttps(input: SendMailInput, apiKey: string): Promise<SendMailResult> {
  const fromAddr = input.fromName
    ? `${input.fromName.replace(/[<>]/g, '')} <${process.env.RESEND_FROM_EMAIL || input.fromEmail}>`
    : process.env.RESEND_FROM_EMAIL || input.fromEmail;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddr,
      to: [input.toEmail],
      subject: input.subject,
      html: input.html,
      text: input.text,
      attachments: (input.attachments ?? [])
        .filter((att) => Boolean(att.contentBase64))
        .map((att) => ({
          filename: att.filename,
          content: att.contentBase64!,
        })),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok) {
    throw new Error(`Resend API error (${res.status}): ${data.message || 'Send failed'}`);
  }

  return {
    messageId: data.id || `<resend-${Date.now()}@outbox-labs>`,
    previewUrl: null,
    accepted: [input.toEmail],
    response: '200 Resend HTTPS API',
    etherealUser: 'resend-https-api',
  };
}

export async function sendViaEthereal(input: SendMailInput): Promise<SendMailResult> {
  if (process.env.BREVO_API_KEY) {
    return sendViaBrevoHttps(input, process.env.BREVO_API_KEY);
  }
  if (process.env.RESEND_API_KEY) {
    return sendViaResendHttps(input, process.env.RESEND_API_KEY);
  }

  const { transporter, credentials } = await getMailerTransporter();

  const fromHeader = input.fromName
    ? `"${input.fromName.replace(/"/g, '')}" <${input.fromEmail}>`
    : input.fromEmail;

  const toHeader = input.toName
    ? `"${input.toName.replace(/"/g, '')}" <${input.toEmail}>`
    : input.toEmail;

  const nodemailerAttachments = (input.attachments ?? [])
    .filter((att) => Boolean(att.contentBase64))
    .map((att) => ({
      filename: att.filename,
      content: Buffer.from(att.contentBase64!, 'base64'),
      contentType: att.contentType || 'application/octet-stream',
    }));

  const info = await transporter.sendMail({
    from: fromHeader,
    to: toHeader,
    subject: input.subject,
    text: input.text,
    html: input.html,
    attachments: nodemailerAttachments,
  });

  const previewUrl = nodemailer.getTestMessageUrl(info) || null;
  return {
    messageId: info.messageId,
    previewUrl,
    accepted: (info.accepted ?? []).map(String),
    response: String(info.response ?? ''),
    etherealUser: credentials.user,
  };
}
