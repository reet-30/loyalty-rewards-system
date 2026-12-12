// End-to-end tests: the real Express app, real HTTP requests, in-memory database.

process.env.DB_PATH = ':memory:';
process.env.CODE_HMAC_SECRET = 'test-secret-for-automated-tests-only';
process.env.ADMIN_USERNAME = 'testadmin';
process.env.ADMIN_PASSWORD = 'AdminPass123';
process.env.BASE_URL = 'http://localhost:3000';

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const app = require('../src/server');
const { seedAdmin } = require('../src/seedAdmin');

let server;
let base;

function cookieFrom(res) {
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('sid='));
  return cookie ? cookie.split(';')[0] : '';
}

async function request(method, path, { cookie, form } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let body;
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }
  return fetch(base + path, { method, headers, body, redirect: 'manual' });
}

const EMAIL = 'alice@example.com';
const PASSWORD = 'correct-horse-1';

describe('website end to end', () => {
  let customerCookie = '';
  let adminCookie = '';
  let codes = [];

  before(async () => {
    await seedAdmin();
    await new Promise((resolve) => {
      server = app.listen(0, resolve);
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test('health check answers and the database is connected', async () => {
    const res = await request('GET', '/health');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).database, 'connected');
  });

  test('security headers are present and the framework is not advertised', async () => {
    const res = await request('GET', '/');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('content-security-policy'));
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  test('anonymous visitors are sent to login', async () => {
    let res = await request('GET', '/account');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');

    res = await request('GET', '/rewards');
    assert.equal(res.status, 302);

    res = await request('GET', '/redeem');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login?next=/redeem');

    res = await request('POST', '/redeem', { form: { code: 'AAAA-AAAA-AAAA' } });
    assert.equal(res.status, 302);
  });

  test('anonymous visitors cannot open any admin page', async () => {
    for (const path of ['/admin', '/admin/products', '/admin/batches', '/admin/claims', '/admin/audit', '/admin/suspicious']) {
      const res = await request('GET', path);
      assert.equal(res.status, 302, path);
      assert.equal(res.headers.get('location'), '/admin/login', path);
    }
    const post = await request('POST', '/admin/batches', { form: { product_id: '1', quantity: '5' } });
    assert.equal(post.status, 302);
  });

  test('registration rejects a short password', async () => {
    const res = await request('POST', '/register', {
      form: { name: 'Alice', email: EMAIL, password: 'short' },
    });
    assert.equal(res.status, 400);
  });

  test('a customer can register and is logged in straight away', async () => {
    const res = await request('POST', '/register', {
      form: { name: 'Alice', email: EMAIL, password: PASSWORD },
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/account');
    customerCookie = cookieFrom(res);
    assert.ok(customerCookie.length > 10);
  });

  test('registering the same email again is refused', async () => {
    const res = await request('POST', '/register', {
      form: { name: 'Alice 2', email: EMAIL.toUpperCase(), password: PASSWORD },
    });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /already exists/);
  });

  test('the account page shows the name and 0 points', async () => {
    const res = await request('GET', '/account', { cookie: customerCookie });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Alice/);
    assert.match(html, /class="balance">0</);
  });

  test('a customer session cannot open the admin area', async () => {
    const res = await request('GET', '/admin', { cookie: customerCookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/admin/login');
  });

  test('admin login: wrong password is refused, right password works', async () => {
    let res = await request('POST', '/admin/login', {
      form: { username: 'testadmin', password: 'wrong-password' },
    });
    assert.equal(res.status, 401);

    res = await request('POST', '/admin/login', {
      form: { username: 'testadmin', password: 'AdminPass123' },
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/admin');
    adminCookie = cookieFrom(res);

    res = await request('GET', '/admin', { cookie: adminCookie });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Dashboard/);
  });

  test('an admin session is not a customer session', async () => {
    const res = await request('GET', '/account', { cookie: adminCookie });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
  });

  test('admin can add a product, and bad points are refused', async () => {
    let res = await request('POST', '/admin/products', {
      cookie: adminCookie,
      form: { name: 'Test Box', points_value: '100' },
    });
    assert.equal(res.status, 302);

    res = await request('POST', '/admin/products', {
      cookie: adminCookie,
      form: { name: 'Bad Box', points_value: '0' },
    });
    assert.equal(res.status, 400);
  });

  test('a customer cannot generate codes', async () => {
    const res = await request('POST', '/admin/batches', {
      cookie: customerCookie,
      form: { product_id: '1', quantity: '3' },
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/admin/login');
  });

  test('batch size limits are enforced', async () => {
    for (const quantity of ['0', '6000', 'abc']) {
      const res = await request('POST', '/admin/batches', {
        cookie: adminCookie,
        form: { product_id: '1', quantity },
      });
      assert.equal(res.status, 400, `quantity ${quantity}`);
    }
  });

  test('admin generates a batch and receives a CSV with the codes', async () => {
    const res = await request('POST', '/admin/batches', {
      cookie: adminCookie,
      form: { product_id: '1', quantity: '4' },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    assert.equal(res.headers.get('cache-control'), 'no-store');

    const lines = (await res.text()).trim().split('\r\n');
    assert.equal(lines[0], 'code,redeem_url,product,points,batch_id');
    codes = lines.slice(1).map((line) => line.split(',')[0]);
    assert.equal(codes.length, 4);
    for (const code of codes) assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.match(lines[1], /\/redeem#code=/);
  });

  test('a customer redeems a code and earns the points', async () => {
    const res = await request('POST', '/redeem', { cookie: customerCookie, form: { code: codes[0] } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Success/);

    const account = await (await request('GET', '/account', { cookie: customerCookie })).text();
    assert.match(account, /class="balance">100</);
  });

  test('the same code cannot be redeemed twice', async () => {
    const res = await request('POST', '/redeem', { cookie: customerCookie, form: { code: codes[0] } });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /not valid or has already been used/);

    const account = await (await request('GET', '/account', { cookie: customerCookie })).text();
    assert.match(account, /class="balance">100</);
  });

  test('a code typed in lower case with spaces still works', async () => {
    const messy = codes[1].toLowerCase().replace(/-/g, ' ');
    const res = await request('POST', '/redeem', { cookie: customerCookie, form: { code: messy } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Success/);
  });

  test('rewards: admin adds one, customer claims it, the last item cannot be claimed twice', async () => {
    let res = await request('POST', '/admin/rewards', {
      cookie: adminCookie,
      form: { name: 'T-Shirt', points_cost: '50', stock: '1' },
    });
    assert.equal(res.status, 302);

    res = await request('POST', '/rewards/1/claim', { cookie: customerCookie });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /You claimed/);

    let account = await (await request('GET', '/account', { cookie: customerCookie })).text();
    assert.match(account, /class="balance">150</);

    res = await request('POST', '/rewards/1/claim', { cookie: customerCookie });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /out of stock/);
  });

  test('admin cancels the claim and the customer is refunded', async () => {
    const res = await request('POST', '/admin/claims/1/cancel', { cookie: adminCookie });
    assert.equal(res.status, 302);

    const account = await (await request('GET', '/account', { cookie: customerCookie })).text();
    assert.match(account, /class="balance">200</);

    const again = await request('POST', '/admin/claims/1/cancel', { cookie: adminCookie });
    assert.equal(again.status, 200); // page re-shown with "not pending any more"
    const after = await (await request('GET', '/account', { cookie: customerCookie })).text();
    assert.match(after, /class="balance">200</); // not refunded twice
  });

  test('admin voids the batch and unused codes stop working', async () => {
    let res = await request('GET', '/admin/batches/1/void', { cookie: adminCookie });
    assert.equal(res.status, 200); // confirmation page

    res = await request('POST', '/admin/batches/1/void', { cookie: adminCookie });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Batch 1 voided/);

    res = await request('POST', '/redeem', { cookie: customerCookie, form: { code: codes[2] } });
    assert.equal(res.status, 400);
    assert.match(await res.text(), /not valid or has already been used/);
  });

  test('admin actions appear in the audit log without any readable code', async () => {
    const res = await request('GET', '/admin/audit', { cookie: adminCookie });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /batch_created/);
    assert.match(html, /batch_voided/);
    assert.match(html, /reward_created/);
    for (const code of codes) {
      assert.ok(!html.includes(code.replace(/-/g, '')), 'plain code leaked into the audit log');
    }
  });

  test('logging out ends the session', async () => {
    let res = await request('POST', '/login', { form: { email: EMAIL, password: PASSWORD } });
    assert.equal(res.status, 302);
    const cookie = cookieFrom(res);

    res = await request('GET', '/account', { cookie });
    assert.equal(res.status, 200);

    res = await request('POST', '/logout', { cookie });
    assert.equal(res.status, 302);

    res = await request('GET', '/account', { cookie }); // the old cookie no longer works
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/login');
  });

  test('login lockout: 5 wrong passwords block even the correct password', async () => {
    for (let i = 0; i < 5; i++) {
      const res = await request('POST', '/login', { form: { email: EMAIL, password: `wrong-password-${i}` } });
      assert.equal(res.status, 401);
    }
    const res = await request('POST', '/login', { form: { email: EMAIL, password: PASSWORD } });
    assert.equal(res.status, 429);
  });

  test('unknown pages give 404', async () => {
    const res = await request('GET', '/no-such-page');
    assert.equal(res.status, 404);
  });
});