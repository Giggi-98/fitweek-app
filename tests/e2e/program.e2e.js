// Test end-to-end della 1.13: scheda modificabile con ripristino dal PDF, scelte valide solo per la seduta,
// tipi di serie, recupero per esercizio, obiettivo della serie, record e scheda dell'esercizio.
// Esecuzione: E2E_ONLY=program scripts/e2e.sh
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
  // Due sedute già fatte del Giorno A: lat machine 40×10 ×3 (in cima alle ripetizioni), face pull 15×8.
  const set = (id, ex, i, kg, reps, kind) => api(`/api/v1/workout-sessions/${id}/sets/${ex}/${i}`, 'PUT', { kg, reps, ...(kind ? { kind } : {}) });
  for (const [id, date, kg] of [['e2e-old1', '2026-10-05', 37.5], ['e2e-old2', '2026-10-12', 40]]) {
    await api('/api/v1/workout-sessions', 'POST', { id, routine: 'A', week: 1, date });
    await set(id, 'a1', 1, 20, 12, 'warmup');
    for (const i of [2, 3, 4]) await set(id, 'a1', i, kg, 10);
    await set(id, 'a2', 1, 15, 8);
    await api(`/api/v1/workout-sessions/${id}`, 'PATCH', { status: 'done', duration_min: 60 });
  }
  const state = async () => (await api('/api/state')).data;
  const saved = () => page.waitForSelector('#sync[data-state=ok]');
  // Lo stato sul server dopo un salvataggio partito da poco: l'indicatore può essere ancora "ok" da prima.
  const stateWhen = async (ok) => {
    for (let i = 0; i < 25; i++) {
      const s = await state();
      if (ok(s)) return s;
      await page.waitForTimeout(200);
    }
    return state();
  };
  // "Inizia" su una giornata già registrata oggi chiede prima se correggerla (D-092): qui si vuole una seduta nuova
  const startNew = async () => {
    await page.click('[data-start]');
    const next = await page.waitForSelector('#modal[open] [data-m=new], .set-row, [data-finish]');
    if ((await next.getAttribute('data-m')) === 'new') await next.click();
  };
  const serverState = async (ok) => {
    for (let i = 0; i < 50; i++) {
      const st = (await api('/api/state')).data;
      if (ok(st)) return st;
      await page.waitForTimeout(100);
    }
    return (await api('/api/state')).data;
  };
  const closed = () => page.waitForSelector('#modal', { state: 'hidden' });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');

  // 1. Scheda dell'esercizio dalla riga del programma
  await page.click('#program-panel [data-ex-page=a1]');
  await page.waitForSelector('#modal[open] .chart-wrap svg');
  const pageText = (await page.textContent('#modal-body')).replace(/\s+/g, ' ');
  check('scheda esercizio: carico massimo, massimale stimato e volume senza il riscaldamento', /Carico massimo\s*40 kg/.test(pageText) && /~53,3 kg/.test(pageText) && /1\.200 kg/.test(pageText) && /stima/.test(pageText), pageText.slice(0, 200));
  check('scheda esercizio: ultime sedute con le serie di lavoro', /40×10 · 40×10 · 40×10/.test(pageText) && !/20×12/.test(pageText));
  await page.click('#modal [data-metric=e1rm]');
  await page.waitForSelector('#modal [data-metric=e1rm][aria-checked=true]');
  await page.screenshot({ path: `${SHOTS}/v113-1-esercizio.png` });

  // 2. Editor: serie per settimana, recupero, gruppo; il programma lo segna "modificato"
  await page.click('#modal [data-m=edit]');
  await page.waitForSelector('#xe-name');
  await page.fill('[data-week="0"]', '5');
  await page.selectOption('#xe-rest', '120');
  await page.fill('#xe-video', 'http://non-sicuro.example');
  await page.click('#modal [data-m=save]');
  await page.locator('#toast', { hasText: 'https' }).waitFor();
  await page.fill('#xe-video', '');
  await page.fill('#xe-notes', 'Scapole indietro, petto alto');
  await page.screenshot({ path: `${SHOTS}/v113-2-editor.png` });
  await page.click('#modal [data-m=save]');
  await closed(); await saved();
  let a1 = (await state()).routines.A[0];
  check('editor: serie della settimana 1, recupero e istruzioni (D-074) salvati; link non https rifiutato', a1.sets[0] === 5 && a1.sets[1] === 3 && a1.rest === 120 && a1.video === '' && a1.notes === 'Scapole indietro, petto alto', JSON.stringify(a1));
  await page.locator('#program-panel .ex-line', { hasText: 'modificato' }).waitFor();
  check('programma: esercizio segnato come modificato rispetto al PDF', /diversa da quella del PDF/.test(await page.textContent('#program-panel')));

  // 3. Modifica della giornata: riordino, sostituzione con un esercizio nuovo, rimozione con Annulla
  await page.click('[data-edit-program]');
  await page.click('[data-move-ex=a2][data-dir="-1"]');
  await saved();
  check('riordino: face pull al primo posto', (await stateWhen((s) => s.routines.A[0].id === 'a2')).routines.A[0].id === 'a2');
  await page.click('[data-edit-ex=a3]');
  await page.click('#modal [data-m=replace]');
  await page.fill('#xp-name', 'Alzate laterali');
  await page.click('#modal [data-m=new]');
  await page.waitForSelector('#xe-name');
  await page.click('#modal [data-m=save]');
  await closed(); await saved();
  let st = await state();
  check('sostituzione: il nuovo esercizio prende il posto, il vecchio resta in archivio', st.routines.A[2].name === 'Alzate laterali' && st.exerciseArchive.some((e) => e.id === 'a3') && st.routines.A.length === 7, st.routines.A.map((e) => e.id).join());
  await page.click('[data-edit-ex=a7]');
  await page.click('#modal [data-m=remove]');
  await closed();
  await page.locator('#toast', { hasText: 'tolto da Giorno A' }).waitFor();
  check('rimozione: la riga sparisce subito', (await page.locator('#program-panel [data-ex-page=a7]').count()) === 0);
  await page.click('#toast .toast-action');
  await saved();
  st = await state();
  check('Annulla: l\'esercizio torna al suo posto', st.routines.A[6].id === 'a7' && !st.exerciseArchive.some((e) => e.id === 'a7'), st.routines.A.map((e) => e.id).join());
  await page.screenshot({ path: `${SHOTS}/v113-3-modifica.png`, fullPage: true });

  // D-087: bozza dell'editor. Chiusa per sbaglio (Esc / indietro) resta; "Riprendi" la rimette; "Annulla" la toglie
  {
    const name0 = (await state()).routines.A.find((e) => e.id === 'a4').name;
    await page.click('[data-edit-ex=a4]');
    await page.fill('#xe-name', 'Bozza di prova');
    await page.fill('#xe-reps', '12');
    await page.keyboard.press('Escape');
    await closed();
    await page.locator('[data-draft=resume]').waitFor();
    await page.evaluate(() => document.querySelector('#program-panel').scrollIntoView());
    await page.screenshot({ path: `${SHOTS}/v127-bozza.png` });
    await page.click('[data-draft=resume]');
    await page.waitForSelector('#xe-name');
    const back = await page.evaluate(() => [document.querySelector('#xe-name').value, document.querySelector('#xe-reps').value, Boolean(document.querySelector('#modal [data-m=discard]'))]);
    await page.click('#modal [data-m=close]');
    await closed();
    const left = await page.locator('[data-draft]').count();
    const stored = await page.evaluate(() => localStorage.getItem('fitweek.exerciseDraft.v1'));
    check('Bozza dell\'editor (D-087): chiusa per sbaglio resta, "Riprendi" la rimette, "Annulla" la toglie; nulla salvato',
      back[0] === 'Bozza di prova' && back[1] === '12' && back[2] && left === 0 && stored === null && (await state()).routines.A.find((e) => e.id === 'a4').name === name0,
      JSON.stringify({ back, left, stored }));
  }

  // 4. Ripristino dal PDF: la giornata torna quella verificata, l'esercizio creato resta tra i tuoi
  await page.click('[data-restore-routine]');
  await saved();
  st = await state();
  const pdf = (await api('/api/v1/program/original')).routines.A;
  check('ripristino: Giorno A identico alla scheda del PDF', JSON.stringify(st.routines.A.map(({ rest, muscle, of, step, notes, group, load, perSide, progression, ...e }) => e)) === JSON.stringify(pdf) && st.exerciseArchive.some((e) => e.name === 'Alzate laterali'));
  check('ripristino: sparisce l\'avviso di scheda modificata', !/diversa da quella del PDF/.test(await page.textContent('#program-panel')));
  await page.click('[data-edit-program]');

  // 5. Seduta: obiettivo della serie, tipo di serie, recupero dell'esercizio, record
  await api('/api/state').then(async (s) => { Object.assign(s.data.routines.A[0], { rest: 120, notes: 'Scapole indietro' }); await api('/api/state', 'PUT', s); });
  await page.reload();
  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await startNew();
  await page.waitForSelector('#ex-a1');
  check('logger: istruzioni del programma sotto il nome, distinte dalla nota personale (D-074)', (await page.textContent('#ex-a1 .ex-instr'))?.trim() === 'Scapole indietro' && (await page.locator('#ex-a1 .ex-note').count()) === 1);
  await page.waitForSelector('#ex-a1 .ex-goal');
  const goal = (await page.textContent('#ex-a1 .ex-goal')).replace(/\s+/g, ' ');
  check('obiettivo: dice da dove nasce (40×10, in cima a 8–10) → +2,5 kg dal minimo (§7.5)', /42,5 kg × 8/.test(goal) && /ultima volta 40×10, in cima a 8–10: \+2,5 kg/.test(goal), goal);
  check('ultima volta: solo le serie di lavoro', /40×10 · 40×10 · 40×10/.test(await page.textContent('#ex-a1 .ex-last')) && !/20×12/.test(await page.textContent('#ex-a1 .ex-last')));
  // §7.3: precedente del movimento (anche da un'altra giornata, detta a schermo) o della stessa giornata, a scelta
  {
    await api('/api/v1/workout-sessions', 'POST', { id: 'e2e-otherday', routine: 'B', week: 1, date: '2026-10-14' });
    await set('e2e-otherday', 'a1', 1, 30, 9);
    await api('/api/v1/workout-sessions/e2e-otherday', 'PATCH', { status: 'done', duration_min: 30 });
    await page.reload();
    await page.waitForSelector('#ex-a1 .ex-last');
    const movement = (await page.textContent('#ex-a1 .ex-last')).replace(/\s+/g, ' ');
    await page.evaluate(() => localStorage.setItem('fitweek.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('fitweek.prefs.v1') || '{}'), compareWith: 'day' })));
    await page.reload();
    await page.waitForSelector('#ex-a1 .ex-last');
    const sameDay = (await page.textContent('#ex-a1 .ex-last')).replace(/\s+/g, ' ');
    check('precedente: ultima volta del movimento con la giornata indicata; "stessa giornata" mostra quella di A (§7.3)',
      /Giorno B/.test(movement) && /30×9/.test(movement) && /40×10 · 40×10 · 40×10/.test(sameDay) && !/Giorno B/.test(sameDay), JSON.stringify([movement, sameDay]));
    await page.evaluate(() => localStorage.setItem('fitweek.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('fitweek.prefs.v1') || '{}'), compareWith: 'movement', goals: false })));
    await api('/api/v1/workout-sessions/e2e-otherday', 'DELETE');
    await page.reload();
    await page.waitForSelector('#ex-a1 .ex-last');
    check('obiettivo della serie spento nelle preferenze: nessuna proposta (§7.5)', (await page.locator('.ex-goal').count()) === 0);
    await page.evaluate(() => localStorage.setItem('fitweek.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('fitweek.prefs.v1') || '{}'), goals: true })));
    await page.reload();
    await page.waitForSelector('#ex-a1 .ex-goal');
    await page.locator('#ex-a1').screenshot({ path: `${SHOTS}/program-goal.png` });
    // D-093: regola dell'obiettivo per esercizio, dal menu
    const pickRule = async (v) => { await page.click('[data-ex-menu=a1]'); await page.click(`#modal [data-progression="${v}"]`); await closed(); };
    await pickRule('all');
    await serverState((x) => x.routines.A[0].progression === 'all');
    const allGoal = (await page.textContent('#ex-a1 .ex-goal')).replace(/\s+/g, ' ');
    await pickRule('none');
    await serverState((x) => x.routines.A[0].progression === 'none');
    const noGoal = await page.locator('#ex-a1 .ex-goal').count();
    await pickRule('');
    await serverState((x) => !x.routines.A[0].progression);
    await page.waitForSelector('#ex-a1 .ex-goal');
    check('Regola dell\'obiettivo (D-093): "quando tutte sono in cima" lo spiega, "nessuno" lo toglie, si torna a serie per serie',
      /tutte le 3 serie in cima a 8–10: \+2,5 kg/.test(allGoal) && /42,5 kg × 8/.test(allGoal) && noGoal === 0, JSON.stringify({ allGoal, noGoal }));
  }
  const row = (ex, i) => page.locator(`#ex-${ex} .set-row`).nth(i);
  await row('a1', 0).locator('[data-kind]').click();
  check('tipo di serie: un tocco sul numero la segna riscaldamento', (await row('a1', 0).locator('[data-kind]').textContent()).trim() === 'R' && (await page.locator('#ex-a1 .ex-goal').count()) === 0);
  await row('a1', 0).locator('[data-field=kg]').fill('20');
  await row('a1', 0).locator('[data-field=reps]').fill('12');
  await row('a1', 0).locator('[data-check]').click();
  check('recupero: parte quello dell\'esercizio (2:00)', /^(2:00|1:5\d)$/.test((await page.textContent('#rest-time')).trim()), await page.textContent('#rest-time'));
  check('riscaldamento: nessun record anche se è la prima serie', (await page.locator('#ex-a1 .set-num.pr').count()) === 0);
  await page.click('#ex-a1 [data-goal]');
  check('"Usa" riempie la serie con l\'obiettivo', (await row('a1', 1).locator('[data-field=kg]').inputValue()) === '42,5' && (await row('a1', 1).locator('[data-field=reps]').inputValue()) === '8');
  await row('a1', 1).locator('[data-check]').click();
  await page.waitForSelector('#ex-a1 .set-num.pr');
  check('record in tempo reale: carico e massimale stimato', /record di carico e massimale stimato/.test(await row('a1', 1).locator('[data-kind]').getAttribute('aria-label')), await row('a1', 1).locator('[data-kind]').getAttribute('aria-label'));
  await saved();
  const live = (await api('/api/v1/today')).active_session;
  check('server: tipo della serie salvato', live.sets.find((s) => s.set_index === 1).kind === 'warmup' && live.sets.find((s) => s.set_index === 2).kind === 'normal');

  // D-094: in libbre si vede e si scrive in lb, ma una serie confermata com'era proposta resta con i suoi kg esatti
  {
    const unit = (u) => page.evaluate((x) => localStorage.setItem('fitweek.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('fitweek.prefs.v1') || '{}'), massUnit: x })), u);
    await unit('lb');
    await page.reload();
    await page.waitForSelector('#ex-a1 .set-row');
    const kgIn = row('a1', 2).locator('[data-field=kg]');
    const shown = await kgIn.inputValue();
    const original = Number(await kgIn.getAttribute('data-kg'));
    const legend = (await page.textContent('#ex-a1 .set-legend')).replace(/\s+/g, ' ');
    await row('a1', 2).locator('[data-check]').click();
    await saved();
    const third = (await api('/api/v1/today')).active_session.sets.find((x) => x.exercise_id === 'a1' && x.set_index === 3);
    check('kg/lb (D-094): campo e legenda in lb, serie confermata salvata con gli stessi kg (nessun arrotondamento)',
      /lb/.test(legend) && shown === String(Math.round(original / 0.45359237 * 100) / 100).replace('.', ',') && third?.kg === original,
      JSON.stringify({ legend, shown, original, saved: third?.kg }));
    await page.click('.bottom-nav [data-view=progress]');
    await page.click('[data-tab=training]');
    await page.waitForSelector('#ex-pick');
    const loads = await page.textContent('#content');
    await unit('kg');
    await api(`/api/v1/workout-sessions/${(await api('/api/v1/today')).active_session.id}/sets/a1/3`, 'DELETE'); // il seguito conta il volume senza questa serie
    await page.reload();
    await page.click('.bottom-nav [data-view=training]');
    await page.waitForSelector('#ex-a1 .set-row');
    check('kg/lb: anche Progressi mostra lb; tornando a kg la seduta è di nuovo in kg', /\d lb/.test(loads) && /kg/.test(await page.textContent('#ex-a1 .set-legend')));
  }

  // 6. Solo per oggi: sostituisci, salta, aggiungi, cambia il recupero dal menu
  await page.click('[data-ex-menu=a2]');
  await page.click('#modal [data-m=swap]');
  await page.fill('#xp-name', 'Rear delt machine');
  await page.click('#modal [data-m=new]');
  await closed();
  const swapped = page.locator('.ex-card', { hasText: 'Rear delt machine' });
  check('sostituisci solo oggi: nuovo esercizio al posto del face pull', /al posto di Face pull al cavo, solo oggi/.test(await swapped.textContent()) && (await page.locator('#ex-a2').count()) === 0);
  await page.click('[data-ex-menu=a4]');
  await page.click('#modal [data-m=skip]');
  await closed();
  check('salta oggi: l\'esercizio esce dalla seduta e si può riprendere', (await page.locator('#ex-a4').count()) === 0 && (await page.locator('[data-unskip=a4]').count()) === 1);
  check('le serie previste seguono la seduta di oggi', /\/1[0-9] serie/.test(await page.textContent('.wk-meta')), await page.textContent('.wk-meta'));
  await page.click('[data-add-today]');
  await page.click('#modal [data-pick=b1]');
  await closed();
  check('aggiungi a questa seduta: esercizio di un\'altra giornata', /aggiunto oggi/.test(await page.textContent('#ex-b1')));
  await page.click('[data-ex-menu=a5]');
  await page.click('#modal [data-rest="180"]');
  await closed(); await saved();
  st = await state();
  check('la scheda non cambia per le scelte di oggi; il recupero scelto resta', st.routines.A.map((e) => e.id).join() === 'a1,a2,a3,a4,a5,a6,a7' && st.routines.A[4].rest === 180 && st.exerciseArchive.some((e) => e.name === 'Rear delt machine'));
  // D-091: kg di un manubrio e ripetizioni per lato, scelti dal menu dell'esercizio
  await page.click('[data-ex-menu=a5]');
  await page.click('#modal [data-unit=load]');
  await closed();
  await page.click('[data-ex-menu=a5]');
  const platesGone = (await page.locator('#modal [data-m=plates]').count()) === 0;
  await page.click('#modal [data-unit=side]');
  await closed();
  const units = await serverState((x) => x.routines.A[4].load === 'perDumbbell' && x.routines.A[4].perSide === true);
  const unitRow = await page.evaluate(() => [document.querySelector('#ex-a5 .ex-meta')?.textContent || '', document.querySelector('#ex-a5 [data-field=kg]')?.getAttribute('placeholder')]);
  check('Kg di un manubrio e ripetizioni per lato (D-091): salvati, mostrati in seduta, niente dischi per i manubri',
    platesGone && /rip\. per lato/.test(unitRow[0]) && /kg di un manubrio/.test(unitRow[0]) && unitRow[1] === 'kg/man.' && units.routines.A[4].rest === 180, JSON.stringify({ unitRow, platesGone }));
  await page.click('[data-ex-menu=a5]');
  await page.click('#modal [data-unit=load]');
  await closed();
  await page.click('[data-ex-menu=a5]');
  await page.click('#modal [data-unit=side]');
  await closed();
  await serverState((x) => !x.routines.A[4].load && !x.routines.A[4].perSide);
  await swapped.locator('[data-field=kg]').first().fill('25');
  await swapped.locator('[data-field=reps]').first().fill('10');
  await swapped.locator('[data-check]').first().click();
  await page.screenshot({ path: `${SHOTS}/v113-4-seduta.png`, fullPage: true });

  // 7. Fine seduta: confronto per esercizio e record; lo storico ha il nome dell'esercizio di oggi
  await page.click('[data-finish]');
  await page.waitForSelector('.hero.finish');
  const sum = (await page.textContent('.hero.finish')).replace(/\s+/g, ' ');
  check('riepilogo: record con il tipo e confronto con l\'ultima volta', /Record: Lat machine \(carico, massimale stimato\)/.test(sum) && /42,5×8/.test(sum) && /ultima 40×10/.test(sum) && /prima volta/.test(sum), sum.slice(0, 400));
  check('riepilogo: il volume non conta il riscaldamento (340 + 250 kg)', /590/.test(sum), sum.slice(0, 160));
  await page.screenshot({ path: `${SHOTS}/v113-5-riepilogo.png`, fullPage: true });
  await page.click('[data-close-summary]');
  await page.click('.bottom-nav [data-view=progress]');
  await page.click('[data-tab=training]');
  const prog = (await page.textContent('#content')).replace(/\s+/g, ' ');
  check('progressi: serie per gruppo della settimana e storico con l\'esercizio usato solo oggi', /Serie per gruppo/.test(prog) && /Dorsali/.test(prog) && /Rear delt machine/.test(prog), prog.slice(0, 200));

  check('nessun attributo style nell\'HTML generato', (await page.locator('#content [style]:not([data-pct-w]):not([data-pct-h]):not([data-vars]):not(.chart-wrap *)').count()) === 0);
  // D-062: storico collegato (esercizio archiviato con una seduta → a1) e stesso nome riconosciuto
  {
    const st = await api('/api/state');
    st.data.exerciseArchive = [...(st.data.exerciseArchive || []), { id: 'x-oldlat', name: 'Lat vecchia', reps: '10', sets: [3], video: '' }];
    await api('/api/state', 'PUT', st);
    await api('/api/v1/workout-sessions', 'POST', { id: 'e2e-link', routine: 'A', week: 1, date: '2026-09-01' });
    await set('e2e-link', 'x-oldlat', 1, 30, 10);
    await api('/api/v1/workout-sessions/e2e-link', 'PATCH', { status: 'done' });
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('.bottom-nav [data-view=training]');
    await page.click('[data-pick-routine=A]'); // a1 sta nel Giorno A, qualunque sia oggi
    await page.click('#program-panel [data-ex-page=a1]');
    const count = async () => Number((/(\d+) sedut/.exec(await page.textContent('#modal-body')) || [])[1] || 0);
    const before = await count();
    await page.click('#modal-body [data-m=link]');
    await page.click('#modal-body [data-pick=x-oldlat]');
    await page.waitForSelector('#modal-body [data-unlink=x-oldlat]');
    const after = await count();
    await page.screenshot({ path: `${SHOTS}/program-linked.png` });
    await saved();
    const links = (await api('/api/state')).data.exerciseLinks;
    await page.click('#modal-body [data-unlink=x-oldlat]');
    await page.waitForSelector('#modal-body [data-m=link]');
    const unlinked = await count();
    await saved();
    check('Storico collegato: le sedute dell\'altro esercizio contano, e scollegando tornano separate', after === before + 1 && unlinked === before && JSON.stringify(links) === '{"x-oldlat":"a1"}', JSON.stringify([before, after, unlinked, links]));
    await page.click('#modal-body [data-m=close]');
    const a1 = (await api('/api/state')).data.routines.A.find((e) => e.id === 'a1');
    await page.click('[data-edit-program]');
    await page.click('[data-add-ex]');
    await page.fill('#xp-name', `  ${a1.name.toUpperCase()} `);
    await page.click('#modal-body [data-m=new]'); // il nome c'è già nella giornata: la conferma (accettata) propone un'altra volta
    await page.waitForSelector('#xe-name');
    const editorText = await page.textContent('#modal-body');
    await page.click('#modal-body [data-m=save]');
    await saved();
    const dayA = (await api('/api/state')).data.routines.A;
    const again = dayA.find((e) => e.of === 'a1');
    check('Un\'altra volta nella giornata (D-063): id proprio, stesso movimento, nessun doppione dell\'originale',
      again && again.id !== 'a1' && again.name === `${a1.name} · 2ª` && dayA.filter((e) => e.name === a1.name).length === 1 && /serie e storico restano separati/.test(editorText),
      JSON.stringify(again));
    await page.click(`#program-panel [data-ex-page="${again.id}"]`);
    const againPage = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/program-again.png` });
    check('Un\'altra volta: storico separato da quello dell\'originale', /Ancora nessuna serie registrata/.test(againPage) && /un'altra volta di/.test(againPage), againPage.slice(0, 200));
    await page.click('#modal-body [data-m=close]');

    // D-064: le modifiche di oggi hanno lasciato la versione di prima; tornarci la ripristina e tiene quella attuale
    const prev = (await api('/api/state')).data;
    const rev = prev.programRevisions.find((r) => r.programId === prev.programId);
    const sessionsBefore = JSON.stringify(await api('/api/v1/workout-sessions'));
    await page.click('.topbar [data-view=settings]');
    await page.click('[data-tab=general]');
    await page.click(`[data-revision-view="${rev.id}"]`);
    const revText = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/program-revision.png` });
    await page.click('#modal-body [data-m=restore]');
    await saved();
    const restored = (await api('/api/state')).data;
    check('Versioni (D-064): la versione di prima delle modifiche di oggi si vede e si riprende',
      /Torna a questa versione/.test(revText) && JSON.stringify(restored.routines) === JSON.stringify(rev.routines) && !restored.routines.A.some((e) => e.of),
      revText.slice(0, 200));
    check('Versioni: quella attuale resta tra le versioni, lo storico delle sedute non cambia',
      restored.programRevisions.some((r) => JSON.stringify(r.routines) === JSON.stringify(prev.routines)) && JSON.stringify(await api('/api/v1/workout-sessions')) === sessionsBefore);
  }

  // D-068: importare un programma (file sbagliato con motivo, anteprima con i punti da verificare, salvato tra i
  // programmi senza cambiare quello in uso), usarlo, segnare i punti verificati, esportarlo e rileggere il file
  {
    const { EXAMPLE } = await page.evaluate(() => import('/static/js/workout/programformat.js').then((m) => ({ EXAMPLE: m.EXAMPLE })));
    const file = { ...EXAMPLE, unresolved: [{ path: 'program.days[0].exercises[0].prescriptions[1]', original: '4x8-10?', page: 2, reason: 'Numero di serie poco leggibile' }] };
    const inUse = (await api('/api/state')).data.programName;
    await page.click('[data-program-import]');
    await page.fill('#program-text', '{"format": "altro"}');
    await page.click('#modal-body [data-m=read]');
    await page.waitForSelector('#modal-body [role=alert]');
    const refused = await page.textContent('#modal-body [role=alert]');
    const keptAfterRefusal = await page.inputValue('#program-text');
    await page.fill('#program-text', 'Ecco il file:\n```json\n' + JSON.stringify(file) + '\n```');
    await page.click('#modal-body [data-m=read]');
    await page.waitForSelector('#modal-body [data-m=save]');
    const preview = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/program-import-preview.png` });
    await page.click('#modal-body [data-m=edit]');
    await page.waitForSelector('#program-text');
    const keptForEdit = await page.inputValue('#program-text');
    await page.click('#modal-body [data-m=read]');
    await page.waitForSelector('#modal-body [data-m=save]');
    check('Import: dopo un rifiuto e da "Correggi il testo" il testo incollato resta nel campo',
      keptAfterRefusal === '{"format": "altro"}' && keptForEdit.includes('"Esempio del formato"'), keptAfterRefusal);
    const untouched = (await api('/api/state')).data.programs.length;
    await page.click('#modal-body [data-m=save]');
    await closed();
    await saved();
    const after = (await api('/api/state')).data;
    const imported = after.programs.find((x) => x.name === 'Esempio del formato');
    check('Import (D-068): file di un altro formato rifiutato con il motivo, nulla salvato prima della conferma',
      /Non è un programma FitWeek/.test(refused) && untouched === after.programs.length - 1, refused);
    check('Import: anteprima con giornate, serie per settimana e punto da verificare leggibile',
      /Seduta A/.test(preview) && /3 \(sett\. 1\) · 4 \(sett\. 2\) × 8–10/.test(preview) && /Seduta A → Lat machine → settimana 2/.test(preview) && /Numero di serie poco leggibile/.test(preview) && /Non importato/.test(preview), preview.slice(0, 300));
    check('Import: salvato tra i programmi con i punti da verificare, il programma in uso non cambia',
      after.programName === inUse && imported?.programFile?.checks?.length === 1 && imported.routines.A.map((e) => e.reps).join() === '8–10,30 s', JSON.stringify(imported?.programFile));
    await page.click(`[data-program-use="${imported.id}"]`);
    await saved();
    await page.waitForSelector('[data-program-checked="0"]');
    await page.screenshot({ path: `${SHOTS}/program-import-checks.png` });
    await page.click('[data-check-open="0"]');
    await page.waitForSelector('#xe-name');
    const opened = await page.inputValue('#xe-name');
    await page.click('#modal [data-m=close]');
    await closed();
    check('Punto da verificare (D-088): "Apri" porta all\'editor del suo esercizio', opened === 'Lat machine', opened);
    await page.click('[data-program-checked="0"]');
    const active = await serverState((st) => st.programFile?.checks?.length === 0);
    check('Import: usato, i punti si vedono e "Ho verificato" li toglie',
      active.programName === 'Esempio del formato' && active.programFile.checks.length === 0 && active.programFile.fingerprint === imported.programFile.fingerprint);
    await page.click('[data-program-export=""]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#modal-body [data-m=file]')]);
    const exported = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
    await page.click('#modal-body [data-m=close]');
    const again = await page.evaluate((text) => import('/static/js/workout/programfile.js').then((m) => m.readProgramFile(text)), JSON.stringify(exported));
    check('Export: file con nome dal titolo, rileggibile senza errori, stesse giornate e serie',
      dl.suggestedFilename() === 'esempio-del-formato.fitweek.json' && !again.errors && again.checks.length === 0 &&
      JSON.stringify(exported.program.days[0].exercises.map((o) => o.prescriptions.map((x) => [x.weeks, x.setGroups[0].count]))) === JSON.stringify([[[[1], 3], [[2], 4]], [[[1, 2], 2]]]),
      JSON.stringify(again.errors || exported.program.days[0]));
  }

  // D-069: aggiornare il programma in uso da un file: differenze prima, stesso id per lo stesso nome, versione di prima
  {
    const before = (await api('/api/state')).data;
    const file = (await page.evaluate(() => import('/static/js/workout/programfile.js').then(async (m) => m.toProgramFile({ ...(await (await fetch('/api/state')).json()).data, name: 'Esempio v2' }))));
    file.program.days[0].exercises[0].prescriptions = [{ weeks: [1, 2], setGroups: [{ count: 5, kind: 'normal', target: { type: 'reps', min: 6, max: 8 }, restSeconds: 90, load: null }] }];
    file.catalog.find((c) => c.name === 'Plank').name = 'Plank laterale';
    await page.click('[data-program-import]');
    await page.fill('#program-text', JSON.stringify(file));
    await page.click('#modal-body [data-m=read]');
    await page.waitForSelector('#modal-body [data-m=update]');
    await page.click('#modal-body [data-m=update]');
    await page.waitForSelector('#modal-body [data-m=apply]');
    const diff = await page.textContent('#modal-body');
    await page.screenshot({ path: `${SHOTS}/program-import-update.png` });
    await page.click('#modal-body [data-m=apply]');
    await closed();
    await saved();
    const after = (await api('/api/state')).data;
    const lat = before.routines.A[0];
    check('Aggiorna da file (D-069): differenze mostrate prima di confermare',
      /Nuovi \(1\)\s*Plank laterale/.test(diff) && /Escono \(restano nello storico\) \(1\)\s*Plank(?! laterale)/.test(diff) && /Cambiano \(1\)\s*Lat machine/.test(diff), diff.slice(0, 400));
    check('Aggiorna da file: stesso nome = stesso id, nome e programma attivo restano, versione di prima e archivio',
      after.routines.A[0].id === lat.id && after.routines.A[0].sets.join() === '5,5' && after.routines.A[0].rest === 90 && after.programName === before.programName && after.programId === before.programId &&
      after.programRevisions.some((r) => r.programId === before.programId && JSON.stringify(r.routines) === JSON.stringify(before.routines)) && after.exerciseArchive.some((e) => e.id === before.routines.A[1].id),
      JSON.stringify(after.routines.A.map((e) => [e.id, e.name, e.sets])));
  }

  // F5: duplicare il programma in uso; storico degli allenamenti in CSV (non un backup)
  {
    const name = (await api('/api/state')).data.programName;
    await page.click('[data-program-duplicate]');
    await saved();
    const copy = (await api('/api/state')).data.programs.find((x) => x.name === `${name} (copia)`);
    check('Duplica: copia del programma in uso tra i programmi, stessi esercizi', !!copy && JSON.stringify(copy.routines) === JSON.stringify((await api('/api/state')).data.routines), JSON.stringify(copy?.name));
    await page.click('[data-tab=data]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-history-csv]')]);
    const csv = require('fs').readFileSync(await dl.path(), 'utf8');
    check('Storico in CSV: intestazione e serie delle sedute concluse, riscaldamento indicato',
      /^﻿Data;Programma;Giornata/.test(csv) && /2026-10-05;.*;Lat machine;1;riscaldamento;20;12;/.test(csv) && /2026-10-12;.*;Lat machine;2;normale;40;10;;sì/.test(csv),
      csv.split('\n').slice(0, 3).join(' | '));
  }

  // D-071: allenamento libero: nessuna giornata del programma, esercizi scelti al momento, la rotazione non si sposta
  {
    const todayBefore = (await api('/api/v1/today')).routine;
    await page.click('.bottom-nav [data-view=training]');
    await page.click('[data-start-free]');
    await page.waitForSelector('#modal [data-pick]');
    const pickId = await page.getAttribute('#modal [data-pick]', 'data-pick');
    await page.click(`#modal [data-pick="${pickId}"]`);
    await closed();
    const row = page.locator(`[id="ex-${pickId}"] .set-row`).first();
    await row.locator('[data-field=kg]').fill('30');
    await row.locator('[data-field=reps]').fill('10');
    await row.locator('[data-check]').click();
    await saved();
    const head = await page.textContent('#content');
    await page.screenshot({ path: `${SHOTS}/program-free.png` });
    // D-072: passo del peso scelto per l'esercizio: il + della serie dopo avanza di 5 kg
    await page.click(`[data-ex-menu="${pickId}"]`);
    await page.click('#modal [data-kgstep="5"]');
    await closed();
    await saved();
    const next = page.locator(`[id="ex-${pickId}"] .set-row`).nth(1);
    await next.locator('[data-field=kg]').fill('30');
    await next.locator('[data-step=kg][data-dir="1"]').click();
    const stepped = await next.locator('[data-field=kg]').inputValue();
    const stepSaved = (await api('/api/state')).data.routines.A.concat((await api('/api/state')).data.exerciseArchive).find((e) => e.id === pickId)?.step;
    check('Passo del peso per esercizio (D-072): scelto dal menu, salvato, il + avanza di 5 kg', stepped === '35' && stepSaved === 5, JSON.stringify([stepped, stepSaved]));
    await page.click('[data-finish]');
    await page.waitForSelector('.hero.finish');
    await saved();
    const free = (await api('/api/v1/workout-sessions?limit=5')).items.find((x) => x.routine === 'libero');
    check('Allenamento libero (D-071): seduta senza giornata, esercizio scelto, serie registrata e conclusa',
      /Allenamento libero/.test(head) && free?.status === 'done' && free.plan.day === 'Allenamento libero' && free.sets.some((x) => x.exercise_id === pickId && x.kg === 30 && x.completed),
      JSON.stringify(free && { status: free.status, plan: free.plan, sets: free.sets }));
    check('Allenamento libero: la giornata proposta oggi non cambia', (await api('/api/v1/today')).routine === todayBefore, todayBefore);
    // D-077: dal riepilogo diventa una giornata nuova, con lo stesso esercizio e le serie fatte
    const daysBefore = Object.keys((await api('/api/state')).data.routines);
    await page.click('[data-save-as-day]');
    await page.locator('#toast', { hasText: 'Salvato come' }).waitFor();
    const after = await serverState((st) => Object.keys(st.routines).length > daysBefore.length);
    const newKey = Object.keys(after.routines).find((k) => !daysBefore.includes(k));
    check('Allenamento libero salvato come giornata (D-077): esercizio con il suo id e 1 serie fatta per settimana',
      newKey && after.routines[newKey].length === 1 && after.routines[newKey][0].id === pickId && after.routines[newKey][0].sets.every((n) => n === 1),
      JSON.stringify(newKey && after.routines[newKey]));
    await page.click('[data-close-summary]');
    // la giornata di prova si toglie, perché i passi seguenti contano sulle giornate di prima
    await api('/api/state').then(async (st) => { delete st.data.routines[newKey]; await api('/api/state', 'PUT', st); });
    await page.reload();
  }

  // D-078: superserie: legate nell'editor, in seduta si passa al secondo esercizio senza recupero
  {
    await page.click('.bottom-nav [data-view=training]');
    await page.click('[data-pick-routine=A]');
    await page.click('[data-edit-program]');
    await page.click('[data-link-ex="0"]');
    const st = await serverState((x) => x.routines.A[0].group && x.routines.A[0].group === x.routines.A[1].group);
    const [a, b] = st.routines.A.map((e) => e.id);
    const linked = st.routines.A[0].group && st.routines.A[0].group === st.routines.A[1].group && !st.routines.A[2]?.group;
    await page.click('[data-edit-program]');
    const pills = await page.locator('#program-panel .pill', { hasText: 'superserie' }).count();
    await startNew();
    await page.locator(`[id="ex-${a}"] .set-row`).first().locator('[data-check]').click();
    await page.locator('#toast', { hasText: 'Superserie: ora' }).waitFor();
    const restAfterFirst = await page.locator('#rest-bar').isVisible();
    await page.locator(`[id="ex-${b}"] .set-row`).first().locator('[data-field=reps]').fill('30');
    await page.locator(`[id="ex-${b}"] .set-row`).first().locator('[data-check]').click();
    await page.waitForSelector('#rest-bar:not(.hidden)');
    await page.locator(`[id="ex-${a}"]`).screenshot({ path: `${SHOTS}/program-superset.png` });
    check('Superserie (D-078): legate nella giornata, segnate nel programma; dopo il primo niente recupero, dopo il secondo sì',
      linked && pills === 2 && !restAfterFirst, JSON.stringify({ linked, pills, restAfterFirst }));
    // §7.4: schermo acceso durante la seduta solo se l'utente lo vuole (Wake Lock simulato, contato per pagina)
    await page.addInitScript(() => {
      window.__locks = 0;
      Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__locks++; return { addEventListener() {}, release: async () => {} }; } } });
    });
    const setPref = (v) => page.evaluate((awake) => localStorage.setItem('fitweek.prefs.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('fitweek.prefs.v1') || '{}'), awake })), v);
    await setPref(false);
    await page.reload();
    await page.waitForSelector('.ex-card');
    const locksOff = await page.evaluate(() => window.__locks);
    await setPref(true);
    await page.reload();
    await page.waitForSelector('.ex-card');
    const locksOn = await page.evaluate(() => window.__locks);
    check('Schermo acceso in seduta (§7.4): richiesto con la preferenza accesa, mai con quella spenta', locksOff === 0 && locksOn > 0, JSON.stringify({ locksOff, locksOn }));
    await page.click('[data-cancel-session]');
    await saved();
    await api('/api/state').then(async (x) => { x.data.routines.A.forEach((e) => delete e.group); await api('/api/state', 'PUT', x); });
    await page.reload();
  }

  // D-083: duplicare una giornata (stessi esercizi, stesso id, nome con "(copia)")
  {
    await page.click('.bottom-nav [data-view=training]');
    await page.click('[data-pick-routine=A]');
    await page.click('[data-edit-program]');
    const before = (await api('/api/state')).data;
    await page.click('[data-copy-day]');
    const after = await serverState((x) => Object.keys(x.routines).length > Object.keys(before.routines).length);
    const key = Object.keys(after.routines).find((k) => !before.routines[k]);
    const shown = await page.locator('[data-pick-routine].active, [data-pick-routine][aria-checked=true]').first().textContent().catch(() => '');
    check('Giornata duplicata (D-083): stessi esercizi con lo stesso id, nome "(copia)", è quella mostrata',
      key && JSON.stringify(after.routines[key].map((e) => e.id)) === JSON.stringify(before.routines.A.map((e) => e.id)) && /\(copia\)/.test(after.dayNames?.[key] || '') && /\(copia\)/.test(shown),
      JSON.stringify({ key, names: after.dayNames, shown }));
    // D-086: la copia (ultima) passa prima, poi torna dov'era
    const order = Object.keys(after.routines);
    const lastDisabled = await page.locator('[data-move-day="1"]').isDisabled();
    await page.click('[data-move-day="-1"]');
    const moved = await serverState((x) => Object.keys(x.routines).join() !== order.join());
    check('Ordine delle giornate (D-086): "Prima" sposta la giornata sul server; "Dopo" è spento sull\'ultima',
      lastDisabled && Object.keys(moved.routines).join() === [...order.slice(0, -2), key, order.at(-2)].join(), JSON.stringify({ order, moved: Object.keys(moved.routines), lastDisabled }));
    await page.click('[data-move-day="1"]');
    await serverState((x) => Object.keys(x.routines).join() === order.join());
    await page.click('[data-edit-program]');
    await api('/api/state').then(async (x) => { delete x.data.routines[key]; delete x.data.dayNames[key]; await api('/api/state', 'PUT', x); });
    await page.reload();
  }

  // D-089: copia di una settimana, con l'anteprima
  {
    const before = (await api('/api/state')).data;
    // serie note: la prima settimana diversa dall'ultima nel primo esercizio di A
    const weeksN = before.programWeeks || 8;
    await api('/api/state').then(async (x) => { x.data.routines.A[0].sets = Array.from({ length: weeksN }, (_, k) => (k === weeksN - 1 ? 5 : 2)); await api('/api/state', 'PUT', x); });
    await page.reload();
    await page.click('.bottom-nav [data-view=training]');
    await page.click('[data-pick-routine=A]');
    await page.click('[data-edit-program]');
    await page.click('[data-copy-week]');
    const lastWeek = String(await page.$$eval('#cw-from option', (o) => o.length));
    await page.selectOption('#cw-from', lastWeek);
    await page.selectOption('#cw-first', '1');
    await page.selectOption('#cw-last', '1');
    const preview = await page.textContent('#cw-preview');
    await page.screenshot({ path: `${SHOTS}/v127-copia-settimana.png` });
    await page.click('#modal [data-m=apply]');
    await closed();
    const after = await serverState((x) => Number(x.routines.A[0].sets[0]) === 5);
    const ok = after.routines.A[0].sets.slice(1, -1).every((n) => Number(n) === 2) && Object.keys(before.routines).filter((k) => k !== 'A').every((k) => JSON.stringify(after.routines[k]) === JSON.stringify(before.routines[k]));
    check('Copia di una settimana (D-089): anteprima di cosa cambia, poi la settimana 1 prende le serie dell\'ultima solo in questa giornata',
      /Cambiano/.test(preview) && ok, JSON.stringify({ preview: preview.slice(0, 160), A: after.routines.A.map((e) => e.sets) }));
    await page.click('[data-edit-program]');
    await api('/api/state').then(async (x) => { x.data.routines = before.routines; x.data.exerciseArchive = before.exerciseArchive; await api('/api/state', 'PUT', x); });
    await page.reload();
  }

  // §7.6: confronto tra le ultime 4 settimane e le 4 prima, in tabella (le sedute di prova di ottobre sono più vecchie)
  {
    await page.click('.bottom-nav [data-view=progress]');
    await page.click('[data-tab=training]');
    const panelText = (await page.locator('.panel', { hasText: 'Confronto tra periodi' }).first().textContent()).replace(/\s+/g, ' ');
    await page.locator('.panel', { hasText: 'Confronto tra periodi' }).first().screenshot({ path: `${SHOTS}/progress-periods.png` });
    const done = (await api('/api/v1/workout-sessions?status=done&limit=50')).items.filter((x) => x.date >= '2026-11-12').length;
    // §7.6: calendario del mese con i giorni di allenamento; un giorno apre la seduta, si sfoglia all'indietro
    const ym = new Date().toISOString().slice(0, 7);
    const doneDays = new Set((await api('/api/v1/workout-sessions?status=done&limit=100')).items.filter((x) => x.date.startsWith(ym)).map((x) => x.date)).size;
    const calDays = await page.locator('table.cal td.done').count();
    await page.locator('.panel', { hasText: 'Storico allenamenti' }).first().screenshot({ path: `${SHOTS}/progress-calendar.png` });
    const nextOff = await page.locator('[data-cal-month="1"]').isDisabled();
    await page.locator('table.cal td.done button').first().click();
    const opened = await page.locator('#modal .es-row').count() > 0;
    await page.click('#modal [data-m=close]');
    await closed();
    await page.click('[data-cal-month="-1"]');
    const prevNextOn = !(await page.locator('[data-cal-month="1"]').isDisabled());
    check('Calendario delle sedute (§7.6): giorni con seduta del mese, un giorno apre la seduta, mesi sfogliabili ma non oltre oggi',
      calDays === doneDays && doneDays > 0 && nextOff && opened && prevNextOn, JSON.stringify({ calDays, doneDays, nextOff, opened, prevNextOn }));
    check('Progressi: ultime 4 settimane contro le 4 prima; periodo senza sedute = "—", non zero',
      new RegExp(`Sedute ?${done} ?—`).test(panelText) && /Nessuna seduta nelle 4 settimane prima/.test(panelText), panelText.slice(0, 300));
  }

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/v113-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
