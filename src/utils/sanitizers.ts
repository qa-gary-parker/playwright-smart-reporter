/**
 * Utility functions for sanitizing HTML and generating safe IDs
 */

/**
 * Escape HTML special characters to prevent XSS
 * @param str - String to escape
 * @returns HTML-safe string
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Slack reads <!channel> and <url|text> as markup.
export function escapeSlackText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Escape a string for safe embedding in a JavaScript string context (e.g., onclick handlers).
 * HTML entity escaping is NOT safe for JS string contexts; this function handles
 * backslashes, quotes, newlines, and angle brackets via JS escapes.
 */
export function escapeJsString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/</g, '\\x3c')
    .replace(/>/g, '\\x3e');
}

/**
 * Generate a safe HTML ID from a string
 * @param str - String to convert to ID
 * @returns Safe ID string (alphanumeric + underscores only)
 */
export function sanitizeId(str: string): string {
  return str.replace(/[^a-zA-Z0-9]/g, '_');
}

/**
 * Generate a hash code from a string (for clustering)
 * @param str - String to hash
 * @returns Hash code as hex string
 */
export function hashString(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  return Math.abs(hash).toString(16);
}

/**
 * Truncate string to max length with ellipsis
 * @param str - String to truncate
 * @param maxLength - Maximum length
 * @returns Truncated string
 */
export function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) return str;
  return str.substring(0, maxLength - 3) + '...';
}

// Pattern from ansi-regex 6.2.2 (MIT, Copyright (c) Sindre Sorhus, https://github.com/chalk/ansi-regex).
const ANSI_PATTERN = /(?:\u001B\][\s\S]*?(?:\u0007|\u001B\\|\u009C))|[\u001B\u009B][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g;

/**
 * Strip ANSI escape codes from a string: CSI sequences with any final byte,
 * and OSC sequences (such as hyperlinks) ended by BEL or ST
 * @param str - String containing ANSI codes
 * @returns String with ANSI codes removed
 */
export function stripAnsiCodes(str: string): string {
  return str.replace(ANSI_PATTERN, '');
}

/**
 * Sanitize a string to be used as a safe filename
 * Replaces path separators and other problematic characters while preserving readability
 * Also truncates long filenames to prevent ENAMETOOLONG errors
 * @param str - String to sanitize
 * @param maxLength - Maximum length for the filename (default: 200 to leave room for suffixes)
 * @returns Safe filename string
 */
export function sanitizeFilename(str: string, maxLength: number = 200): string {
  // Replace path separators and colons with double underscores for better readability
  let sanitized = str.replace(/[\/\\:]/g, '__').replace(/[<>"|?*\n\r]/g, '_');

  // Truncate if too long, appending hash for uniqueness
  if (sanitized.length > maxLength) {
    const hash = hashString(str);
    const truncateLength = maxLength - hash.length - 1; // -1 for separator
    sanitized = sanitized.substring(0, truncateLength) + '-' + hash;
  }

  return sanitized;
}
