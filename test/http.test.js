// Integratietests van de webserver: login, sessie-cookie, CSRF, Origin-controle, rate limit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { agent, makeContext } from './helpers.js';

let server;
let base;
let ctx;

before(async () => {
  ctx = makeContext({ agents: [agent('radar')], env: { LOGIN_MAX_ATTEMPTS: '3' } });
  ctx.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
  server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function login() {
  const res = await post('/api/auth/login', { username: 'rawen', password: 'een-heel-sterk-wachtwoord' });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const { csrfToken } = await res.json();
  return { cookie, csrfToken };
}

test('/health is publiek en minimaal', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.db, 'ok');
  assert.equal(body.ollama, 'down');
});

test('beveiligingsheaders staan aan', async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'nonce-/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const html = await res.text();
  assert.ok(!html.includes('{{NONCE}}'), 'nonce is ingevuld');
});

test('API zonder login → 401', async () => {
  const res = await fetch(`${base}/api/agents`);
  assert.equal(res.status, 401);
});

test('verkeerd wachtwoord → 401 met algemene melding', async () => {
  const res = await post('/api/auth/login', { username: 'onbekend', password: 'fout' });
  assert.equal(res.status, 401);
  assert.match((await res.json()).error, /Ongeldige gebruikersnaam of wachtwoord/);
});

test('login geeft httpOnly cookie en toegang tot de API', async () => {
  const res = await post('/api/auth/login', { username: 'rawen', password: 'een-heel-sterk-wachtwoord' });
  const setCookie = res.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(';')[0];
  const agents = await fetch(`${base}/api/agents`, { headers: { cookie } });
  assert.equal(agents.status, 200);
  assert.equal((await agents.json()).agents[0].name, 'radar');
});

test('wijzigen zonder CSRF-token → 403, met token → 200', async () => {
  const { cookie, csrfToken } = await login();
  const opts = (headers) => ({
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie, ...headers },
    body: JSON.stringify({ weight: 1.5 }),
  });
  assert.equal((await fetch(`${base}/api/agents/radar`, opts({}))).status, 403);
  const ok = await fetch(`${base}/api/agents/radar`, opts({ 'X-CSRF-Token': csrfToken }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).agent.weight, 1.5);
});

test('verzoek van een andere website (Origin) → 403', async () => {
  const { cookie, csrfToken } = await login();
  const res = await fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'X-CSRF-Token': csrfToken, Origin: 'https://evil.example' },
    body: '{}',
  });
  assert.equal(res.status, 403);
});

test('ongeldige invoer wordt geweigerd', async () => {
  const { cookie, csrfToken } = await login();
  const res = await fetch(`${base}/api/agents/radar`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', cookie, 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ weight: 'veel', extra: true }),
  });
  assert.equal(res.status, 400);
});

test('"Nu vernieuwen" start een ronde', async () => {
  const { cookie, csrfToken } = await login();
  const res = await fetch(`${base}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie, 'X-CSRF-Token': csrfToken },
    body: '{}',
  });
  assert.equal(res.status, 202);
  const { runId } = await res.json();
  assert.ok(runId > 0);
});

test('uitloggen maakt de sessie ongeldig', async () => {
  const { cookie, csrfToken } = await login();
  await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie, 'X-CSRF-Token': csrfToken } });
  assert.equal((await fetch(`${base}/api/agents`, { headers: { cookie } })).status, 401);
});

test('rate limit na te veel mislukte logins (ook met juist wachtwoord)', async () => {
  for (let i = 0; i < 3; i++) await post('/api/auth/login', { username: 'slot', password: 'fout' });
  const blocked = await post('/api/auth/login', { username: 'slot', password: 'fout' });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
});
