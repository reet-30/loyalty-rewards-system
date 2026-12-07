// Generating, cleaning and hashing box codes.

const crypto = require('node:crypto');

// 32 characters (Crockford base32): no I, L, O or U, so printed codes are hard to misread.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 12; // 32^12 = about 1.15 x 10^18 possible codes

// Because 256 is exactly 8 x 32, "byte & 31" picks each character with equal chance
// (no bias). The bytes come from the operating system's secure random generator.
function generateCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (const byte of bytes) code += ALPHABET[byte & 31];
  return code;
}

// "K7M2QX9P4TDW" -> "K7M2-QX9P-4TDW" (for printing)
function formatCode(code) {
  return code.match(/.{4}/g).join('-');
}

// What the customer typed -> the canonical form we hash.
// Accepts lower case, spaces and dashes, and fixes look-alike letters.
function normalizeCode(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

function isValidCodeFormat(normalized) {
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(normalized);
}

// HMAC-SHA256 with a secret key from .env. Without the key, a leaked database
// cannot be used to check or reproduce any code.
function hashCode(normalized) {
  const secret = process.env.CODE_HMAC_SECRET;
  if (!secret || secret.startsWith('replace-with')) {
    throw new Error('CODE_HMAC_SECRET is not set. Put a long random value in your .env file.');
  }
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex');
}

module.exports = { generateCode, formatCode, normalizeCode, isValidCodeFormat, hashCode };