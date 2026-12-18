// Giro fotografico di tutte le viste (tappa 5, deslop-ui): ogni vista e ogni scheda principale a 390 px e a
// 1280 px, tema scuro e chiaro, con dati realistici. Controlla che nessuna pagina scorra in orizzontale e che
// non compaiano errori. Le schermate vanno in E2E_SHOTS (screens-*.png).
// Esecuzione: E2E_ONLY=screens scripts/e2e.sh
const { chromium } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

// [vista, schede (data-tab) o pagine di Impostazioni (data-section, prefisso "s:")]
// Promemoria sempre più tardi dell'ora del giro (server in Europe/Rome): uno scaduto aprirebbe il suo popup
const ROME_HOUR = Number(new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', hour12: false }).format(new Date()));
const LATER = ROME_HOUR < 21 ? ['22:30', '22:45'] : ['23:58', '23:59'];

const PAGES = [
  ['training', [null]],
  ['progress', ['training', 'weight', 'sleep', 'heart']],
  ['program', [null]],
  ['settings', [null, 's:reminders', 's:data']],
];

async function seed(request) {
  const headers = { 'Content-Type': 'application/json', Origin: B };
  const call = async (path, method = 'GET', data) => (await request.fetch(B + path, { method, headers, data })).json();
  const { date: today, program_week: week } = await call('/api/v1/today');
  const day = (n) => new Date(new Date(`${today}T12:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
  for (const r of (await call('/api/v1/reminders')).items) {
    await call(`/api/v1/reminders/${r.id}`, 'PUT', { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false });
  }
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  await call('/api/v1/reminders/screens-r1', 'PUT', { weekday, time: LATER[0], kind: 'custom', slot: null, title: 'Stretching', action: 'none', enabled: true });
  const s = await call('/api/state');
  for (const [r, list] of Object.entries(s.data.routines)) list.unshift({ ...list[0], id: `cat-${r}`, name: 'Face pull', video: '' }); // un esercizio del catalogo: scheda con la tecnica
  s.data.measurements = [{ id: 'm1', date: day(-40), arm: 37, chest: 104, thigh: 61 }, { id: 'm2', date: day(-5), arm: 38.5, thigh: 60.5 }];
  s.data.weights = [90.1, 89.8, 89.9, 89.5, 89.4, 89.2].map((w, i) => ({ id: `w${i}`, date: day(-12 + i * 2), weight: w }));
  await call('/api/state', 'PUT', s);
  for (let i = 1; i <= 5; i++) {
    await call(`/api/v1/sleep/${day(-i)}`, 'PUT', { bed_time: i % 2 ? '00:10' : '01:40', wake_time: '07:30' });
    await call(`/api/v1/health-days/${day(-i)}`, 'PUT', { steps: 6000 + i * 700, resting_hr: 62 - (i % 3), hrv_ms: 40 + i, spo2: 97 });
  }
  const sid = 'screens-1';
  await call('/api/v1/workout-sessions', 'POST', { id: sid, routine: 'A', week, date: day(-2) });
  for (const [ex, idx, kg, reps] of [['a1', 1, 40, 10], ['a1', 2, 40, 9], ['a2', 1, 22.5, 12], ...['A', 'B', 'C'].map((r) => [`cat-${r}`, 1, 40, 10])]) {
    await call(`/api/v1/workout-sessions/${sid}/sets/${ex}/${idx}`, 'PUT', { kg, reps, rir: 2, completed: true, kind: 'normal' });
  }
  await call(`/api/v1/workout-sessions/${sid}`, 'PATCH', { status: 'done', ended_at: new Date().toISOString(), duration_min: 68 });
}

/** Misure corporee (P2.16): una nuova si aggiunge, lo storico resta. */
async function measureFlow(page) {
  await page.evaluate(() => { location.hash = '#progress'; });
  await page.waitForTimeout(400);
  await page.click('[data-tab=weight]');
  await page.click('[data-add-measure]');
  await page.screenshot({ path: `${SHOTS}/screens-390-dark-measure-modal.png` });
  await page.fill('#mf-arm', '39');
  await page.click('#modal-body [data-m=save]');
  await page.waitForSelector('[data-edit-measure] >> nth=2');
  const n = await page.locator('[data-edit-measure]').count();
  check('misura aggiunta accanto alle precedenti', n === 3, `${n} righe`);
  check('braccio: ultima e scarto dalla prima', (await page.textContent('.panel:has([data-add-measure]) .kpi-grid')).replace(/\s+/g, ' ').includes('39'));
  await page.screenshot({ path: `${SHOTS}/screens-390-dark-progress-measures.png`, fullPage: true });
}

/** Riepilogo della settimana (P2.15): il lunedì dopo la seduta di prova compare in Allenamento e si chiude. */
async function recapFlow(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'light' });
  const page = await ctx.newPage();
  const real = new Date();
  const sessionDay = new Date(real.getTime() - 2 * 86400000);
  const monday = new Date(sessionDay.getTime() + ((8 - sessionDay.getDay()) % 7 || 7) * 86400000);
  monday.setHours(9, 0, 0, 0);
  await page.clock.setFixedTime(monday); // orologio fermo: solo in questo contesto, a parte
  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  await page.evaluate(() => { location.hash = '#training'; });
  await page.waitForSelector('.recap-card');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/screens-390-light-recap.png`, fullPage: true });
  check('riepilogo della settimana il lunedì', (await page.textContent('.recap-card')).includes('Sedute'));
  await page.click('[data-recap-close]');
  await page.waitForSelector('.recap-card', { state: 'detached' });
  await ctx.close();
}

/** Riscaldamento proposto in seduta (P2.13): obiettivo 42,5 kg dopo 40 × 10 → 17,5 × 8, 25 × 5, 35 × 3 come bozze
 *  da confermare. Ultimo passo del giro, a 390 px: la seduta resta aperta. */
async function warmupFlow(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { location.hash = '#training'; });
  await page.waitForTimeout(300);
  await page.click('#content [data-start]:not([disabled])');
  await page.waitForSelector('.lg-warm');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${SHOTS}/screens-390-light-warmup.png` });
  check('riscaldamento proposto dal carico dell\'ultima volta', (await page.textContent('.lg-warm-list')).replace(/\s+/g, ' ').includes('17,5 kg × 8'));
  await page.click('[data-warmup]');
  await page.waitForSelector('.lg-warm', { state: 'detached' });
  check('prima bozza di riscaldamento', (await page.textContent('.lg-editor-head')).includes('riscaldamento') && (await page.inputValue('#lg-kg')) === '17,5');
  await page.click('[data-record]');
  await page.waitForSelector('.lg-editor[data-idx="2"]');
  check('poi la seconda di riscaldamento', (await page.textContent('.lg-editor-head')).includes('riscaldamento') && (await page.inputValue('#lg-kg')) === '25');
  // nota della serie (P2.18): scritta nella bozza, resta sulla serie registrata
  await page.click('[data-setnote-toggle]');
  await page.fill('#lg-note', 'presa larga');
  await page.waitForTimeout(800); // pausa dopo la registrazione di prima
  await page.click('[data-record]');
  await page.waitForSelector('.lg-set-note');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/screens-390-light-set-note.png` });
  check('nota della serie sulla riga registrata', (await page.textContent('.lg-set-note')) === 'presa larga');
}

/** Promemoria: modifica dalla finestra, interruttore, eliminazione con "Annulla". */
async function reminderFlow(page) {
  await page.click('[data-rem-edit=screens-r1]');
  await page.screenshot({ path: `${SHOTS}/screens-390-dark-reminder-modal.png` });
  await page.fill('#rf-title', 'Stretching serale');
  await page.fill('#rf-time', LATER[1]);
  await page.click('#modal-body [data-m=save]');
  await page.waitForSelector('[data-rem-edit=screens-r1] >> text=Stretching serale');
  check('promemoria modificato dalla finestra', (await page.textContent('[data-rem-edit=screens-r1]')).includes(LATER[1]));
  await page.click('.rem-switch');
  await page.waitForSelector('.rem-row.off');
  check('interruttore spegne il promemoria', true);
  await page.click('.rem-switch');
  await page.waitForSelector('.rem-row:not(.off)');
}

/** Finestre secondarie: pagina dell'esercizio, modifica di una seduta passata, importazione del programma. */
async function modalShots(page, tag) {
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  const shot = async (name, open) => {
    await open();
    await page.waitForSelector('dialog[open]');
    await settle();
    await page.screenshot({ path: `${SHOTS}/screens-${tag}-modal-${name}.png` });
    await page.evaluate(() => document.querySelector('dialog[open]')?.close());
    await page.waitForTimeout(200);
  };
  const go = async (v) => { await page.evaluate((x) => (location.hash = `#${x}`), v); await page.waitForTimeout(400); };
  await go('training');
  await shot('exercise', () => page.click('#content [data-ex-page] >> nth=0'));
  await shot('video', async () => {
    await page.click('#content [data-ex-page] >> nth=0');
    await page.click('#modal-body [data-m=video]');
  });
  if (tag === '390-dark') { // video scelto: si salva e sostituisce la ricerca
    await page.click('#content [data-ex-page] >> nth=0');
    await page.click('#modal-body [data-m=video]');
    await page.fill('#xv-url', 'https://youtu.be/abc123');
    await page.click('#modal-body [data-m=video-save]');
    await page.waitForSelector('#modal-body a[href="https://youtu.be/abc123"]');
    check('video scelto salvato al posto della ricerca', true);
    await page.click('#modal-body [data-m=video]');
    await page.click('#modal-body [data-m=video-reset]');
    await page.waitForSelector('#modal-body a[href^="https://www.youtube.com/results"]');
    check('torna la ricerca del video', true);
    await page.evaluate(() => document.querySelector('dialog[open]')?.close());
  }
  await go('progress');
  await page.click('#content [role=tab][data-tab=training]');
  await shot('session', () => page.click('#content [data-edit-session] >> nth=0'));
  await go('program');
  if (tag === '390-dark') { // settimana di scarico: metà serie in Allenamento, poi di nuovo normale
    const before = await page.textContent('#content .prows small >> nth=0');
    await page.click('#content [data-deload]');
    await page.waitForSelector('#content .deload-row.on');
    await page.waitForTimeout(600);
    await settle();
    await page.screenshot({ path: `${SHOTS}/screens-${tag}-program-deload.png` });
    const after = await page.textContent('#content .prows small >> nth=0');
    check('scarico: metà serie in Programma', parseInt(after) === Math.ceil(parseInt(before) / 2), `${before} → ${after}`);
    await go('training');
    check('scarico indicato in Allenamento', (await page.textContent('#content .hero-card')).includes('scarico'));
    await go('program');
    await page.click('#content [data-deload]');
    await page.waitForSelector('#content .deload-row:not(.on)');
  }
  await page.click('#content [data-edit-program]');
  await shot('picker', async () => {
    await page.click('#content [data-add-ex] >> nth=0');
    await page.click('#modal-body [data-eq=Cavi]');
  });
  await page.click('#content [data-edit-program]');
  const imp = page.locator('#content [data-import], #content [data-first-import], #content [data-program-import]').first();
  if (await imp.count()) await shot('import', () => imp.click());
  if (tag === '390-dark') { // programma di esempio: anteprima, poi tra i programmi
    await imp.click();
    await page.click('#modal-body [data-sample="0"]');
    await page.waitForSelector('#modal-title >> text=Full body 3 giorni');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/screens-${tag}-modal-sample.png` });
    await page.click('#modal-body [data-m=save]');
    await page.evaluate(() => { location.hash = '#settings'; });
    await page.waitForTimeout(400);
    await page.click('[data-section=program]');
    await page.waitForTimeout(300);
    check('esempio salvato tra i programmi, non attivato', (await page.textContent('#content')).includes('Full body 3 giorni'));
  }
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  global.__errors = errors;
  for (const [width, height, scheme] of [[390, 844, 'dark'], [390, 844, 'light'], [1280, 900, 'dark'], [1280, 900, 'light']]) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: width < 600 ? 2 : 1, timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: scheme });
    const page = await ctx.newPage();
    global.__page = page;
    page.on('pageerror', (e) => errors.push(`${width}/${scheme} pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(`${width}/${scheme} ${m.text()}`); });
    await page.goto(B);
    await page.fill('#pw', PW);
    await page.click('#login-form button');
    await page.waitForSelector('#shell:not(.hidden)');
    if (!out.length) {
      await seed(ctx.request);
      await page.evaluate(() => document.querySelector('dialog[open]')?.close()); // un promemoria già aperto
      await page.reload();
      await page.waitForSelector('#shell:not(.hidden)');
    }
    const wide = [];
    for (const [view, tabs] of PAGES) {
      await page.evaluate((v) => (location.hash = `#${v}`), view);
      await page.waitForTimeout(400); // transizione tra le viste
      for (const tab of tabs) {
        if (tab?.startsWith('s:')) {
          await page.evaluate((v) => (location.hash = `#${v}`), 'training');
          await page.waitForTimeout(300);
          await page.evaluate((v) => (location.hash = `#${v}`), view);
          await page.waitForTimeout(300);
          await page.click(`#content [data-section=${tab.slice(2)}]`);
          await page.waitForTimeout(300);
          await page.screenshot({ path: `${SHOTS}/screens-${width}-${scheme}-${view}-${tab.slice(2)}.png`, fullPage: true });
          if (tab === 's:reminders' && width === 390 && scheme === 'dark') await reminderFlow(page);
          continue;
        }
        const tabEl = page.locator(`#content [role=tab][data-tab=${tab}]`);
        // su schermo largo alcune schede sono affiancate, non scelte: una sola schermata, con il nome della prima
        const hidden = tab && !(await tabEl.isVisible());
        if (hidden && tab !== tabs[0]) continue;
        if (tab && !hidden) await tabEl.click();
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (over > 0) wide.push(`${view}/${tab} +${over}px`);
        await page.screenshot({ path: `${SHOTS}/screens-${width}-${scheme}-${view}${tab ? '-' + tab : ''}.png`, fullPage: true });
      }
    }
    await modalShots(page, `${width}-${scheme}`);
    if (width === 390 && scheme === 'dark') await measureFlow(page);
    if (width === 1280 && scheme === 'light') {
      await recapFlow(browser);
      await warmupFlow(page); // ultimo: lascia la seduta aperta
    }
    check(`${width} px ${scheme}: nessuna vista scorre in orizzontale`, !wide.length, wide.join(', '));
    await ctx.close();
  }
  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n').slice(0, 3).join(' / '), '| errori della pagina:', (global.__errors || []).join(' | ') || 'nessuno');
  await global.__page?.screenshot({ path: SHOTS + '/screens-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
