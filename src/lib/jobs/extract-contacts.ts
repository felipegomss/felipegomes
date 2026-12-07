/** Email regex: standard, conservative. */
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Brazilian phone numbers — captures common formats found in WhatsApp invites:
 *   +55 (11) 9 9999-9999
 *   55 11 9 9999 9999
 *   (11) 9 9999-9999
 *   11 99999-9999
 *   11999999999
 *
 * Returns normalized form: +55XXXXXXXXXXX (13 digits including country code).
 */
const PHONE_RE =
  /(?:\+?55[\s.-]?)?(?:\(?([1-9]\d)\)?[\s.-]?)(?:9[\s.-]?)?(\d{4})[\s.-]?(\d{4})/g;

function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeBrPhone(match: RegExpExecArray): string | null {
  const ddd = match[1];
  const first = match[2];
  const last = match[3];
  // Compose with mandatory 9 prefix for mobile.
  const digits = `${ddd}9${first}${last}`.replace(/\D/g, "");
  if (digits.length !== 11) return null;
  return `+55${digits}`;
}

/**
 * Turns common anti-spam spellings back into plain addresses before matching:
 *   jobs [at] acme [dot] com · jobs(at)acme(dot)com · jobs {at} acme.com
 *   jobs at acme dot com · vagas arroba empresa ponto com ponto br
 * The bare-word form ("x at y dot z") only counts when a "dot"/"ponto" follows,
 * so ordinary sentences like "work at home" are left alone.
 */
const BRACKET_AT_RE = /\s*[[({<]\s*(?:at|arroba)\s*[\])}>]\s*/gi;
const BRACKET_DOT_RE = /\s*[[({<]\s*(?:dot|ponto)\s*[\])}>]\s*/gi;
const BARE_WORDS_RE =
  /([a-z0-9._%+-]+)\s+(?:at|arroba)\s+([a-z0-9-]+(?:\s+(?:dot|ponto)\s+[a-z0-9-]+)+)/gi;

export function deobfuscateEmails(text: string): string {
  return text
    .replace(BRACKET_AT_RE, "@")
    .replace(BRACKET_DOT_RE, ".")
    .replace(BARE_WORDS_RE, (_m, user: string, domain: string) =>
      `${user}@${domain.replace(/\s+(?:dot|ponto)\s+/gi, ".")}`,
    );
}

export function extractEmails(text: string): string[] {
  if (!text) return [];
  const matches = deobfuscateEmails(text).match(EMAIL_RE) ?? [];
  const set = new Set<string>();
  for (const m of matches) {
    const cleaned = normalizeEmail(m);
    // Filter common false positives like image filenames or fake "x@y.z" stubs.
    if (cleaned.length > 6 && !cleaned.endsWith(".png") && !cleaned.endsWith(".jpg")) {
      set.add(cleaned);
    }
  }
  return [...set];
}

export function extractWhatsapps(text: string): string[] {
  if (!text) return [];
  const set = new Set<string>();
  // Heuristic: prioritize matches that appear near WhatsApp/Wpp/Telefone mentions
  // to reduce noise, but also collect standalone valid BR numbers.
  let m: RegExpExecArray | null;
  PHONE_RE.lastIndex = 0;
  while ((m = PHONE_RE.exec(text)) !== null) {
    const phone = normalizeBrPhone(m);
    if (phone) set.add(phone);
  }
  return [...set];
}

export function extractContacts(text: string): {
  emails: string[];
  whatsapps: string[];
} {
  return {
    emails: extractEmails(text),
    whatsapps: extractWhatsapps(text),
  };
}
