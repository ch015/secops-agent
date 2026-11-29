/** Presentation policy. Never apply to authentication, signatures or stored source evidence. */
export const REDACTED = '[REDACTED]';
const accessKey = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const maskedAccessKey = /\b(?:AKIA|ASIA)[A-Z0-9]{2}\*{10}[A-Z0-9]{4}\b/g;
const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const identifiers = /^(?:aws)?accesskeyid$/;
const secretFields = /(?:password|passwd|passphrase|secretaccesskey|secretkey|clientsecret|apisecret|apikey|privatekey|sessiontoken|securitytoken|accesstoken|refreshtoken|idtoken|authorization|cookie|setcookie|xamzsignature|xamzsecuritytoken)$/;
const personalFields = /^(?:email|emailaddress|phone|phonenumber|mobilephone|ssn|socialsecuritynumber|creditcardnumber|residentregistrationnumber)$/;
const assignment = /(["']?\b(?:(?:aws|x-amz)[_. -]?)?(?:access[_. -]?key(?:[_. -]?id)?|secret[_. -]?(?:access[_. -]?)?key|(?:client|api)[_. -]?secret|api[_. -]?key|private[_. -]?key|(?:session|security|access|refresh|id)[_. -]?token|password|passwd|passphrase|authorization|set[_. -]?cookie|cookie|secret|token|signature|credentials?)["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&<>]+)/gi;
function sensitive(key: string): boolean {
  const name = normalize(key);
  return secretFields.test(name) || personalFields.test(name) || ['secret', 'token', 'credential', 'credentials', 'accesskey', 'awsaccesskey'].includes(name);
}
function partial(value: string): string {
  return value.length > 10 && value.length <= 128 ? value.slice(0, 6) + '*'.repeat(value.length - 10) + value.slice(-4) : REDACTED;
}

/** Stateless egress masking, including JSON encoded inside log/evidence strings. */
export function maskSensitiveText(text: string): string { return new SensitiveDataView().text(text); }
export function maskSensitiveValue<T>(value: T): T { return new SensitiveDataView().value(value); }

/** Per-session view: only observed public key IDs can resolve back to exact query identifiers.
 * Secrets have no reverse mapping. Ambiguous masked IDs fail closed, never become wildcards.
 */
export class SensitiveDataView {
  private readonly identifiers = new Map<string, string | null>();
  private key(value: string): string {
    const masked = partial(value);
    if (/^(?:AKIA|ASIA)[A-Z0-9]{16}$/.test(value)) {
      const existing = this.identifiers.get(masked);
      this.identifiers.set(masked, existing === undefined || existing === value ? value : null);
    }
    return masked;
  }
  private field(name: string, value: unknown, depth: number): unknown {
    const leaf = name.split('.').at(-1)!, normalized = normalize(leaf);
    if (identifiers.test(normalized) && typeof value === 'string') return this.key(value);
    if (sensitive(leaf) && value !== null && value !== undefined && value !== '') {
      if (['accesskey', 'awsaccesskey'].includes(normalized) && typeof value === 'string'
        && /^(?:AKIA|ASIA)(?:[A-Z0-9]{16}|[A-Z0-9]{2}\*{10}[A-Z0-9]{4})$/.test(value)) return this.key(value);
      return REDACTED;
    }
    return this.value(value, depth + 1);
  }
  text(text: string, depth = 0): string {
    if (depth > 32) return REDACTED;
    const trimmed = text.trim();
    // Bound reparsing: event APIs often embed JSON in a string; large free text stays linear.
    if (text.length <= 1_000_000 && ['{', '[', '"'].includes(trimmed[0])) {
      try {
        const parsed: unknown = JSON.parse(text), masked = this.value(parsed, depth + 1);
        const serialized = JSON.stringify(masked);
        return serialized === JSON.stringify(parsed) ? text : serialized;
      } catch { /* Free text is still masked below. */ }
    }
    return text
      .replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, REDACTED)
      .replace(/(\b(?:Authorization|Proxy-Authorization|Cookie|Set-Cookie)\s*:\s*)[^\r\n]*/gi, '$1' + REDACTED)
      .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=~-]+/gi, scheme => scheme.split(/\s/, 1)[0] + ' ' + REDACTED)
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED)
      .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,})\b/g, REDACTED)
      .replace(/(\b[a-z][a-z0-9+.-]{0,15}:\/\/)[^\s/@]{1,1024}:[^\s/@]{1,8192}@/gi, '$1' + REDACTED + '@')
      .replace(/\b[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,253}\.[A-Z]{2,63}\b/gi, REDACTED)
      .replace(assignment,
        (all, prefix: string, raw: string) => {
          const name = prefix.replace(/["'\s:=]/g, ''), leaf = name.split('.').at(-1)!;
          if (!sensitive(leaf) && !identifiers.test(normalize(leaf))) return all;
          const quote = /^["']/.test(raw) ? raw[0] : '', value = quote ? raw.slice(1, -1) : raw;
          const masked = this.field(leaf, value, depth);
          return prefix + quote + masked + quote;
        })
      .replace(accessKey, value => this.key(value));
  }
  value<T>(value: T, depth = 0): T {
    if (depth > 32) return REDACTED as T;
    if (typeof value === 'string') return this.text(value, depth) as T;
    if (Array.isArray(value)) return value.map(item => this.value(item, depth + 1)) as T;
    if (!value || typeof value !== 'object') return value;
    const record = value as Record<string, unknown>;
    const label = [record.name, record.key, record.title].find(item => typeof item === 'string');
    return Object.fromEntries(Object.entries(record).map(([key, item]) => [this.text(key, depth + 1),
      this.field(key === 'value' && typeof label === 'string' ? label : key, item, depth)])) as T;
  }
  restoreQuery(text: string): string {
    return text.replace(maskedAccessKey, masked => {
      const original = this.identifiers.get(masked);
      if (!original) throw new Error('Masked identifier is ambiguous or unknown; use an observed event reference instead');
      return original;
    });
  }
  restoreValue<T>(value: T, depth = 0): T {
    if (depth > 32) throw new Error('Masked query nesting limit reached');
    if (typeof value === 'string') {
      let parsed: unknown;
      const embedded = value.length <= 1_000_000 && ['{', '[', '"'].includes(value.trim()[0]);
      if (embedded) {
        try { parsed = JSON.parse(value); } catch { /* A query need not be JSON. */ }
        if (parsed !== undefined) return JSON.stringify(this.restoreValue(parsed, depth + 1)) as T;
      }
      return this.restoreQuery(value) as T;
    }
    if (Array.isArray(value)) return value.map(item => this.restoreValue(item, depth + 1)) as T;
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.restoreQuery(key), this.restoreValue(item, depth + 1)])) as T;
  }
}
