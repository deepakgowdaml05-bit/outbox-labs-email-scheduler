export interface RecipientEntry {
  email: string;
  name?: string;
}

export interface PacingSlot {
  recipientIndex: number;
  scheduledForUtcMs: number;
  scheduledForUtcIso: string;
  delayMs: number;
  hourBucket: number;
}

export interface PacingInput {
  startTimeUtc: Date | string;
  nowMs?: number;
  recipientCount: number;
  delayBetweenEmailsSec: number;
  hourlyLimit: number;
  existingCountsByHourBucket?: Map<number, number>;
}

const HOUR_MS = 3_600_000;

/**
 * Computes deterministic UTC send timestamps and BullMQ delays for a batch of emails.
 * Enforces both per-email spacing (`delayBetweenEmailsSec`) and per-sender UTC hour caps (`hourlyLimit`).
 */
export function computeScheduledTimestampsUtc(input: PacingInput): PacingSlot[] {
  const nowMs = input.nowMs ?? Date.now();
  const parsedStart =
    input.startTimeUtc instanceof Date
      ? input.startTimeUtc.getTime()
      : Date.parse(input.startTimeUtc);

  if (!Number.isFinite(parsedStart)) {
    throw new Error('Invalid startTimeUtc timestamp');
  }

  const spacingMs = Math.max(0, Math.round(input.delayBetweenEmailsSec * 1000));
  const hourlyLimit = Math.max(0, Math.floor(input.hourlyLimit));
  const bucketCounts = new Map<number, number>(input.existingCountsByHourBucket ?? []);

  const slots: PacingSlot[] = [];
  let cursorMs = Math.max(nowMs, parsedStart);

  for (let i = 0; i < input.recipientCount; i += 1) {
    if (i > 0) {
      cursorMs = Math.max(cursorMs + spacingMs, nowMs);
    }

    if (hourlyLimit > 0) {
      let bucket = Math.floor(cursorMs / HOUR_MS);
      while ((bucketCounts.get(bucket) ?? 0) >= hourlyLimit) {
        bucket += 1;
        cursorMs = Math.max(bucket * HOUR_MS, nowMs);
      }
      bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
    }

    const hourBucket = Math.floor(cursorMs / HOUR_MS);
    slots.push({
      recipientIndex: i,
      scheduledForUtcMs: cursorMs,
      scheduledForUtcIso: new Date(cursorMs).toISOString(),
      delayMs: Math.max(0, cursorMs - nowMs),
      hourBucket,
    });
  }

  return slots;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

export interface ParsedRecipientListResult {
  recipients: RecipientEntry[];
  invalidEntries: string[];
  duplicatesRemoved: number;
}

/**
 * Parses recipient lists from CSV, TXT, or JSON payloads, deduplicating and validating email addresses.
 */
export function parseRecipientList(
  rawContent: string,
  filename = 'list.txt'
): ParsedRecipientListResult {
  const trimmed = rawContent.trim();
  const seen = new Set<string>();
  const recipients: RecipientEntry[] = [];
  const invalidEntries: string[] = [];
  let duplicatesRemoved = 0;

  const addCandidate = (rawEmail: string, rawName?: string) => {
    const email = rawEmail.trim().replace(/^["'<]+|[>"']+$/g, '');
    if (!email) return;

    // Handle "Display Name <email@domain.com>" format
    const angleMatch = rawEmail.match(/^([^<]+)<([^>]+)>$/);
    const resolvedEmail = (angleMatch ? angleMatch[2] : email).trim().toLowerCase();
    const resolvedName = (rawName ?? (angleMatch ? angleMatch[1] : undefined))?.trim();

    if (!isValidEmail(resolvedEmail)) {
      invalidEntries.push(rawEmail.trim());
      return;
    }

    if (seen.has(resolvedEmail)) {
      duplicatesRemoved += 1;
      return;
    }

    seen.add(resolvedEmail);
    recipients.push({
      email: resolvedEmail,
      ...(resolvedName ? { name: resolvedName } : {}),
    });
  };

  if (!trimmed) {
    return { recipients, invalidEntries, duplicatesRemoved };
  }

  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { recipients?: unknown[] }).recipients)
          ? (parsed as { recipients: unknown[] }).recipients
          : [parsed];

      for (const item of items) {
        if (typeof item === 'string') {
          addCandidate(item);
        } else if (typeof item === 'object' && item !== null) {
          const obj = item as Record<string, unknown>;
          const candidateEmail = String(obj.email ?? obj.to ?? obj.address ?? '');
          const candidateName = obj.name ? String(obj.name) : undefined;
          if (candidateEmail) addCandidate(candidateEmail, candidateName);
        }
      }
      return { recipients, invalidEntries, duplicatesRemoved };
    } catch {
      // Fall through to line/CSV parsing if malformed JSON
    }
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { recipients, invalidEntries, duplicatesRemoved };
  }

  // Detect CSV header row
  const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader =
    firstCols.some((c) => c === 'email' || c === 'email_address' || c === 'to') &&
    !firstCols.some((c) => isValidEmail(c));

  const emailColIdx = hasHeader
    ? firstCols.findIndex((c) => c === 'email' || c === 'email_address' || c === 'to')
    : -1;
  const nameColIdx = hasHeader
    ? firstCols.findIndex((c) => c === 'name' || c === 'full_name' || c === 'recipient')
    : -1;

  const startRow = hasHeader ? 1 : 0;

  for (let i = startRow; i < lines.length; i += 1) {
    const line = lines[i];
    if (hasHeader && emailColIdx >= 0) {
      const cols = splitCsvLine(line);
      const emailVal = cols[emailColIdx] ?? '';
      const nameVal = nameColIdx >= 0 ? cols[nameColIdx] : undefined;
      addCandidate(emailVal, nameVal);
    } else {
      // Split comma/semicolon-separated values on each line
      const tokens = line.split(/[;,]/).map((t) => t.trim()).filter(Boolean);
      for (const token of tokens) {
        addCandidate(token);
      }
    }
  }

  return { recipients, invalidEntries, duplicatesRemoved };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}
