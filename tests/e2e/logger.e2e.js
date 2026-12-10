// Logger fuori ordine e seduta persistente (1.29.1, D-101/D-102): serie di un esercizio diverso senza chiudere il
// primo, "Dopo", "Salta oggi" e sostituzione dopo alcune serie, serie già fatta con l'orario, recupero che resta della
// sua serie, scelte che sopravvivono al ricaricamento perché stanno nella seduta.
// Esecuzione: E2E_ONLY=logger scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'dark' });
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()), [path, method, body]);
  for (const r of (await api('/api/v1/reminders')).items) await api(`/api/v1/reminders/${r.id}`, 'PUT', { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false });
  const closed = () => page.waitForSelector('#modal', { state: 'hidden' });
  const saved = () => page.waitForSelector('#sync[data-state=ok]');
  const row = (ex, i) => page.locator(`[id="ex-${ex}"] .set-row`).nth(i);
  const menu = async (ex, m) => { await page.click(`[data-ex-menu="${ex}"]`); await page.click(`#modal [data-m=${m}]`); };
  // La seduta sul server quando la condizione è vera (le scritture partono dalla coda)
  const serverSession = async (ok) => {
    let s;
    for (let i = 0; i < 50; i++) {
      s = (await api('/api/v1/today')).active_session;
      if (s && ok(s)) return s;
      await page.waitForTimeout(100);
    }
    return s;
  };

  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await page.click('[data-start]');
  await page.waitForSelector('[id="ex-a1"] .set-row');

  // 1. Fuori ordine: una serie del terzo esercizio, poi del primo; nessuno si chiude da solo
  await row('a3', 0).locator('[data-check]').click();
  await row('a1', 0).locator('[data-check]').click();
  check('fuori ordine: segnare un altro esercizio non chiude né salta il primo',
    (await page.locator('.ex-card.done').count()) === 0 && (await page.getAttribute('.ex-card.next', 'id')) === 'ex-a1');

  // 2. Recupero della sua serie: togliere una serie più vecchia non ferma il recupero partito da quella dopo
  await page.waitForSelector('#rest-bar:not(.hidden)');
  await row('a3', 0).locator('[data-check]').click(); // tolta la serie di a3, segnata prima
  const restKept = await page.locator('#rest-bar:not(.hidden)').count() === 1;
  await row('a1', 0).locator('[data-check]').click(); // tolta la serie che l'ha fatto partire
  const restGone = await page.locator('#rest-bar.hidden').count() === 1;
  check('recupero: resta della serie che l\'ha fatto partire', restKept && restGone, JSON.stringify({ restKept, restGone }));
  await row('a1', 0).locator('[data-check]').click();
  await row('a3', 0).locator('[data-check]').click();

  // 3. "Dopo": resta da riprendere, si propone il successivo, sopravvive al ricaricamento
  await menu('a1', 'later');
  await closed();
  const laterNote = await page.textContent('[id="ex-a1"] .ex-meta');
  check('Dopo: l\'esercizio è da riprendere e si passa al successivo', /Da riprendere/.test(laterNote) && (await page.getAttribute('.ex-card.next', 'id')) === 'ex-a2', laterNote);
  await saved();
  await page.reload();
  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('[id="ex-a1"]');
  const s1 = await serverSession((s) => s.layout.v['later.a1']);
  check('Dopo: la scelta sta nella seduta (server) e resta dopo il ricaricamento, con le serie',
    /Da riprendere/.test(await page.textContent('[id="ex-a1"] .ex-meta')) && s1.layout.v['later.a1'] === true && s1.sets.filter((x) => x.exercise_id === 'a1').length === 1);

  // 4. "Salta oggi" dopo una serie: il resto si chiude, la serie fatta resta
  await menu('a3', 'skip');
  await closed();
  const s2 = await serverSession((s) => s.layout.v['skipped.a3']);
  check('Salta oggi dopo una serie: esercizio chiuso, la serie fatta resta',
    /Saltato oggi/.test(await page.textContent('[id="ex-a3"] .ex-meta')) && s2.sets.some((x) => x.exercise_id === 'a3' && x.completed));

  // 5. Sostituire dopo alcune serie: le serie restano all'originale, il lavoro dopo va al nuovo esercizio
  await menu('a1', 'swap');
  await page.fill('#xp-name', 'Panca e2e');
  await page.click('#modal [data-m=new]');
  await closed();
  const newCard = page.locator('.ex-card:not([id="ex-a1"])', { hasText: 'Panca e2e' });
  const newId = (await newCard.getAttribute('id')).slice(3);
  await newCard.locator('.set-row').first().locator('[data-check]').click();
  const s3 = await serverSession((s) => s.sets.some((x) => x.exercise_id === newId));
  const order = await page.evaluate(() => [...document.querySelectorAll('.ex-card[id^="ex-"]')].map((e) => e.id.slice(3)));
  check('sostituzione dopo alcune serie: le serie di prima restano, il nuovo esercizio entra subito dopo e prende le serie nuove',
    /Sostituito da Panca e2e/.test(await page.textContent('[id="ex-a1"] .ex-meta')) && order[order.indexOf('a1') + 1] === newId
      && s3.layout.v['replaced.a1'] === newId && s3.sets.filter((x) => x.exercise_id === 'a1').length === 1, JSON.stringify({ order, v: s3.layout.v }));

  // 6. Serie già fatta: orario dichiarato, nessun recupero che parte
  await page.click('#rest-stop').catch(() => {});
  await page.waitForSelector('#rest-bar.hidden', { state: 'attached' });
  await menu('a2', 'late');
  await page.fill('#late-kg', '30');
  await page.fill('#late-reps', '10');
  await page.fill('#late-time', '10:15');
  await page.click('#modal [data-m=save]');
  await closed();
  const s4 = await serverSession((s) => s.sets.some((x) => x.exercise_id === 'a2'));
  const late = s4.sets.find((x) => x.exercise_id === 'a2');
  const hhmm = new Date(late.performed_at).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' });
  check('serie già fatta: orario dichiarato, nessun recupero avviato',
    late.time_basis === 'declared' && hhmm === '10:15' && late.kg === 30 && (await page.locator('#rest-bar.hidden').count()) === 1, JSON.stringify(late));
  await menu('a2', 'late');
  await page.fill('#late-reps', '8');
  await page.click('#modal [data-m=save]');
  await closed();
  const s5 = await serverSession((s) => s.sets.filter((x) => x.exercise_id === 'a2').length === 2);
  const unknown = s5.sets.find((x) => x.exercise_id === 'a2' && x.set_index === 2);
  check('serie già fatta senza orario: resta sconosciuto, non inventato', unknown?.time_basis === 'unknown' && unknown.performed_at === null, JSON.stringify(unknown));

  // 7. Correggere il RIR non sposta la serie nel tempo
  const before = s5.sets.find((x) => x.exercise_id === newId);
  await page.click('[data-rir="2"]').catch(() => {});
  const s6 = await serverSession((s) => s.sets.find((x) => x.exercise_id === newId)?.rir != null);
  const afterRir = s6.sets.find((x) => x.exercise_id === newId);
  check('correggere il RIR cambia la revisione, non il momento della serie', afterRir.rir === 2 && afterRir.logged_at === before.logged_at && afterRir.rev === before.rev + 1, JSON.stringify({ before, afterRir }));

  await page.screenshot({ path: `${SHOTS}/logger-fuori-ordine.png`, fullPage: true });
  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/logger-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
