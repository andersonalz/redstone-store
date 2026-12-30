require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const { Client } = require('pg');
const { chromium } = require('../../frontend/node_modules/@playwright/test');

(async () => {
  const database = new Client({ connectionString: process.env.DATABASE_URL });
  await database.connect();
  const adminId = randomUUID(), customerId = randomUUID(), otherId = randomUUID(), contactId = randomUUID();
  const email = `support-${customerId}@example.invalid`;
  const tokens = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
  let browser;
  try {
    for (const [index, id, role] of [[0, adminId, 'admin'], [1, customerId, 'customer'], [2, otherId, 'customer']]) {
      await database.query(`INSERT INTO users (id,email,full_name,password_hash,role,status) VALUES ($1,$2,'Support QA','unused-test-hash',$3,'active')`, [id, id === customerId ? email : `${id}@example.invalid`, role]);
      await database.query(`INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '10 minutes')`, [createHmac('sha256', process.env.SESSION_SECRET).update(tokens[index]).digest('hex'), id]);
    }
    await database.query(`INSERT INTO contact_messages(id,name,phone,subject,message,status) VALUES($1,'Support QA','09120000000','other','Support QA incoming message','new')`, [contactId]);
    const base = 'http://localhost:3000';
    const forbidden = await fetch(`${base}/api/admin/support`, { headers: { cookie: `arvico_session=${tokens[1]}` } });
    assert.equal(forbidden.status, 403);
    const anonymous = await fetch(`${base}/api/support/messages`); assert.equal(anonymous.status, 401);
    const noCsrf = await fetch(`${base}/api/admin/support/messages`, { method: 'POST', headers: { cookie: `arvico_session=${tokens[0]}`, 'Content-Type': 'application/json', origin: base }, body: '{}' });
    assert.equal(noCsrf.status, 401); assert.equal((await noCsrf.json()).code, 'CSRF_INVALID');
    browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
    const admin = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await admin.addCookies([{ name: 'arvico_session', value: tokens[0], url: base }]);
    const page = await admin.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}/admin/support`);
    await page.getByText('Support QA incoming message', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'پیام جدید', exact: true }).click();
    await page.getByLabel('جستجوی گیرنده').fill(email);
    await page.getByRole('button').filter({ hasText: email }).click();
    await page.getByLabel('موضوع', { exact: true }).fill('Support QA subject');
    await page.getByLabel('متن پیام').fill('Support QA private body');
    await page.getByRole('button', { name: 'ارسال به صندوق کاربر' }).click();
    await page.getByText('پیام در صندوق حساب کاربری گیرنده ثبت شد.', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Support QA subject' }).waitFor();
    const rows = await database.query('SELECT id FROM support_messages WHERE recipient_id=$1', [customerId]);
    assert.equal(rows.rows.length, 1);
    const leak = await fetch(`${base}/api/support/messages`, { headers: { cookie: `arvico_session=${tokens[2]}` } });
    assert.equal((await leak.json()).messages.length, 0);
    const customer = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await customer.addCookies([{ name: 'arvico_session', value: tokens[1], url: base }]);
    const inbox = await customer.newPage();
    await inbox.goto(`${base}/account/messages`);
    await inbox.getByRole('button').filter({ hasText: 'Support QA subject' }).click();
    await inbox.getByText('Support QA private body', { exact: true }).waitFor();
    await inbox.getByRole('button').filter({ hasText: 'خوانده‌شده' }).waitFor();
    await page.getByRole('button', { name: 'تازه‌سازی', exact: true }).click();
    await page.getByText(/خوانده‌شده در/).waitFor();
    await page.screenshot({ path: '../frontend/test-results/support-admin-desktop.png', fullPage: true });
    await page.getByRole('button', { name: 'پیام جدید', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Admin mobile overflow');
    await page.screenshot({ path: '../frontend/test-results/support-admin-mobile.png', fullPage: true });
    assert.ok(await inbox.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'User mobile overflow');
    await inbox.screenshot({ path: '../frontend/test-results/support-user-mobile.png', fullPage: true });
    await page.getByRole('link', { name: 'محصولات و موجودی' }).click();
    await page.getByRole('heading', { name: 'مدیریت محصولات', exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: inbox, compose, send, sent, user inbox, read receipt, admin navigation, mobile layout, auth and CSRF guards');
  } finally {
    if (browser) await browser.close();
    await database.query('DELETE FROM support_messages WHERE sender_id=$1 OR recipient_id=ANY($2::uuid[])', [adminId, [customerId, otherId]]);
    await database.query('DELETE FROM contact_messages WHERE id=$1', [contactId]);
    await database.query('DELETE FROM sessions WHERE user_id=ANY($1::uuid[])', [[adminId, customerId, otherId]]);
    await database.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [[adminId, customerId, otherId]]);
    await database.end();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
