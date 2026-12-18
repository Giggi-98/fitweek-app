// Test end-to-end della copia locale (1.12): l'app autonoma risponde da sola alle letture quando il server
// non c'è, con le modifiche in coda già applicate, e dà gli stessi risultati del server sugli stessi dati.
// Pagine servite da un'altra origine, come nell'APK. Esecuzione: E2E_ONLY=localfirst scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const APP = process.env.E2E_APP_URL || 'http://127.0.0.1:18090';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
/** JSON con le chiavi in ordine: due risposte uguali nei contenuti danno la stessa stringa. */
const canon = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'dark' });
  // Simula il plugin nativo Android Keystore (SecureToken) nell'APK: il token vive nel Keystore e non in localStorage.
  await ctx.addInitScript(() => {
    window.__keystore = { token: sessionStorage.getItem('__e2e_ks_token') || null };
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        SecureToken: {
          get: async () => ({ value: window.__keystore.token }),
          set: async ({ value }) => {
            window.__keystore.token = value || null;
            if (value) sessionStorage.setItem('__e2e_ks_token', value);
            else sessionStorage.removeItem('__e2e_ks_token');
          },
          clear: async () => {
            window.__keystore.token = null;
            sessionStorage.removeItem('__e2e_ks_token');
          },
        },
      },
    };
  });
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  global.__errors = errors;
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });

  // Telefono senza token: prima il benvenuto, poi "Ho già i miei dati su un server" porta all'accesso con l'indirizzo
  await page.goto(APP);
  await page.click('#setup [data-s=server]');
  await page.waitForSelector('#server-field:not(.hidden)');
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  const token = await page.evaluate(() => window.__keystore.token);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: APP };
  const server = async (path, method = 'GET', data) => (await ctx.request.fetch(B + path, { method, headers, data })).json();

  // Dati di partenza sul server: promemoria di oggi già passati (pesata, uno spuntino legacy, sonno saltato), pasti
  // legacy (l'API e la copia locale li gestiscono ancora finché F2 non li sposta, D-049), sonno di ieri, pesata, una
  // seduta conclusa.
  const { date: today, weekday, program_week: week } = await server('/api/v1/today');
  // Pasti legacy: l'API non li scrive più (D-051), entrano solo da un backup, come in un'installazione esistente.
  const meal = (id, slot, extra) => ({ id, date: today, slot, status: 'eaten', description: '', template_id: null, kcal: null, protein_g: null, nutrition_source: null, note: '', logged_at: `${today}T10:00:00+01:00`, items: [], ...extra });
  await server('/api/v1/restore', 'POST', { ...(await server('/api/backup')), meal_logs: [
    meal('e2e-snack-log', 'snack', { description: '1.5× Yogurt greco + Miele', kcal: 206.5, protein_g: 15.5, nutrition_source: 'estimate', items: [
      { name: 'Yogurt greco', category: 'altro', qty: 1.5, kcal: 97, protein_g: 10.3, nutrition_source: 'label', takeaway: false },
      { name: 'Miele', category: 'altro', qty: 1, kcal: 61, protein_g: null, nutrition_source: 'estimate', takeaway: false }] }),
    meal('e2e-novalues', 'other', { description: 'Caffè al bar' })] });
  for (const r of (await server('/api/v1/reminders')).items) await server(`/api/v1/reminders/${r.id}`, 'PUT', { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false });
  const weigh = { weekday, time: '00:01', kind: 'weigh_in', slot: null, title: 'Pesata di prova', action: 'log_weight', enabled: true };
  await server('/api/v1/reminders/e2e-weigh', 'PUT', weigh);
  await server('/api/v1/reminders/e2e-snack', 'PUT', { ...weigh, time: '00:02', kind: 'meal', slot: 'snack', title: 'Spuntino di prova', action: 'log_meal' });
  // promemoria saltato di tipo "Altro": uno di tipo sonno prenderebbe il posto della riga Sonno in Oggi (todayList)
  await server('/api/v1/reminders/e2e-bed', 'PUT', { ...weigh, time: '00:03', kind: 'sleep', title: 'A letto', action: 'none' });
  await server('/api/v1/reminders/e2e-bed/ack', 'PUT', { date: today, status: 'dismissed' });
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
  await server(`/api/v1/sleep/${yesterday}`, 'PUT', { bed_time: '00:40', wake_time: '07:25' });
  await server(`/api/v1/health-days/${today}`, 'PUT', { steps: 6500, resting_hr: 62 });
  await server('/api/v1/workout-sessions', 'POST', { id: 'e2e-done', routine: 'A', week, date: today });
  await server('/api/v1/workout-sessions/e2e-done/sets/a1/1', 'PUT', { kg: 40, reps: 10 });
  await server('/api/v1/workout-sessions/e2e-done', 'PATCH', { status: 'done', duration_min: 55 });
  const st = await server('/api/state');
  st.data.weights.push({ id: 'e2e-w', date: today, weight: 89.6, waist: null, note: '' });
  await server('/api/state', 'PUT', { version: st.version, data: st.data });
  await page.reload();
  await page.waitForSelector('.today-list [data-agenda]');

  // 1. Stessi dati, stessa risposta: agenda e riepilogo ricostruiti sul telefono contro quelli del server
  const parity = await page.evaluate(async () => {
    const { request } = await import('/static/js/api.js');
    const { readLocal, normalizeDb } = await import('/static/js/local.js');
    const fresh = (path) => request(path, { fresh: true });
    const [snap, state, sessions, agenda, weekly, sleep, health] = await Promise.all([
      fresh('/api/v1/sync/snapshot'), fresh('/api/state'), fresh('/api/v1/workout-sessions?limit=200'), fresh('/api/v1/agenda'), fresh('/api/v1/weekly-summary'), fresh('/api/v1/sleep'), fresh('/api/v1/health-days')]);
    const local = (path) => readLocal(path, normalizeDb(snap), { state: state.data, sessions: sessions.items, now: new Date() });
    const noDue = (a) => ({ ...a, items: a.items.map(({ due_at, ...i }) => i) }); // il server lo scrive con il fuso, il telefono in ora locale
    return { agenda: [noDue(agenda), noDue(local('/api/v1/agenda'))], weekly: [weekly, local('/api/v1/weekly-summary')], sleep: [sleep, local('/api/v1/sleep')],
      health: [health, local('/api/v1/health-days')] };
  });
  for (const [name, label] of [['agenda', 'agenda di oggi'], ['weekly', 'riepilogo settimanale'], ['sleep', 'sonno e medie'], ['health', 'passi e battito a riposo']]) {
    const [fromServer, fromPhone] = parity[name].map(canon);
    check(`telefono = server: ${label}`, fromServer === fromPhone, fromServer === fromPhone ? '' : `server ${fromServer.slice(0, 400)} ≠ telefono ${fromPhone.slice(0, 400)}`);
  }
  check('i dati di prova coprono fatto, saltato, seduta e pesata', parity.agenda[0].items.some((i) => i.state === 'done' && i.meal_id) && parity.agenda[0].items.some((i) => i.state === 'skipped') && parity.weekly[0].totals.workouts_done === 1 && parity.weekly[0].totals.weigh_ins === 1);

  // 2. Senza rete: registrare la notte dalla riga Sonno di Oggi (Allenamento)
  await page.route(`${B}/**`, (r) => r.abort());
  await page.click('[data-sleep]');
  await page.waitForSelector('#modal[open] #sl-bed');
  await page.fill('#sl-bed', '23:30');
  await page.fill('#sl-wake', '07:00');
  await page.click('#modal [data-m=save]');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.locator('#sync', { hasText: 'Offline' }).waitFor();
  await page.locator('[data-sleep]', { hasText: '23:30' }).waitFor({ timeout: 5000 });
  check('senza rete: la notte registrata compare subito in Oggi', /07:00/.test(await page.textContent('[data-sleep]')));

  // 3. Senza rete: rinominare un promemoria (prima serviva il server) da Impostazioni → Promemoria
  await page.click('.topbar [data-view=settings]');
  await page.click('#content [data-section=reminders]');
  await page.waitForSelector('[data-rem-edit="e2e-weigh"]');
  check('i promemoria legacy dei pasti non sono elencati', !(await page.locator('[data-rem-edit="e2e-snack"]').count()));
  await page.click('[data-rem-edit="e2e-weigh"]');
  await page.fill('#rf-title', 'Pesata rinominata');
  await page.click('#modal-body [data-m=save]');
  await page.locator('#toast', { hasText: 'Promemoria salvato' }).waitFor();
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.locator('[data-rem-edit="e2e-weigh"]', { hasText: 'Pesata rinominata' }).waitFor({ timeout: 5000 });
  check('senza rete: il promemoria modificato resta a schermo', /Pesata rinominata/.test(await page.textContent('[data-rem-edit="e2e-weigh"]')));
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.workoutQueue.v1')).map((o) => `${o.method} ${o.path.split('/').slice(3, 4)[0]}`));
  check('le scritture sono in coda, nessuna persa', queued.filter((q) => q === 'PUT sleep').length === 1 && queued.includes('PUT reminders'), queued.join(', '));
  check('sul server non è ancora arrivato nulla', !(await server('/api/v1/sleep')).items.some((n) => n.date === today) && (await server('/api/v1/reminders')).items.find((r) => r.id === 'e2e-weigh').title === 'Pesata di prova');

  // 4. Riavvio senza rete: tutto ciò che è stato fatto sul telefono c'è ancora
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.click('.bottom-nav [data-view=training]');
  await page.locator('.today-list [data-agenda]', { hasText: 'Pesata rinominata' }).waitFor({ timeout: 8000 });
  await page.locator('[data-sleep]', { hasText: '23:30' }).waitFor({ timeout: 5000 });
  check('riavvio senza rete: promemoria rinominato e notte in coda ancora a schermo', /Offline/.test(await page.textContent('#sync .sync-text')), await page.textContent('#sync .sync-text'));
  check('riavvio senza rete: lo spuntino legacy non compare nella giornata', !(await page.locator('.today-list', { hasText: 'Spuntino di prova' }).count()));
  await page.screenshot({ path: `${SHOTS}/v112-5-offline.png`, fullPage: true });

  // 5. Torna la rete: il server riceve tutto e diventa uguale al telefono
  await page.unroute(`${B}/**`);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 20000 });
  const night = (await server('/api/v1/sleep')).items.find((n) => n.date === today);
  check('ritorno online: notte e promemoria sul server', night && night.bed_time === '23:30' && (await server('/api/v1/reminders')).items.find((r) => r.id === 'e2e-weigh').title === 'Pesata rinominata', JSON.stringify(night));
  await page.locator('.today-list [data-agenda]', { hasText: 'Pesata rinominata' }).waitFor();
  check('dopo l\'allineamento la coda è vuota e la giornata non cambia', (await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.workoutQueue.v1')).length)) === 0 && (await page.locator('[data-sleep]', { hasText: '23:30' }).count()) === 1);

  // D-090: il diario dice come ha lavorato l'app senza server (solo conteggi e percorsi)
  const diary = await page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.applog.v1') || '[]').filter((e) => e.source === 'local' || e.source === 'queue'));
  const said = diary.map((e) => e.message).join(' | ');
  check('Diario (D-090): avvio con la copia, senza rete, ritorno con le letture servite dal telefono, coda inviata',
    /Avvio con la copia dei dati/.test(said) && /Senza rete: l'app risponde dal telefono/.test(said) && /Rete tornata dopo \d+ min: [1-9]\d* letture dalla copia dei dati/.test(said) && /Inviate [2-9]\d* modifiche rimaste sul telefono/.test(said)
      && !diary.some((e) => /Pesata rinominata|23:30/.test(e.message + e.detail)), said.slice(0, 600));

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n').slice(0, 4).join(' / '), '| errori della pagina:', (global.__errors || []).join(' | ') || 'nessuno');
  await global.__page?.screenshot({ path: SHOTS + '/v112-local-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
