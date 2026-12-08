// Affidabilità delle scritture: nessuna modifica va persa per errori del server, rifiuti o memoria piena.
// Esecuzione: scripts/e2e.sh (oppure E2E_ONLY=reliability scripts/e2e.sh)
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
const SETS = '**/api/v1/workout-sessions/*/sets/**';
const STATE = '**/api/state';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  const page = await ctx.newPage();
  // Diagnosi del blocco raro dopo l'uscita (pagina ferma su "Caricamento…" dopo il ricaricamento): richieste in
  // sospeso, navigazioni, moduli arrivati e stato della pagina, stampati solo se il test si ferma.
  global.__pending = new Map(); global.__nav = [];
  page.on('request', (r) => global.__pending.set(r, `${r.method()} ${r.url()}`));
  page.on('requestfinished', (r) => { global.__pending.delete(r); global.__nav.push(`ok ${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`); });
  page.on('requestfailed', (r) => { global.__pending.delete(r); global.__nav.push(`FAILED ${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')} ${r.failure()?.errorText}`); });
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) global.__nav.push(`${new Date().toISOString().slice(11, 23)} ${f.url()}`); });
  page.on('console', (m) => global.__nav.push(`console ${m.type()}: ${m.text().slice(0, 120)}`));
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const server = (path) => page.evaluate((p) => fetch(p).then((r) => r.json()), path);
  const local = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  const online = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
  const json = (status, body) => (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const onlyPut = (handler) => (route) => (route.request().method() === 'PUT' ? handler(route) : route.continue());
  // Una pesata in un giorno passato (`back` giorni fa) scrive lo stato a blob, come prima la lista della spesa (D-049).
  const addWeighIn = async (back, note) => {
    await page.click('.bottom-nav [data-view=progress]');
    await page.click('#content [data-tab=weight]');
    if (!(await page.locator('#w-kg').isVisible())) await page.click('#content details.free summary');
    await page.selectOption('#w-date', { index: back });
    await page.fill('#w-kg', '81');
    await page.fill('#w-note', note);
    await page.click('#weight-form button[type=submit]');
  };
  const notes = async () => (await server('/api/state')).data.weights.map((w) => w.note);


  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  // Isola il test dall'ora reale: niente popup dei promemoria.
  await page.evaluate(async () => {
    const { items } = await fetch('/api/v1/reminders').then((r) => r.json());
    for (const r of items) await fetch(`/api/v1/reminders/${r.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false }) });
  });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');

  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await page.click('[data-start]');
  await page.waitForSelector('#sync[data-state=ok]');
  const rows = page.locator('#ex-a1 .set-row');

  // 1. Il server risponde 500 a lungo: la serie resta in coda, non viene mai scartata, e arriva quando si riprende
  await page.route(SETS, json(500, { detail: 'errore interno' }));
  await rows.nth(0).locator('[data-field=kg]').fill('40');
  await rows.nth(0).locator('[data-field=reps]').fill('9');
  await rows.nth(0).locator('[data-check]').click();
  for (let i = 0; i < 10; i++) { // ben oltre i 6 tentativi dopo i quali prima veniva buttata
    await online();
    await page.waitForTimeout(150);
  }
  check('errori 500 ripetuti: la serie resta in coda', (await local('fitweek.workoutQueue.v1')).length === 1 && !(await local('fitweek.rejected.v1'))?.length);
  check('errori 500 ripetuti: indicatore "Non salvato"', (await page.getAttribute('#sync', 'data-state')) === 'error');
  await page.unroute(SETS);
  await online();
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  check('il server si riprende: la serie arriva', (await server('/api/v1/today')).active_session.sets.length === 1);

  // 2. Rifiuto definitivo (4xx): la modifica finisce in "Modifiche non inviate", da cui si può riprovare
  await page.route(SETS, json(422, { detail: 'Serie non valida' }));
  await rows.nth(1).locator('[data-check]').click();
  await page.locator('#toast', { hasText: 'Impostazioni' }).waitFor();
  const rejected = await local('fitweek.rejected.v1');
  check('rifiuto 422: operazione messa da parte, coda libera', rejected.length === 1 && rejected[0].method === 'PUT' && (await local('fitweek.workoutQueue.v1')).length === 0);
  await page.unroute(SETS);
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=data]');
  await page.waitForSelector('#not-sent');
  await page.screenshot({ path: `${SHOTS}/rel-1-not-sent.png`, fullPage: true });
  await page.click('#not-sent [data-rejected-op=retry]');
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  check('riprova dalla lista: la serie arriva', (await server('/api/v1/today')).active_session.sets.length === 2);
  check('lista "non inviate" svuotata', (await page.locator('#not-sent').count()) === 0);

  // 3. Stato (pesate): errore 503 → la modifica sopravvive alla ricarica e parte da sola
  await page.route(STATE, onlyPut(json(503, { detail: 'non disponibile' })));
  await addWeighIn(1, 'Nota 503');
  await page.locator('#toast', { hasText: 'restano su questo dispositivo' }).waitFor();
  check('503 sullo stato: modifica in attesa sul dispositivo', Boolean(await local('fitweek.statePending.v1')));
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  check('503 sullo stato: dopo la ricarica la pesata c\'è ancora', (await local('fitweek.statePending.v1'))?.local?.weights?.some((w) => w.note === 'Nota 503'));
  check('sul server non c\'è ancora', !(await notes()).includes('Nota 503'));
  await page.unroute(STATE);
  await online();
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  check('il server si riprende: la pesata arriva', (await notes()).includes('Nota 503') && !(await local('fitweek.statePending.v1')));

  // 4. Stato rifiutato (422): le modifiche vengono messe da parte, non cancellate, e si possono riapplicare
  await page.route(STATE, onlyPut(json(422, { detail: 'Dati non validi', errors: [{ field: 'data.weights.0.note', error: 'x' }] })));
  await addWeighIn(2, 'Nota 422');
  await page.locator('#toast', { hasText: 'tenuta una copia' }).waitFor();
  const aside = await local('fitweek.stateRejected.v1');
  check('422 sullo stato: copia messa da parte', aside?.local.weights.some((w) => w.note === 'Nota 422') && aside.field === 'data.weights.0.note');
  await page.unroute(STATE);
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=data]');
  await page.click('#not-sent [data-rejected-state=retry]');
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  const saved = await notes();
  check('riprova: la modifica messa da parte arriva senza perdere le altre', saved.includes('Nota 422') && saved.includes('Nota 503'), saved.join(', '));

  // 4b. Una modifica fatta da un altro dispositivo compare al rientro sull'app, senza ricaricare la pagina
  await page.evaluate(async () => {
    const st = await fetch('/api/state').then((r) => r.json());
    const day = new Date(Date.now() - 3 * 86400000).toLocaleDateString('sv');
    st.data.weights.push({ id: 'e2e-remote', date: day, weight: 77.7, waist: null, note: '' });
    await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(st) });
  });
  await page.click('.bottom-nav [data-view=progress]');
  await page.click('#content [data-tab=weight]');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('#content', { hasText: '77,7' }).waitFor({ timeout: 5000 });
  check('modifica di un altro dispositivo visibile al rientro, senza ricaricare', true);

  // 4c. Due pesate nello stesso giorno: la seconda corregge la prima, non la affianca
  await page.click('.bottom-nav [data-view=dashboard]');
  for (const kg of ['88,0', '87,5']) {
    await page.click('[data-weigh]');
    await page.fill('#m-weight', kg);
    await page.click('#modal [data-m=save]');
    await page.waitForSelector('#modal', { state: 'hidden' });
    await page.waitForSelector('#sync[data-state=ok]');
  }
  const day = (await server('/api/v1/today')).date;
  const todays = (await server('/api/state')).data.weights.filter((w) => w.date === day);
  check('una sola pesata per giorno, con l\'ultimo valore', todays.length === 1 && todays[0].weight === 87.5, JSON.stringify(todays));

  // 5. Memoria del dispositivo piena: l'utente viene avvisato invece di perdere la serie in silenzio
  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('#ex-a1 .set-row');
  await ctx.setOffline(true);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'fitweek.workoutQueue.v1') throw new DOMException('piena', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await rows.nth(2).locator('[data-check]').click();
  await page.locator('#toast', { hasText: 'Memoria del dispositivo piena' }).waitFor();
  check('memoria piena: avviso visibile', (await page.getAttribute('#sync', 'data-state')) === 'error');
  await ctx.setOffline(false);
  await online();
  await page.waitForFunction(() => fetch('/api/v1/today').then((r) => r.json()).then((t) => t.active_session.sets.length === 3), null, { timeout: 10000 });
  check('memoria piena: con l\'app aperta la serie arriva comunque', true);

  // 6. Scheda "Adesso": con l'allenamento in corso non compare (c'è già "Riprendi"); a seduta chiusa, un evento
  //    della routine tra 20 minuti diventa l'azione proposta in cima a Oggi
  await page.click('.bottom-nav [data-view=dashboard]');
  await page.waitForSelector('.today-hero');
  check('adesso: nascosta durante l\'allenamento', (await page.locator('.now-card').count()) === 0);
  await page.evaluate(async () => {
    const { active_session: s } = await fetch('/api/v1/today').then((r) => r.json());
    await fetch(`/api/v1/workout-sessions/${s.id}`, { method: 'DELETE' });
  });
  const soon = await page.evaluate(() => {
    const d = new Date(Date.now() + 20 * 60000);
    return { sameDay: d.getDate() === new Date().getDate(), weekday: (d.getDay() + 6) % 7, time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
  });
  if (soon.sameDay) {
    await page.evaluate((r) => fetch('/api/v1/reminders/e2e-now', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekday: r.weekday, time: r.time, kind: 'custom', slot: null, title: 'Prepara la borsa', action: 'none', enabled: true }) }), soon);
    await page.reload();
    await page.waitForSelector('.now-card');
    const card = await page.textContent('.now-card');
    check('adesso: propone l\'evento in arrivo con il tempo che manca', /Prepara la borsa/.test(card) && /tra (19|20) min/i.test(card), card.replace(/\s+/g, ' '));
    await page.screenshot({ path: `${SHOTS}/rel-2-adesso.png`, fullPage: true });
    await page.click('.now-card');
    await page.waitForSelector('#modal[open]');
    check('adesso: un tocco apre la registrazione giusta', true);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#modal', { state: 'hidden' });
    await page.evaluate(() => fetch('/api/v1/reminders/e2e-now', { method: 'DELETE' }));
    await page.reload();
    await page.waitForSelector('.today-hero');
    check('adesso: nessuna scheda quando non c\'è nulla di vicino', (await page.locator('.now-card').count()) === 0);
  }

  // 8. FW-REV-001: una modifica alla stessa serie fatta mentre la precedente è in volo non va persa.
  //    La serie viene registrata (PUT trattenuto dal test) e subito tolta (DELETE con la stessa chiave di coda):
  //    alla risposta del PUT il DELETE deve partire, altrimenti sul server resta una serie che l'utente ha tolto.
  await page.reload(); // la seduta è stata eliminata dal server al punto 6: si riparte dai dati veri
  await page.waitForSelector('#shell:not(.hidden)');
  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await page.click('[data-start]');
  await page.waitForSelector('#sync[data-state=ok]');
  const held = [];
  const seen = [];
  await page.route(SETS, (route) => {
    seen.push(route.request().method());
    if (held.length === 0) held.push(route); // solo la prima richiesta resta in sospeso
    else route.continue();
  });
  await rows.nth(0).locator('[data-field=kg]').fill('40');
  await rows.nth(0).locator('[data-field=reps]').fill('8');
  await rows.nth(0).locator('[data-check]').click();
  for (let i = 0; i < 50 && held.length === 0; i++) await page.waitForTimeout(50);
  await rows.nth(0).locator('[data-check]').click(); // tolta mentre il PUT è in volo
  await held[0].continue();
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  await page.unroute(SETS);
  check('modifica durante l\'invio: partono entrambe le richieste, nell\'ordine', seen.join(',') === 'PUT,DELETE', seen.join(','));
  check('modifica durante l\'invio: il server ha l\'ultimo stato (serie tolta)', (await server('/api/v1/today')).active_session.sets.length === 0);

  // 9. FW-REV-006: uscita con modifiche non inviate. Senza conferma non si esce e nulla va perso;
  //    con la conferma vengono eliminate davvero e non ripartono al prossimo accesso.
  const queued = async (n) => {
    for (let i = 0; i < 100; i++) {
      if (((await local('fitweek.workoutQueue.v1')) || []).length === n) return;
      await page.waitForTimeout(50);
    }
    throw new Error(`coda diversa da ${n}: ${JSON.stringify(await local('fitweek.workoutQueue.v1'))} | ${errors.join(' | ')} | ${(await page.textContent('#ex-a1')).replace(/\s+/g, ' ').slice(0, 200)}`);
  };
  const logSet = async (n) => {
    await rows.nth(n).locator('[data-field=kg]').fill('40');
    await rows.nth(n).locator('[data-field=reps]').fill('8');
    await rows.nth(n).locator('[data-check]').click();
  };
  const openLogout = async () => {
    await page.click('.topbar [data-view=settings]');
    await page.click('[data-tab=data]');
    await page.click('[data-action=logout]');
  };
  await page.route(SETS, (route) => route.abort());
  await logSet(0);
  await queued(1);
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await openLogout();
  for (let i = 0; i < 120 && !asked; i++) await page.waitForTimeout(50);
  check('uscita con coda piena: chiede conferma dicendo quante modifiche si perdono', /1 modifica non ancora arrivata/.test(asked) && /eliminate da questo dispositivo/.test(asked), asked.slice(0, 80) || 'nessuna richiesta');
  check('uscita annullata: resta dentro e la coda è intatta', (await page.locator('#shell:not(.hidden)').count()) === 1 && ((await local('fitweek.workoutQueue.v1')) || []).length === 1, JSON.stringify(await local('fitweek.workoutQueue.v1')));
  await page.unroute(SETS);
  await online();
  await page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  check('uscita annullata: la serie arriva al server appena possibile', (await server('/api/v1/today')).active_session.sets.length === 1);

  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('#ex-a1 .set-row');
  await page.route(SETS, (route) => route.abort());
  await logSet(1);
  await queued(1);
  page.once('dialog', (d) => d.accept());
  await openLogout();
  await page.waitForSelector('#login-form:not(.hidden)', { timeout: 15000 });
  check('uscita confermata: coda eliminata dal dispositivo', (await local('fitweek.workoutQueue.v1')) === null && (await local('fitweek.rejected.v1')) === null);
  await page.unroute(SETS);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  await online();
  await page.waitForTimeout(800);
  await page.waitForSelector('#sync[data-state=ok]');
  check('nuovo accesso: la modifica scartata non riparte', (await server('/api/v1/today')).active_session.sets.length === 1 && (await local('fitweek.workoutQueue.v1') || []).length === 0);

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  console.log('DIAG pending:', [...(global.__pending?.values() || [])].join(' | '));
  const nav = global.__nav || [];
  const lastNav = nav.map((x, i) => [x, i]).filter(([x]) => /^\d\d:/.test(x)).pop()?.[1] ?? 0;
  console.log('DIAG before-last-nav:', nav.slice(Math.max(0, lastNav - 25), lastNav).join(' || ')); // richieste della pagina che si stava chiudendo
  console.log('DIAG after-last-nav:', nav.slice(lastNav).filter((x) => !/^ok GET \/static\/js\//.test(x)).join(' || '));
  console.log('DIAG modules-loaded:', nav.slice(lastNav).filter((x) => /^ok GET \/static\/js\//.test(x)).map((x) => x.replace('ok GET /static/js/', '')).sort().join(','));
  console.log('DIAG page:', await global.__page?.evaluate(() => JSON.stringify({ ready: document.readyState, boot: document.querySelector('#boot')?.className + ':' + document.querySelector('#boot')?.textContent.trim().slice(0, 60), login: document.querySelector('#login')?.className, shell: document.querySelector('#shell')?.className })).catch((x) => x.message));
  await global.__page?.screenshot({ path: SHOTS + '/rel-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
