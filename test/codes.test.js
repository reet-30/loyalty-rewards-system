// Unit tests: code helpers, CSV safety and password hashing.

process.env.DB_PATH = ':memory:';
process.env.CODE_HMAC_SECRET = 'test-secret-for-automated-tests-only';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const {
  generateCode,
  formatCode,
  normalizeCode,
  isValidCodeFormat,
  hashCode,
} = require('../src/codes');
const { csvCell, toCsv } = require('../src/csv');
const auth = require('../src/auth');

describe('code generation', () => {
  test('a code has 12 characters from the safe alphabet (no I, L, O, U)', () => {
    for (let i = 0; i < 200; i++) {
      assert.match(generateCode(), /^[0-9A-HJKMNP-TV-Z]{12}$/);
    }
  });

  test('1000 generated codes are all different', () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i++) seen.add(generateCode());
    assert.equal(seen.size, 1000);
  });

  test('formatCode groups the code in blocks of 4', () => {
    assert.equal(formatCode('K7M2QX9P4TDW'), 'K7M2-QX9P-4TDW');
  });
});

describe('code cleaning and validation', () => {
  test('normalizeCode accepts lower case, spaces and dashes', () => {
    assert.equal(normalizeCode('k7m2-qx9p-4tdw'), 'K7M2QX9P4TDW');
    assert.equal(normalizeCode('  k7m2 qx9p 4tdw '), 'K7M2QX9P4TDW');
  });

  test('normalizeCode fixes look-alike characters (O to 0, I and L to 1)', () => {
    assert.equal(normalizeCode('OIL'), '011');
  });

  test('normalizeCode copes with empty or missing input', () => {
    assert.equal(normalizeCode(''), '');
    assert.equal(normalizeCode(undefined), '');
    assert.equal(normalizeCode(null), '');
  });

  test('isValidCodeFormat accepts a good code', () => {
    assert.equal(isValidCodeFormat('K7M2QX9P4TDW'), true);
  });

  test('isValidCodeFormat rejects wrong length and forbidden characters', () => {
    assert.equal(isValidCodeFormat('K7M2QX9P4TD'), false); // 11 characters
    assert.equal(isValidCodeFormat('K7M2QX9P4TDWW'), false); // 13 characters
    assert.equal(isValidCodeFormat('UUUUUUUUUUUU'), false); // U is not in the alphabet
    assert.equal(isValidCodeFormat("K7M2QX9P4TD'"), false); // symbols
    assert.equal(isValidCodeFormat(''), false);
  });
});

describe('code hashing (HMAC-SHA256)', () => {
  test('the same code always gives the same 64-character hash', () => {
    const a = hashCode('K7M2QX9P4TDW');
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.equal(a, hashCode('K7M2QX9P4TDW'));
  });

  test('different codes give different hashes', () => {
    assert.notEqual(hashCode('K7M2QX9P4TDW'), hashCode('K7M2QX9P4TDX'));
  });

  test('the hash does not contain the code', () => {
    assert.ok(!hashCode('K7M2QX9P4TDW').toUpperCase().includes('K7M2QX9P4TDW'));
  });

  test('a different secret key gives a different hash', () => {
    const original = process.env.CODE_HMAC_SECRET;
    const first = hashCode('K7M2QX9P4TDW');
    process.env.CODE_HMAC_SECRET = 'a-completely-different-secret';
    const second = hashCode('K7M2QX9P4TDW');
    process.env.CODE_HMAC_SECRET = original;
    assert.notEqual(first, second);
  });

  test('refuses to hash when the secret is missing or still the placeholder', () => {
    const original = process.env.CODE_HMAC_SECRET;
    process.env.CODE_HMAC_SECRET = 'replace-with-a-long-random-string';
    assert.throws(() => hashCode('K7M2QX9P4TDW'), /CODE_HMAC_SECRET/);
    delete process.env.CODE_HMAC_SECRET;
    assert.throws(() => hashCode('K7M2QX9P4TDW'), /CODE_HMAC_SECRET/);
    process.env.CODE_HMAC_SECRET = original;
  });
});

describe('CSV safety', () => {
  test('cells starting with = or + get a leading apostrophe (CSV injection guard)', () => {
    assert.equal(csvCell('=SUM(A1:A9)'), "'=SUM(A1:A9)");
    assert.equal(csvCell('+1234'), "'+1234");
    assert.equal(csvCell('@cmd'), "'@cmd");
  });

  test('commas and quotes are escaped', () => {
    assert.equal(csvCell('a,b'), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  });

  test('toCsv joins rows with CRLF', () => {
    assert.equal(toCsv([['code', 'points'], ['AAAA-BBBB-CCCC', 100]]), 'code,points\r\nAAAA-BBBB-CCCC,100\r\n');
  });
});

describe('password hashing (scrypt)', () => {
  test('the right password verifies and a wrong one does not', async () => {
    const stored = await auth.hashPassword('correct horse battery');
    assert.equal(await auth.verifyPassword('correct horse battery', stored), true);
    assert.equal(await auth.verifyPassword('wrong password', stored), false);
  });

  test('the stored value is salt:hash and never contains the password', async () => {
    const stored = await auth.hashPassword('my-secret-password');
    assert.match(stored, /^[0-9a-f]+:[0-9a-f]+$/);
    assert.ok(!stored.includes('my-secret-password'));
  });

  test('the same password gets a different hash each time (random salt)', async () => {
    const a = await auth.hashPassword('same-password');
    const b = await auth.hashPassword('same-password');
    assert.notEqual(a, b);
  });

  test('malformed stored values are rejected, not crashed on', async () => {
    assert.equal(await auth.verifyPassword('x', 'garbage'), false);
    assert.equal(await auth.verifyPassword('x', ''), false);
    assert.equal(await auth.verifyPassword('x', 'abcd:'), false);
  });
});