// Server facoltativo (D-105): un telefono usato senza server si collega al server di prova vuoto. Dati con id,
// revisioni e scelte della seduta sul server; credenziali scadute che non fermano l'allenamento; server ripristinato
// che sospende l'invio finché l'utente non decide.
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
  // scripts/e2e.sh mette nel server di prova la scheda del PDF: qui il server deve essere un'installazione nuova
  const fresh = await server('/api/state');
  await pc.put('/api/state', { data: { version: fresh.version, data: { ...fresh.data, routines: { A: [] }, authorProgram: false } } });

  try {
    // benvenuto (1.31): "Inizia" sceglie l'uso sul telefono, il primo avvio si chiude con "più tardi"
    await page.goto(APP);
    await page.click('#setup [data-s=start]');
    await page.click('#setup button[type=submit]');
    await page.click('#setup [data-s=later]');
    await page.click('#setup [data-s=finish]');
    await page.waitForSelector('#shell:not(.hidden)');
    const st = await api('/api/state');
    st.data.routines.A = [{ id: 'p-row', name: 'Rematore', reps: '8', sets: [2] }, { id: 'p-curl', name: 'Curl', reps: '10', sets: [2] }];
    await api('/api/state', 'PUT', st);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.evaluate(() => { location.hash = '#training'; });
    await page.click('#content [data-start]:not([disabled])');
    await page.waitForSelector('#ex-p-row #lg-editor[data-idx="1"]');
    await page.fill('#lg-kg', '40');
    await page.fill('#lg-reps', '8');
    await page.click('[data-record]');
    await page.waitForSelector('#ex-p-row .lg-set:not(.saving):not(.error)');
    await page.waitForSelector('#sync[data-state=ok]', { state: 'attached' }); // in seduta la testata con #sync è nascosta
    const local = (await api('/api/v1/today')).active_session;
    await api(`/api/v1/workout-sessions/${local.id}/layout`, 'PUT', { changes: { 'later.p-curl': true } });
    const before = await api(`/api/v1/workout-sessions/${local.id}`);
    check('Prima del collegamento il server è vuoto', (await server('/api/v1/sync/info')).empty === true);

    await page.goto(`${APP}/#settings`);
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('#content [data-section=data]');
    await page.click('[data-pair]');
    await page.fill('#pair-url', B);
    await page.fill('#pair-pw', 'sbagliata');
    await page.click('#modal [data-m=check]');
    await page.locator('#modal [role=alert]', { hasText: /password|Password|credenziali|401/i }).waitFor();
    check('Password sbagliata: resta nella finestra con l\'errore', true);
    await page.fill('#pair-pw', PW);
    await page.click('#modal [data-m=check]');
    await page.locator('#modal-title', { hasText: 'Trasferire i dati?' }).waitFor();
    const preview = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/pairing-preview.png` });
    check('Anteprima: destinazione e categorie', preview.includes(B) && /Sedute/.test(preview) && /Serie/.test(preview) && /Programmi/.test(preview), preview.slice(0, 160));
    await page.click('#modal [data-m=go]');
    await page.locator('#modal-title', { hasText: 'Collegato' }).waitFor();
    await page.click('#modal [data-m=reload]');
    await page.waitForSelector('#shell:not(.hidden)');

    const there = await server(`/api/v1/workout-sessions/${local.id}`);
    const set = there.sets?.[0];
    check('Sul server: stessa seduta, stessa serie con il suo id, stesse scelte e revisione',
      set?.set_id === before.sets[0].set_id && set?.kg === 40 && there.layout?.v?.['later.p-curl'] === true && there.rev === before.rev, JSON.stringify({ rev: there.rev, was: before.rev, layout: there.layout }));
    check('Sul server: il programma del telefono', (await server('/api/state')).data.routines.A[0].id === 'p-row');
    check('Dopo il collegamento l\'app usa il server', await page.evaluate(() => localStorage.getItem('fitweek.localOnly.v1')) === null && (await server('/api/v1/sync/info')).empty === false);

    // credenziali scadute: il token non vale più, ma l'app si apre sulla copia e registra lo stesso
    await page.evaluate(() => localStorage.setItem('fitweek.token.v1', JSON.stringify('scaduto')));
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.evaluate(() => { location.hash = '#log'; }); // la seduta aperta
    await page.waitForSelector('#ex-p-row #lg-editor[data-idx="2"]');
    await page.fill('#lg-kg', '42');
    await page.fill('#lg-reps', '8');
    await page.click('[data-record]');
    await page.waitForSelector('#ex-p-row .lg-set >> nth=1');
    await page.evaluate(() => { location.hash = '#training'; }); // #sync sta nella testata, fuori dalla seduta
    await page.locator('#sync', { hasText: 'Invio sospeso' }).waitFor();
    await page.click('#sync');
    const held = await page.textContent('#modal-body');
    check('Credenziali scadute: si continua, l\'invio è sospeso e lo dice', /Invio al server sospeso/.test(held) && /accesso al server è scaduto/i.test(held), held.slice(0, 160));
    check('Credenziali scadute: la serie non è ancora sul server', (await server(`/api/v1/workout-sessions/${local.id}`)).sets.length === 1);
    await page.click('#modal [data-m=login]');
    await page.waitForSelector('#login:not(.hidden)');
    await page.fill('#pw', PW);
    await page.click('#login-form button');
    await page.waitForSelector('#shell:not(.hidden)');
    await page.waitForSelector('#sync[data-state=ok]', { timeout: 15000 });
    check('Dopo il nuovo accesso la serie rimasta parte', (await server(`/api/v1/workout-sessions/${local.id}`)).sets.length === 2);

    // il server viene ripristinato da un backup: generazione nuova, l'invio si ferma
    const backup = await server('/api/backup');
    const gen = (await server('/api/v1/sync/info')).generation;
    await pc.post('/api/v1/restore', { data: backup });
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.locator('#sync', { hasText: 'Invio sospeso' }).waitFor();
    await page.click('#sync');
    const restored = await page.textContent('#modal-body');
    check('Server ripristinato: l\'invio si sospende e chiede', (await server('/api/v1/sync/info')).generation === gen + 1 && /ripristinato da un backup/.test(restored), restored.slice(0, 160));
    await page.click('#modal [data-m=resume]');
    await page.locator('#modal-body', { hasText: 'Invio al server sospeso' }).waitFor({ state: 'hidden' });
    check('"Invia comunque": il collegamento accetta la nuova generazione', await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.serverLink.v1')).generation) === gen + 1 && await page.evaluate(() => localStorage.getItem('fitweek.replicationHold.v1')) === null);
    await page.click('#modal [data-m=close]');

    // stesso server a un altro indirizzo (P3.19, es. HTTPS da fuori casa): si usa solo se è lo stesso archivio
    const other = B.replace('127.0.0.1', 'localhost');
    await page.goto(`${APP}/#settings`);
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('#content [data-section=data]');
    await page.click('[data-server-address]');
    await page.fill('#srv-url', APP); // risponde, ma non è un server FitWeek
    await page.click('#modal [data-m=save]');
    await page.locator('#modal [role=alert]', { hasText: /\S/ }).waitFor();
    check('Indirizzo di un altro servizio: resta quello di prima', await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.server.v1'))) === B);
    // come fuori casa: l'indirizzo attuale non risponde e il telefono non ha un collegamento salvato (accesso con
    // password): il nuovo indirizzo vale se accetta l'accesso del telefono
    const link = await page.evaluate(() => localStorage.getItem('fitweek.serverLink.v1'));
    await page.evaluate(() => localStorage.removeItem('fitweek.serverLink.v1'));
    await page.route(`${B}/api/v1/sync/info`, (r) => r.abort());
    await page.fill('#srv-url', other);
    await Promise.all([page.waitForEvent('load'), page.click('#modal [data-m=save]')]);
    await page.unroute(`${B}/api/v1/sync/info`);
    await page.evaluate((l) => localStorage.setItem('fitweek.serverLink.v1', l), link);
    await page.waitForSelector('#shell:not(.hidden)');
    await page.waitForSelector('#sync[data-state=ok]', { state: 'attached', timeout: 15000 });
    check('Stesso server a un altro indirizzo, quello attuale irraggiungibile: l\'app lo usa, accesso e dati restano',
      await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.server.v1'))) === other && (await api(`/api/v1/workout-sessions/${local.id}`)).sets.length === 2);

    // scollegare: i dati di adesso restano sul telefono, che continua senza server; sul server non si cancella nulla
    await page.goto(`${APP}/#settings`);
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('#content [data-section=data]');
    page.once('dialog', (d) => d.accept());
    await Promise.all([page.waitForEvent('load'), page.click('[data-unpair]')]); // l'app si riapre senza server
    await page.waitForSelector('#shell:not(.hidden)');
    const mine = await api(`/api/v1/workout-sessions/${local.id}`);
    check('Scollegato: il telefono è senza server e ha le serie di adesso', await page.evaluate(() => localStorage.getItem('fitweek.localOnly.v1')) !== null && mine.sets.length === 2 && await page.evaluate(() => localStorage.getItem('fitweek.serverLink.v1')) === null, JSON.stringify(mine.sets?.length));
    check('Scollegato: sul server i dati restano', (await server(`/api/v1/workout-sessions/${local.id}`)).sets.length === 2);

    check('Nessun errore JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('flusso di collegamento completato', false, e.message.split('\n')[0] + ' | ' + errors.join(' | '));
    await page.screenshot({ path: `${SHOTS}/pairing-error.png`, fullPage: true }).catch(() => {});
  }
  await browser.close();
  console.log(out.join('\n'));
  process.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);
})();
