// Test end-to-end del flusso principale (telefono + desktop). Esecuzione: scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/m2-${n}.png`, fullPage: true });

(async () => {
  const browser = await chromium.launch();
  // Lunedì 9/11 alle 19:45: giorno A
  const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  const closed = () => page.waitForSelector('#modal', { state: 'hidden' });
  const synced = () => page.waitForSelector('#sync[data-state=ok]', { state: 'attached', timeout: 10000 }); // in seduta la barra è nascosta
  const today = () => page.evaluate(() => fetch('/api/v1/today').then((r) => r.json()));
  const go = async (v) => { await page.click(`.bottom-nav [data-view=${v}]`); await page.waitForTimeout(400); };
  // Seduta (views/logger.js): un esercizio alla volta, la bozza della prossima serie e "Registra serie" in basso.
  // Dopo una serie registrata c'è una pausa (COOLDOWN_MS) contro il doppio tocco.
  const record = async () => { await page.click('[data-record]'); await page.waitForTimeout(800); };
  const focusEx = async (id) => { await page.click('[data-exercises]'); await page.click(`#modal [data-pick-ex="${id}"]`); await closed(); await page.waitForSelector(`#ex-${id}`); };
  const exMenu = async (id, m) => { await page.click(`[data-ex-menu="${id}"]`); await page.click(`#modal [data-m=${m}]`); };
  const sessionMenu = async (m) => { await page.click('[data-session-menu]'); await page.click(`#modal [data-m=${m}]`); };
  const presc = async () => (await page.textContent('.lg-presc')).trim();
  // "Cambia giornata": giornata (e settimana) scelte per la schermata di Allenamento, il test non dipende dal giorno
  const pickDay = async (routine, week) => {
    await page.click('[data-change-day]');
    await page.click(`#modal [data-day=${routine}]`);
    if (week) await page.click(`#modal [data-week="${week}"]`);
    await page.click('#modal [data-m=close]');
    await closed();
  };

  // Bozza della versione precedente da importare
  await page.goto(B);
  await page.evaluate(() => localStorage.setItem('fitweek.workoutDrafts.v1', JSON.stringify({ 'B-W1': { kg_b1_0: '30', reps_b1_0: '9', date: '2026-11-04', notes: 'vecchia bozza', _updated: 1 } })));
  await page.reload();
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  // Isola il test dall'ora reale: niente popup dei promemoria durante l'allenamento simulato.
  await page.evaluate(async () => {
    const { items } = await fetch('/api/v1/reminders').then((r) => r.json());
    for (const r of items) await fetch(`/api/v1/reminders/${r.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false }) });
  });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  check('login + Allenamento', Boolean(await page.waitForSelector('#content .hero-card [data-start]')));
  await shot(page, '1-dashboard-dark');

  // Allenamento: banner della bozza, poi Giorno A settimana 1
  check('banner bozza precedente', Boolean(await page.waitForSelector('[data-import-draft]')));
  await shot(page, '2-training-start');
  await pickDay('A', 1);
  await page.click('[data-start]');
  await page.waitForSelector('#lg-editor');
  await focusEx('a1');
  check('A1 W1 ha 3 serie', /^3 serie/.test(await presc()), await presc());
  // Prima serie: niente storico → scrivo kg, uso lo stepper per le ripetizioni
  await page.fill('#lg-kg', '40');
  await page.fill('#lg-reps', '9');
  await page.click('#lg-editor [data-step=reps][data-dir="1"]');
  check('stepper ripetizioni', (await page.inputValue('#lg-reps')) === '10');
  await record();
  await page.waitForSelector('body.has-rest');
  check('timer recupero parte alla serie registrata', await page.locator('.lg-dock .lg-rest-live').isVisible() && /\d:\d\d/.test(await page.textContent('.lg-dock .js-rest-time')));
  await page.waitForSelector('#lg-editor[data-idx="2"]');
  const r2kg = await page.inputValue('#lg-kg');
  check('serie 2 precompilata dalla 1', r2kg === '40' && (await page.inputValue('#lg-reps')) === '10', r2kg);
  await record(); // 1 tocco
  await shot(page, '3-logging');

  // Ricarica a metà seduta
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.waitForSelector('#ex-a1');
  const doneAfterReload = await page.locator('#ex-a1 .lg-set').count();
  check('dopo ricarica seduta e serie presenti', doneAfterReload === 2, String(doneAfterReload));
  check('timer sopravvive alla ricarica', await page.evaluate(() => document.body.classList.contains('has-rest')));

  // Offline: serie 3 senza rete
  await ctx.setOffline(true);
  await record();
  const syncOffline = await page.textContent('#sync .sync-text');
  check('offline: serie in coda', /Salvataggio \(1\)/.test(syncOffline), syncOffline);
  // in seduta la barra in alto è nascosta (body.in-logger): lo stato dei dati si apre da Allenamento
  await page.click('.lg-back');
  await page.waitForSelector('#content .hero-card');
  await page.click('#sync');
  const status = await page.textContent('#modal');
  check('stato dei dati: dice cosa è ancora sul dispositivo e non si dice collegato', /1 modifica ancora sul dispositivo/.test(status) && /1 allenamento/.test(status) && !/Collegato al server/.test(status), status.replace(/\s+/g, ' ').slice(0, 200));
  await page.screenshot({ path: `${SHOTS}/m2-3a-status.png` });
  await page.click('#modal [data-m=close]');
  await closed();
  await page.click('#content .hero-card a[href="#log"]'); // Riprendi
  await page.waitForSelector('#ex-a1');
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await synced();
  const t1 = await today();
  check('offline → online: 3 serie sul server', t1.active_session.sets.length === 3, String(t1.active_session.sets.length));

  // Tutte le serie previste registrate: l'esercizio resta aperto finché non lo confermo io
  check('esercizio non si chiude da solo', (await page.locator('#ex-a1 .lg-set').count()) === 3 && (await page.locator('#lg-editor[data-ex=a1]').count()) === 1 && !(await page.locator('#ex-a1 [data-reopen-ex]').count()));
  // Elimina una serie registrata (tocco sulla riga, "Elimina serie") e ripristinala
  await page.click('#ex-a1 [data-edit-set="3"]');
  await page.click('#lg-editor [data-delete-set="3"]');
  await page.waitForSelector('#ex-a1 [data-edit-set="3"]', { state: 'detached' });
  await synced();
  const t2 = await today();
  check('serie eliminata anche sul server', t2.active_session.sets.length === 2, String(t2.active_session.sets.length));
  await page.click('[data-restore-sets="a1"]');
  await page.waitForSelector('#ex-a1 [data-edit-set="3"]');
  await synced();
  check('serie eliminata ripristinata', (await today()).active_session.sets.length === 3);

  // Serie extra e serie tolta solo per oggi, conferma manuale dell'esercizio, riapertura
  await page.click('[data-extra-set="a1"]');
  await page.waitForTimeout(300);
  check('serie extra aggiunta', /^4 serie/.test(await presc()), await presc());
  await exMenu('a1', 'less');
  await closed();
  await page.click('[data-ex-menu="a1"]');
  const canDropMore = await page.locator('#modal [data-m=less]').count();
  await page.click('#modal [data-m=cancel]');
  await closed();
  check('serie non registrata tolta', /^3 serie/.test(await presc()) && canDropMore === 0, await presc());
  await exMenu('a1', 'close');
  await closed();
  await page.waitForSelector('#ex-a1 [data-reopen-ex="a1"]');
  check('esercizio confermato a mano si chiude', (await page.locator('#lg-editor').count()) === 0);
  await synced();
  await page.reload();
  await page.waitForSelector('#ex-a1');
  check('la conferma sopravvive alla ricarica', (await page.locator('#ex-a1 [data-reopen-ex="a1"]').count()) === 1 && (await page.locator('#lg-editor').count()) === 0);
  await page.click('[data-reopen-ex="a1"]');
  await page.waitForSelector('#lg-editor[data-ex=a1]');
  check('esercizio riaperto', (await page.locator('#ex-a1 .lg-set').count()) === 3);
  // Tappa 6: dischi per lato dal menu dell'esercizio
  await focusEx('a2');
  await exMenu('a2', 'plates');
  await page.waitForSelector('#modal .plates-result');
  for (let i = 0; i < 4; i++) await page.click('#modal [data-pl="2.5"]'); // dal carico della bozza (o 20) +10 kg
  const plates = await page.textContent('#modal .plates-result');
  await page.click('#modal [data-bar="10"]');
  const shortBar = await page.textContent('#modal .plates-result');
  check('dischi: per lato, e cambiano con il bilanciere', /kg|bilanciere/i.test(plates) && plates !== shortBar, `${plates} / ${shortBar}`);
  await page.screenshot({ path: `${SHOTS}/m2-3b-plates.png` }); // solo lo schermo: la finestra non sta nella pagina intera
  await page.click('#modal [data-m=close]');
  await closed();
  // Ripetizioni a intervallo (8–10) e nessun precedente: nessun numero inventato, l'errore sta vicino al campo
  check('serie senza ripetizioni: nessuna proposta inventata', (await page.inputValue('#lg-reps')) === '' && (await page.getAttribute('#lg-reps', 'placeholder')) === '8–10');
  await page.click('[data-record]');
  await page.waitForSelector('#lg-reps-err');
  check('serie senza ripetizioni non registrata', (await page.locator('#ex-a2 .lg-set').count()) === 0 && /ripetizioni/.test(await page.textContent('#lg-reps-err')));
  await page.fill('#lg-reps', '10');
  await record();
  await synced();
  const a2set = (await today()).active_session.sets.find((x) => x.exercise_id === 'a2');
  check('serie senza carico, con le ripetizioni scritte', a2set?.reps === 10 && a2set.kg == null, JSON.stringify(a2set));
  // Cardio (elenco degli esercizi), note e fine (menu della seduta)
  await page.click('[data-exercises]');
  await page.click('#modal [data-m=cardio]');
  await closed();
  await sessionMenu('notes');
  await page.fill('#wk-notes', 'Buona seduta');
  await page.click('#modal [data-m=save]');
  await closed();
  await sessionMenu('finish');
  await page.click('#modal [data-m=finish]');
  await page.waitForSelector('[data-close-summary]');
  const summary = (await page.textContent('.summary-facts')).replace(/\s+/g, ' ');
  check('riepilogo con le serie fatte su quelle previste', /Serie\s*4\s*\/\s*\d+/.test(summary), summary.slice(0, 120));
  await page.click('[data-share-summary]');
  await page.locator('#toast', { hasText: 'Riepilogo copiato' }).waitFor({ timeout: 5000 });
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  check('riepilogo da condividere: testo con giornata, serie ed esercizi', /^Giorno A · /.test(shared) && /4 serie/.test(shared) && /Lat machine: 40 kg × 10/.test(shared), shared.replace(/\n/g, ' | '));
  await shot(page, '4-summary');
  await page.click('[data-close-summary]');
  await page.waitForSelector('#content .hero-card');
  await pickDay('A');
  check('Allenamento: Giorno A già registrata oggi', /Già registrata oggi \(4 serie\)/.test(await page.textContent('#content .hero-card')));
  const list = await page.evaluate(() => fetch('/api/v1/workout-sessions').then((r) => r.json()));
  const s = list.items[0];
  check('seduta salvata: done, cardio, note, durata', s.status === 'done' && s.cardio_min === 10 && s.notes === 'Buona seduta' && s.duration_min !== null);

  // Seduta passata modificabile: kg della prima serie e note → volume ricalcolato
  await go('progress');
  await page.click('[data-tab=training]');
  await page.waitForSelector('[data-edit-session]');
  await page.click('[data-edit-session] >> nth=0');
  await page.waitForSelector('#modal[open] .es-row');
  await page.locator('#modal .es-row').first().locator('[name=kg]').fill('50');
  const vol = await page.textContent('#es-vol');
  check('modifica seduta: volume ricalcolato dal vivo', /1\.300/.test(vol), vol);
  await page.fill('#es-notes', 'Corretto dopo');
  await page.click('#modal [data-m=save]');
  await closed();
  await page.waitForTimeout(600);
  const fixed = (await page.evaluate(() => fetch('/api/v1/workout-sessions').then((r) => r.json()))).items[0];
  check('seduta passata aggiornata', fixed.notes === 'Corretto dopo' && fixed.sets.some((x) => x.kg === 50));

  // Nuova seduta A: precompilazione dall'ultima volta
  await go('training');
  await pickDay('A', 2);
  await page.click('[data-start]');
  // D-092: Giorno A è già registrato oggi → prima si propone di correggere quella seduta
  await page.waitForSelector('#modal[open] [data-m=fix]');
  const redo = await page.textContent('#modal-body');
  await page.click('#modal [data-m=fix]');
  const fixOpens = await page.waitForSelector('#modal[open] .es-row', { timeout: 5000 }).then(() => true, () => false);
  await page.click('#modal [data-m=close]');
  await closed();
  const before = (await page.evaluate(() => fetch('/api/v1/workout-sessions').then((r) => r.json()))).items.length;
  check('Giornata già registrata oggi (D-092): "Inizia" propone di correggere quella seduta, che si apre; nessuna seduta nuova',
    /già registrata oggi/.test(redo) && fixOpens && before === 1, JSON.stringify({ redo: redo.slice(0, 80), fixOpens, before }));
  await page.click('[data-start]');
  await page.click('#modal [data-m=new]');
  await page.waitForSelector('#lg-editor[data-ex=a1]');
  const pre = await page.inputValue('#lg-kg');
  const last = await page.textContent('#ex-a1 .lg-ref');
  check('nuova seduta precompilata dall\'ultima (anche dopo la modifica)', pre === '50' && /50 kg × 10/.test(last), `${pre} | ${last}`);
  // Record di carico: 52,5 kg supera i 50 della seduta precedente → trofeo sulla serie
  await page.click('#lg-editor [data-step=kg][data-dir="1"]');
  await record();
  check('record di carico segnalato sulla serie', (await page.locator('#ex-a1 .lg-set.pr').count()) === 1);
  await focusEx('a3');
  await page.fill('#lg-kg', '20');
  await page.fill('#lg-reps', '10');
  await record();
  await page.waitForSelector('#ex-a3 .lg-set');
  check('prima volta su un esercizio: nessun record', (await page.locator('#ex-a3 .lg-set.pr').count()) === 0);
  await sessionMenu('cancel');
  await page.click('#modal [data-m=delete]');
  await page.waitForSelector('#content [data-start]');
  await synced();
  check('elimina seduta', !(await today()).active_session);

  // Import bozza versione precedente
  await page.click('[data-import-draft]');
  await page.waitForSelector('#ex-b1 .lg-set');
  await synced();
  const t3 = await today();
  check('bozza importata come seduta', t3.active_session?.routine === 'B' && t3.active_session.sets[0]?.kg === 30 && t3.active_session.sets[0]?.reps === 9, JSON.stringify(t3.active_session?.sets));
  check('bozza importata: note della bozza nella seduta', t3.active_session?.notes === 'vecchia bozza', JSON.stringify(t3.active_session?.notes));
  await sessionMenu('finish');
  await page.click('#modal [data-m=finish]');
  await page.click('[data-close-summary]');
  await page.waitForSelector('#content .hero-card');

  // Progressi
  await go('progress');
  await page.click('[data-tab=weight]');
  await page.click('[data-add-weight]');
  await page.fill('#ew-kg', '89.4');
  await page.click('#modal [data-m=save]');
  await closed();
  await page.locator('[data-edit-weight]', { hasText: '89,4' }).waitFor({ timeout: 5000 });
  check('pesata registrata nell\'elenco', true);
  await page.click('[data-tab=training]');
  await page.waitForSelector('[data-ex-pick]');
  // altezza dai dati con data-pct-h, applicata da applyDynamicStyles (la CSP vieta style nell'HTML)
  const bar = await page.evaluate(() => { const i = document.querySelector('.vbars .vcol.now .vtrack i'); return { pct: i?.dataset.pctH, h: i && getComputedStyle(i).height }; });
  check('barra del volume dimensionata senza stili inline', Number(bar.pct) > 0 && parseFloat(bar.h) > 0, JSON.stringify(bar));
  check('carichi per esercizio: scelta e valori', (await page.locator('[data-ex-pick] option').count()) >= 2 && (await page.locator('[data-ex-pick] option', { hasText: 'Lat machine' }).count()) === 1 && /50/.test(await page.textContent('.trend-facts')));
  await page.selectOption('[data-ex-pick]', 'b1');
  await page.waitForTimeout(300);
  check('cambio esercizio: carico della seduta B', /30/.test(await page.textContent('.trend-facts')));
  check('costanza: 2 sedute fatte nella griglia', (await page.locator('table.cons td.done').count()) === 2, String(await page.locator('table.cons td.done').count()));
  // Media mobile: con 3 pesate compare la linea calcolata con legenda
  await page.evaluate(async () => {
    const s = await fetch('/api/state').then((r) => r.json());
    const day = (k) => { const d = new Date(); d.setDate(d.getDate() - k); return d.toISOString().slice(0, 10); };
    s.data.weights.push({ id: 'e2e-w1', date: day(6), weight: 90.2, waist: null, note: '' }, { id: 'e2e-w2', date: day(3), weight: 89.8, waist: null, note: '' });
    await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: s.version, data: s.data }) });
  });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.click('[data-tab=weight]');
  await page.waitForSelector('.chart-legend');
  await page.waitForSelector('.chart .dot.raw');
  check('peso: media mobile 7 giorni con legenda', /Media mobile 7 giorni/.test(await page.textContent('.chart-legend')) && (await page.locator('.chart .dot.raw').count()) === 3);
  await page.locator('.chart-wrap').first().hover();
  check('grafico: tooltip al passaggio', /kg/.test(await page.textContent('.chart-wrap.hover .chart-tip')));
  await shot(page, '5b-progress-avg');
  const csp = await page.evaluate(() => fetch('/').then((r) => r.headers.get('content-security-policy')));
  check('CSP senza unsafe-inline', !/unsafe-inline/.test(csp) && /style-src 'self'/.test(csp), csp);
  await shot(page, '5-progress');

  // Impostazioni: settimana programma (Programma e calendario), tema chiaro (Aspetto)
  await page.click('.topbar [data-view=settings]');
  await page.click('#content [data-section=program]');
  await page.selectOption('#prog-week', '3');
  await page.click('#program-form button[type=submit]');
  await page.waitForTimeout(500);
  const t4 = await today();
  check('settimana programma impostata', t4.program_week === 3);
  await page.evaluate(() => { location.hash = '#training'; });
  await page.waitForTimeout(300);
  await page.click('.topbar [data-view=settings]');
  await page.click('#content [data-section=look]');
  await page.click('#look-form label.seg:has(input[value=light])');
  await page.waitForTimeout(300);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('tema chiaro', bg === 'rgb(244, 246, 248)' && (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', bg);
  await go('training');
  await page.click('[data-start]');
  const choice = await page.waitForSelector('#modal[open] [data-m=new], #lg-editor');
  if ((await choice.getAttribute('data-m')) === 'new') await choice.click(); // giornata già fatta oggi (D-092)
  await page.waitForSelector('#lg-editor');
  await shot(page, '6-training-light');
  await sessionMenu('cancel');
  await page.click('#modal [data-m=delete]');
  await page.waitForSelector('#content [data-start]');

  // Desktop
  const d = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const dp = await d.newPage();
  dp.on('pageerror', (e) => errors.push('desktop pageerror: ' + e.message));
  await dp.goto(B);
  await dp.fill('#pw', PW);
  await dp.click('#login-form button');
  await dp.waitForSelector('.sidebar');
  await dp.screenshot({ path: `${SHOTS}/m2-7-desktop.png` });
  check('desktop sidebar', await dp.locator('.sidebar').isVisible());

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/m2-error.png' }).catch(() => {});
  console.log('HASH', await global.__page?.evaluate(() => location.hash + ' | ' + document.querySelector('#sync')?.dataset.state + ' ' + document.querySelector('#sync')?.textContent + ' | ' + document.querySelector('#content')?.innerText.slice(0, 300)).catch((x) => x.message));
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
