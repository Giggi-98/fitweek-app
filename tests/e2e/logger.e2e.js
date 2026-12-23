// Logger fuori ordine e seduta persistente (1.29.1, D-101/D-102; logger 1.31+, un esercizio alla volta): serie di un
// esercizio diverso senza chiudere il primo, "Dopo", "Salta oggi" e sostituzione dopo alcune serie, serie già fatta
// con l'orario, recupero che resta della sua serie, scelte che sopravvivono al ricaricamento perché stanno nella seduta.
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
  await page.evaluate(() => document.querySelector('dialog[open]')?.close()); // un promemoria già aperto
  const closed = () => page.waitForSelector('#modal', { state: 'hidden' });
  const saved = () => page.waitForSelector('#sync[data-state=ok]', { state: 'attached' }); // in seduta l'indicatore è nascosto
  // Un esercizio alla volta (1.41, D-118): si apre dal suo anello in alto, le azioni stanno nel suo pannello
  const focus = async (ex) => {
    if (await page.locator(`section.lg-ex[id="ex-${ex}"]`).count()) return;
    await page.click(`.lg-ring[data-focus="${ex}"]`);
    await page.waitForSelector(`section.lg-ex[id="ex-${ex}"]`);
  };
  const menu = async (ex, m) => {
    await focus(ex);
    await page.click(`[data-ex-menu="${ex}"]`);
    if (!(await page.locator(`#modal [data-m=${m}]`).isVisible())) await page.click('#modal details.more summary'); // azioni meno usate sotto "Altro"
    await page.click(`#modal [data-m=${m}]`);
  };
  // Registra la bozza dell'esercizio aperto; la pausa dopo una registrazione evita il doppio tocco (COOLDOWN_MS)
  const record = async (ex, kg, reps) => {
    await focus(ex);
    const idx = await page.getAttribute('#lg-editor', 'data-idx');
    await page.fill('#lg-kg', String(kg));
    await page.fill('#lg-reps', String(reps));
    await page.click('[data-record]');
    // salvata: ✓ pieno sulla riga, oppure l'esercizio completato si è chiuso e ha aperto il prossimo
    await page.waitForSelector(`[id="ex-${ex}"] .lg-row[data-edit-set="${idx}"] .lg-chk.is-on, .lg-ring.is-done[data-focus="${ex}"]`);
    await page.waitForTimeout(800);
  };
  const removeSet = async (ex, idx) => {
    await focus(ex);
    await page.click(`[id="ex-${ex}"] .lg-row[data-edit-set="${idx}"]`);
    await page.click(`[data-delete-set="${idx}"]`);
    await page.waitForSelector(`[id="ex-${ex}"] .lg-row[data-edit-set="${idx}"]`, { state: 'detached' });
  };
  // Anelli degli esercizi: id e stato breve (dalla loro etichetta "N. nome: stato"), nell'ordine della seduta
  const list = () => page.evaluate(() => [...document.querySelectorAll('.lg-ring[data-focus]')].map((b) => ({ id: b.dataset.focus, status: b.getAttribute('aria-label').split(': ').slice(1).join(': '), kind: [...b.classList].find((c) => c.startsWith('is-') && c !== 'is-on') })));
  const statusOf = (rows, id) => rows.find((r) => r.id === id)?.status || '';
  const hasRest = () => page.evaluate(() => document.body.classList.contains('has-rest'));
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

  await page.evaluate(() => { location.hash = '#training'; });
  await page.click('#content [data-change-day]');
  await page.click('#modal [data-day=A]');
  await page.click('#modal [data-m=close]');
  await closed();
  await page.click('#content [data-start]:not([disabled])');
  await page.waitForSelector('section.lg-ex');

  // 1. Fuori ordine: una serie del terzo esercizio, poi del primo; nessuno si chiude né si salta da solo
  await record('a3', 12, 10);
  await record('a1', 40, 10);
  const rows1 = await list();
  check('fuori ordine: segnare un altro esercizio non chiude né salta il primo',
    /^1 di \d+ serie$/.test(statusOf(rows1, 'a1')) && /^1 di \d+ serie$/.test(statusOf(rows1, 'a3')) && !rows1.some((r) => /completato|saltato|sostituito/.test(r.status)),
    JSON.stringify(rows1));

  // 2. Recupero della sua serie: togliere una serie più vecchia non ferma il recupero partito da quella dopo
  const restStarted = await hasRest();
  await removeSet('a3', 1); // tolta la serie di a3, segnata prima
  const restKept = await hasRest();
  await removeSet('a1', 1); // tolta la serie che l'ha fatto partire
  const restGone = !(await hasRest());
  check('recupero: resta della serie che l\'ha fatto partire', restStarted && restKept && restGone, JSON.stringify({ restStarted, restKept, restGone }));
  await record('a1', 40, 10);
  await record('a3', 12, 10);

  // 3. "Dopo": resta da riprendere, si apre il successivo, sopravvive al ricaricamento
  await menu('a1', 'later');
  await closed();
  await page.waitForSelector('section.lg-ex:not([id="ex-a1"])');
  const opened = (await page.getAttribute('section.lg-ex', 'id')).slice(3);
  const laterNote = statusOf(await list(), 'a1');
  check('Dopo: l\'esercizio è da riprendere e si passa al successivo', /da riprendere/.test(laterNote) && opened === 'a2', `${laterNote} · aperto ${opened}`);
  await saved();
  await page.reload();
  await page.waitForSelector('section.lg-ex');
  const s1 = await serverSession((s) => s.layout.v['later.a1']);
  check('Dopo: la scelta sta nella seduta (server) e resta dopo il ricaricamento, con le serie',
    /da riprendere/.test(statusOf(await list(), 'a1')) && s1.layout.v['later.a1'] === true && s1.sets.filter((x) => x.exercise_id === 'a1').length === 1);

  // 4. "Salta oggi" dopo una serie: il resto si chiude, la serie fatta resta
  await menu('a3', 'skip');
  await closed();
  const s2 = await serverSession((s) => s.layout.v['skipped.a3']);
  check('Salta oggi dopo una serie: esercizio chiuso, la serie fatta resta',
    /Saltato oggi/.test(await page.textContent('[id="ex-a3"]')) && /saltato oggi/.test(statusOf(await list(), 'a3'))
      && s2.sets.some((x) => x.exercise_id === 'a3' && x.completed));

  // 5. Sostituire dopo alcune serie: le serie restano all'originale, il lavoro dopo va al nuovo esercizio
  await menu('a1', 'swap');
  await page.fill('#xp-name', 'Panca e2e');
  await page.click('#modal [data-m=new]');
  await closed();
  await page.waitForSelector('section.lg-ex:has-text("Panca e2e")');
  const newId = (await page.getAttribute('section.lg-ex', 'id')).slice(3);
  await record(newId, 50, 8);
  const s3 = await serverSession((s) => s.sets.some((x) => x.exercise_id === newId));
  const rows5 = await list();
  const order = rows5.map((r) => r.id);
  check('sostituzione dopo alcune serie: le serie di prima restano, il nuovo esercizio entra subito dopo e prende le serie nuove',
    /sostituito/.test(statusOf(rows5, 'a1')) && order[order.indexOf('a1') + 1] === newId
      && s3.layout.v['replaced.a1'] === newId && s3.sets.filter((x) => x.exercise_id === 'a1').length === 1, JSON.stringify({ order, v: s3.layout.v }));

  // 6. Serie già fatta: orario dichiarato, nessun recupero che parte
  if (await hasRest()) await page.click('[data-rest-stop]');
  await page.evaluate(() => new Promise((ok) => { const t = setInterval(() => { if (!document.body.classList.contains('has-rest')) { clearInterval(t); ok(); } }, 50); }));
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
    late.time_basis === 'declared' && hhmm === '10:15' && late.kg === 30 && !(await hasRest()), JSON.stringify(late));
  await menu('a2', 'late');
  await page.fill('#late-reps', '8');
  await page.click('#modal [data-m=save]');
  await closed();
  const s5 = await serverSession((s) => s.sets.filter((x) => x.exercise_id === 'a2').length === 2);
  const unknown = s5.sets.find((x) => x.exercise_id === 'a2' && x.set_index === 2);
  check('serie già fatta senza orario: resta sconosciuto, non inventato', unknown?.time_basis === 'unknown' && unknown.performed_at === null, JSON.stringify(unknown));

  // 7. Correggere il RIR non sposta la serie nel tempo
  const before = s5.sets.find((x) => x.exercise_id === newId);
  await focus(newId);
  await page.click(`[id="ex-${newId}"] .lg-row[data-edit-set="1"]`);
  await page.click('[data-rir-toggle]');
  await page.click('[data-rir="2"]');
  const s6 = await serverSession((s) => s.sets.find((x) => x.exercise_id === newId)?.rir != null);
  const afterRir = s6.sets.find((x) => x.exercise_id === newId);
  check('correggere il RIR cambia la revisione, non il momento della serie', afterRir.rir === 2 && afterRir.logged_at === before.logged_at && afterRir.rev === before.rev + 1, JSON.stringify({ before, afterRir }));

  await page.click('[data-cancel-edit]');

  // 8. Cerchio vuoto di una riga: registra la serie con la proposta mostrata, senza aprirla
  await record('a4', 20, 10); // senza precedente e con un intervallo di ripetizioni la prima serie non ha proposta
  const quick = await page.getAttribute(`[id="ex-a4"] [data-quick-set]`, 'data-quick-set');
  await page.click(`[id="ex-a4"] [data-quick-set="${quick}"]`);
  await page.waitForSelector(`[id="ex-a4"] .lg-row[data-edit-set="${quick}"] .lg-chk.is-on`);
  check('cerchio della riga: la serie proposta è registrata con un tocco', true);
  await page.waitForTimeout(800);

  // 9. Ultima serie prevista: l'esercizio si chiude da solo, si apre il prossimo, "Annulla" lo riapre
  const planned = Number(statusOf(await list(), 'a4').match(/di (\d+)/)?.[1] || 0);
  for (let i = 3; i <= planned; i++) await record('a4', 20, 10);
  const ring = (await list()).find((r) => r.id === 'a4');
  const moved = !(await page.locator('section.lg-ex[id="ex-a4"]').count());
  const toastShown = await page.locator('#lg-done').count();
  const s7 = await serverSession((s) => s.layout.v['closed.a4']);
  check('ultima serie prevista: anello completato, esercizio chiuso nella seduta e prossimo aperto, con l\'avviso',
    ring?.kind === 'is-done' && moved && toastShown === 1 && s7.layout.v['closed.a4'] === true, JSON.stringify({ ring, moved, toastShown, planned }));
  await page.click('#lg-done [data-done-undo]');
  await page.waitForSelector('section.lg-ex[id="ex-a4"]');
  const s8 = await serverSession((s) => !s.layout.v['closed.a4']);
  check('Annulla riapre l\'esercizio', !s8.layout.v['closed.a4']);

  // 10. Pannello dell'esercizio: ripetizioni solo per oggi (voce della seduta), recupero anche nel programma
  await page.click('[data-ex-menu="a4"]');
  await page.fill('#x-reps', '6-8');
  await page.waitForSelector('#x-apply:not([hidden])');
  await page.click('#modal [data-m=today]');
  await closed();
  const s9 = await serverSession((s) => s.layout.v['reps.a4']);
  check('solo oggi: le ripetizioni cambiano nella seduta, la scheda no',
    s9.layout.v['reps.a4'] === '6-8' && /6-8 rip\. oggi/.test(await page.textContent('.lg-presc')), JSON.stringify(s9.layout.v));
  await page.click('[data-ex-menu="a4"]');
  await page.click('#modal [data-x-rest="150"]');
  await page.click('#modal [data-m=always]');
  await closed();
  await saved();
  const state = await api('/api/state');
  const a4 = Object.values(state.data.routines).flat().find((e) => e.id === 'a4');
  check('anche nel programma: il recupero cambia nella scheda', a4?.rest === 150, JSON.stringify(a4));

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
