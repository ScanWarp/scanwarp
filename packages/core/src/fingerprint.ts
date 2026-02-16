/**
 * Log message fingerprinting for dedup and grouping.
 * Normalizes messages by stripping variable parts (UUIDs, timestamps, IPs, numbers)
 * before hashing, so similar errors get the same fingerprint.
 */

/**
 * Compute a 16-char hex fingerprint for a log/event message.
 */
export function computeFingerprint(source: string, level: string, message: string): string {
  const normalized = normalizeMessage(message);
  const input = `${source}:${level}:${normalized}`;
  return simpleHash(input);
}

/**
 * Normalize a log message by replacing variable parts with placeholders.
 */
function normalizeMessage(message: string): string {
  return message
    // UUIDs
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
    // ISO timestamps
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.\d]*Z?/g, '<TIMESTAMP>')
    // Unix timestamps (13-digit)
    .replace(/\b\d{13}\b/g, '<TIMESTAMP_MS>')
    // IP addresses
    .replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '<IP>')
    // Hex strings (32+ chars, like API keys or hashes)
    .replace(/\b[0-9a-f]{32,}\b/gi, '<HEX>')
    // Port numbers
    .replace(/:\d{4,5}\b/g, ':<PORT>')
    // Standalone numbers (but keep short numbers that might be error codes)
    .replace(/\b\d{6,}\b/g, '<NUM>')
    // Whitespace normalization
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Simple non-crypto hash that returns a 16-char hex string.
 * Good enough for grouping — not for security.
 */
function simpleHash(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(16).padStart(16, '0').slice(0, 16);
}
