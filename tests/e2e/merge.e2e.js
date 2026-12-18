// Unione (D-106): un telefono usato senza server si collega a un server che ha già dati (la scheda del PDF messa da
// scripts/e2e.sh e una seduta fatta dal computer). Sul server resta il suo programma, quello del telefono si aggiunge
// tra i salvati, le sedute di entrambi restano.
const { chromium, devices, request: http } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const APP = process.env.E2E_APP_URL || 'http://127.0.0.1:18090';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  await ctx.addInitScript(() => {
    window.Capacitor = { isNativePlatform: () => true, Plugins: { App: { getInfo: async () => ({ id: 'app.fitweek.personal.next', version: 'e2e', build: '1' }), addListener: () => ({ remove() {} }) } } };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|401/.test(m.text())) errors.push(m.text()); });
  page.on('response', async (r) => { if (r.status() === 422) errors.push(`422 ${new URL(r.url()).pathname}: ${(await r.text().catch(() => '')).slice(0, 400)}`); });
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => import('/static/js/api.js').then((a) => a.request(p, { method: m, body: b })), [path, method, body]);
  // il server visto da un altro dispositivo (il computer)
  const pc = await http.newContext({ baseURL: B, extraHTTPHeaders: { Origin: B } });
  await pc.post('/api/login', { data: { password: PW } });
  const server = async (path) => (await pc.get(path)).json();

  try {
    const before = await server('/api/state');
    await pc.post('/api/v1/workout-sessions', { data: { id: 'pc-1', routine: 'A', week: 1, date: '2026-12-01' } });
    // benvenuto (1.31): "Inizia" sceglie l'uso sul telefono, il primo avvio si chiude con "più tardi"
    await page.goto(APP);
    await page.click('#setup [data-s=start]');
    await page.click('#setup button[type=submit]');
    await page.click('#setup [data-s=later]');
    await page.click('#setup [data-s=finish]');
    await page.waitForSelector('#shell:not(.hidden)');
    const st = await api('/api/state');
    st.data.routines.A = [{ id: 'm-row', name: 'Rematore', reps: '8', sets: [2] }];
    st.data.programName = 'Programma del telefono';
    await api('/api/state', 'PUT', st);
    await api('/api/v1/workout-sessions', 'POST', { id: 'ph-1', routine: 'A', week: 1, date: '2026-12-02' });
    await api('/api/v1/workout-sessions/ph-1/sets/m-row/1', 'PUT', { kg: 30, reps: 8, completed: true, kind: 'normal' });

    await page.goto(`${APP}/#settings`);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('#content [data-section=data]');
    await page.click('[data-pair]');
    await page.fill('#pair-url', B);
    await page.fill('#pair-pw', PW);
    await page.click('#modal [data-m=check]');
    await page.locator('#modal-title', { hasText: 'Unire i dati?' }).waitFor();
    const preview = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/merge-preview.png` });
    check('Anteprima: il server ha già dati, si spiega cosa resta e cosa si aggiunge', /contiene già/.test(preview) && /restano programma in uso/.test(preview) && /Nulla viene eliminato/.test(preview), preview.slice(0, 200));
    await page.click('#modal [data-m=go]');
    await page.locator('#modal-title', { hasText: 'Collegato' }).waitFor();
    await page.click('#modal [data-m=reload]');
    await page.waitForSelector('#shell:not(.hidden)');

    const after = await server('/api/state');
    check('Sul server: il programma in uso resta quello del server', JSON.stringify(after.data.routines) === JSON.stringify(before.data.routines));
    check('Sul server: il programma del telefono tra i salvati', (after.data.programs || []).some((p) => p.name === 'Programma del telefono' && p.routines.A[0].id === 'm-row'), JSON.stringify((after.data.programs || []).map((p) => p.name)));
    const ids = (await server('/api/v1/workout-sessions')).items.map((s) => s.id).sort();
    check('Sul server: le sedute di entrambi', JSON.stringify(ids) === JSON.stringify(['pc-1', 'ph-1']), ids.join(','));
    check('Nessun errore JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('unione completata', false, e.message.split('\n')[0] + ' | ' + errors.join(' | '));
    await page.screenshot({ path: `${SHOTS}/merge-error.png`, fullPage: true }).catch(() => {});
  }
  await browser.close();
  console.log(out.join('\n'));
  process.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);
})();
