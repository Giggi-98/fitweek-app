// Uso senza server (F2, D-100): un'installazione nuova dell'app sceglie "Usa senza server" e lavora solo sul telefono.
// Il server di prova non deve ricevere nessuna richiesta: ogni chiamata verso di lui viene contata e bloccata.
// Il plugin SQLite non c'è (pagine nel browser): i dati stanno in localStorage, con le stesse regole di localserver.js.
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const APP = process.env.E2E_APP_URL || 'http://127.0.0.1:18090';
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'dark' });
  // App Android simulata, con la finestra "Salva" di Android (FileSave) che tiene il file scritto
  await ctx.addInitScript(() => {
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { App: { getInfo: async () => ({ id: 'app.fitweek.personal.next', version: 'e2e', build: '1' }), addListener: () => ({ remove() {} }) }, FileSave: { save: async ({ name, text }) => ((window.__saved = { name, text }), { saved: true }) } },
    };
  });
  const toServer = [];
  await ctx.route(`${B}/**`, (r) => (toServer.push(r.request().method() + ' ' + new URL(r.request().url()).pathname), r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => import('/static/js/api.js').then((a) => a.request(p, { method: m, body: b })), [path, method, body]);

  try {
    // benvenuto dell'app senza server (1.31): "Inizia" sceglie l'uso sul telefono, poi il primo avvio guidato
    await page.goto(APP);
    await page.waitForSelector('#setup [data-s=start]');
    await page.screenshot({ path: `${SHOTS}/nosrv-welcome.png` });
    await page.click('#setup [data-s=start]');
    await page.waitForSelector('#setup-form');
    await page.click('#setup button[type=submit]'); // preferenze: quelle proposte
    await page.click('#setup [data-s=later]'); // programma: più tardi
    await page.click('#setup [data-s=finish]');
    await page.waitForSelector('#shell:not(.hidden)');
    const fresh = (await api('/api/state')).data;
    check('Senza server: si entra senza password, con un\'installazione nuova', fresh.authorProgram === false && JSON.stringify(fresh.routines) === '{"A":[]}', JSON.stringify(fresh.routines));

    // Un programma con un esercizio, scritto come lo scrive l'app (PUT dello stato con la versione)
    const st = await api('/api/state');
    st.data.routines.A = [{ id: 'n-squat', name: 'Squat', reps: '5', sets: [3] }];
    await api('/api/state', 'PUT', st);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    check('Senza server: alla riapertura l\'app entra da sola, senza accesso né benvenuto', await page.locator('#login').isHidden() && await page.locator('#setup').isHidden());

    await page.evaluate(() => { location.hash = '#training'; });
    await page.click('#content [data-start]:not([disabled])');
    await page.waitForSelector('#ex-n-squat #lg-editor');
    await page.fill('#lg-kg', '60');
    await page.fill('#lg-reps', '5');
    await page.click('[data-record]');
    await page.waitForSelector('#ex-n-squat .lg-set:not(.saving):not(.error)');
    await page.waitForSelector('#sync[data-state=ok]', { state: 'attached' }); // in seduta la testata con #sync è nascosta
    // "Termina allenamento" dal menu della seduta (la serie prevista resta aperta), poi la conferma
    await page.click('[data-session-menu]');
    await page.click('#modal [data-m=finish]');
    await page.locator('#modal-title', { hasText: 'Termina allenamento' }).waitFor();
    await page.click('#modal [data-m=finish]');
    await page.waitForSelector('[data-close-summary]');
    await page.click('[data-close-summary]');
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    const done = (await api('/api/v1/workout-sessions?status=done')).items;
    const set = done[0]?.sets?.[0];
    check('Senza server: seduta, serie e fine restano sul telefono dopo la riapertura',
      done.length === 1 && set?.kg === 60 && set?.reps === 5 && done[0].duration_min != null, JSON.stringify(done[0]?.sets));
    const today = await api('/api/v1/today');
    check('Senza server: Oggi sa che la giornata è fatta', today.done_today.length === 1 && !today.active_session);

    await page.click('#sync');
    const status = await page.textContent('#modal-body');
    await page.click('#modal [data-m=close]');
    check('Stato dei dati: "Senza server" e tutto salvato sul telefono', /Senza server/.test(status) && /Tutto salvato sul telefono/.test(status), status.slice(0, 120));

    await page.goto(`${APP}/#settings`);
    await page.waitForSelector('#shell:not(.hidden)');
    await page.waitForSelector('#content [data-section=data]');
    const sessionsPanel = await page.locator('[data-action=logout], [data-section=access]').count() + (await page.locator('#logout').isVisible() ? 1 : 0);
    await page.click('#content [data-section=data]');
    await page.click('[data-local-backup]');
    await page.locator('#toast', { hasText: 'Backup esportato' }).waitFor();
    const saved = await page.evaluate(() => window.__saved);
    const file = JSON.parse(saved.text);
    await page.screenshot({ path: `${SHOTS}/nosrv-data.png`, fullPage: true });
    check('Backup senza server: file v6 salvato con la finestra di Android, con la seduta e il programma',
      /^fitweek-backup-\d{8}\.json$/.test(saved.name) && file.format === 'fitweek-backup-v6' && file.workout_sessions.length === 1 && file.data.routines.A[0].id === 'n-squat', saved.name);
    check('Senza server: niente uscita né elenco dei dispositivi', sessionsPanel === 0);

    // ripristino sul telefono (D-107): un file con una serie impossibile non cambia nulla; quello buono sostituisce e
    // lascia una copia dei dati di prima, a cui si torna
    page.on('dialog', (d) => d.accept());
    const broken = JSON.parse(saved.text);
    broken.workout_sessions[0].sets[0].reps = 9000;
    await page.setInputFiles('#import-file', { name: 'rotto.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(broken)) });
    await page.click('[data-import-backup]');
    await page.locator('#toast', { hasText: 'File non valido, nulla è cambiato' }).waitFor();
    const other = { ...file, workout_sessions: [] };
    await page.setInputFiles('#import-file', { name: 'vuoto.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(other)) });
    await page.click('[data-import-backup]');
    await page.locator('#toast', { hasText: 'Backup ripristinato' }).waitFor();
    const emptied = (await api('/api/v1/workout-sessions?status=done')).items.length;
    await page.click('[data-undo-restore]');
    await page.locator('#toast', { hasText: 'Rimessi i dati di prima' }).waitFor();
    const back = (await api('/api/v1/workout-sessions?status=done')).items;
    check('Ripristino sul telefono: file rotto rifiutato, copia dei dati di prima e ritorno', emptied === 0 && back.length === 1 && back[0].sets[0].kg === 60, `${emptied} → ${back.length}`);

    check('Senza server: nessuna richiesta al server', toServer.length === 0, toServer.slice(0, 5).join(', '));
    check('Nessun errore JavaScript', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) {
    check('flusso senza server completato', false, e.message.split('\n')[0]);
    await page.screenshot({ path: `${SHOTS}/nosrv-error.png`, fullPage: true }).catch(() => {});
  }
  await browser.close();
  console.log(out.join('\n'));
  process.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);
})();
