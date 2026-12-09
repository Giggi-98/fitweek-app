// Test end-to-end dei finding UX: rimozione annullabile (FW-UX-001, sulla scheda modificabile), schede da tastiera
// (FW-UX-002), nessun pulsante dentro una label (FW-UX-003), conferma del ripristino (FW-ARCH-001).
// Esecuzione: scripts/e2e.sh (oppure E2E_ONLY=ux scripts/e2e.sh)
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()), [path, method, body]);
  const ids = async () => (await api('/api/state')).data.routines.A.map((x) => x.id);
  const saved = () => page.waitForSelector('#sync[data-state=ok]', { timeout: 10000 });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  // Nessun promemoria attivo: i popup non devono dipendere dall'ora reale.
  for (const r of (await api('/api/v1/reminders')).items) await api(`/api/v1/reminders/${r.id}`, 'PUT', { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  // FW-UX-001 sulla scheda modificabile (dalla 1.23 la lista della spesa non c'è più, D-049): la rimozione di un
  // esercizio dalla giornata offre "Annulla", anche per più rimozioni di fila e senza rete.
  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await page.click('[data-edit-program]');
  const before = await ids();
  const rows = () => page.locator('#program-panel [data-edit-ex]').count();
  const removeEx = async (id) => {
    await page.click(`[data-edit-ex=${id}]`);
    await page.click('#modal [data-m=remove]');
    await page.waitForSelector('#modal', { state: 'hidden' });
    await page.waitForSelector('#toast:not(.hidden) .toast-action');
  };

  // due rimozioni di fila: restano annullabili tutte e due, con un solo tocco
  await removeEx(before[0]);
  await saved();
  await removeEx(before[1]);
  await saved();
  check('due rimozioni: l\'avviso le conta e offre di annullarle tutte', /2 voci rimosse/.test(await page.textContent('#toast')) && (await page.textContent('#toast .toast-action')) === 'Annulla tutte' && same(await ids(), before.slice(2)), await page.textContent('#toast'));
  await page.screenshot({ path: `${SHOTS}/ux-1b-undo-two.png` });
  await page.click('#toast .toast-action');
  await saved();
  check('due rimozioni: un tocco le riporta entrambe al loro posto, anche sul server', same(await ids(), before) && (await rows()) === before.length, JSON.stringify(await ids()));

  // offline: rimozione e annulla con il server irraggiungibile, poi ritorno della rete
  await page.route('**/api/state', (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
  await removeEx(before[1]);
  check('offline: l\'esercizio è tolto a schermo', (await rows()) === before.length - 1);
  await page.click('#toast .toast-action');
  await page.waitForTimeout(300);
  check('offline: annulla lo riporta a schermo', (await rows()) === before.length);
  await page.unroute('**/api/state');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await saved();
  check('offline: tornata la rete, sul server la giornata è quella di partenza', same(await ids(), before), JSON.stringify(await ids()));

  // senza annullare: la rimozione resta dopo la ricarica
  await removeEx(before[0]);
  await saved();
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  check('rimozione non annullata: resta dopo la ricarica', same(await ids(), before.slice(1)));

  // ---- FW-UX-002: schede da tastiera
  const tabState = () => page.evaluate(() => {
    const list = document.querySelector('[role=tablist][aria-label="Impostazioni"]');
    const tabs = [...list.querySelectorAll('[role=tab]')];
    return {
      selected: tabs.filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.dataset.tab).join(','),
      stops: tabs.filter((t) => t.tabIndex === 0).map((t) => t.dataset.tab).join(','),
      focus: document.activeElement?.dataset?.tab || document.activeElement?.tagName,
    };
  });
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
    return tabState();
  };
  await page.evaluate(() => (location.hash = 'settings'));
  await page.click('[data-tab=general]');
  await page.waitForSelector('#profile-form');
  await page.focus('[role=tablist][aria-label="Impostazioni"] [role=tab][aria-selected=true]');
  let s = await tabState();
  check('schede: Tab si ferma solo sulla scheda attiva', s.selected === 'general' && s.stops === 'general', JSON.stringify(s));
  s = await press('ArrowRight');
  check('schede: freccia destra apre la scheda successiva e ci porta il fuoco', s.selected === 'reminders' && s.stops === 'reminders' && s.focus === 'reminders', JSON.stringify(s));
  s = await press('End');
  check('schede: Fine va all\'ultima', s.selected === 'data' && s.focus === 'data', JSON.stringify(s));
  s = await press('ArrowRight');
  check('schede: dall\'ultima la freccia destra torna alla prima', s.selected === 'general' && s.focus === 'general', JSON.stringify(s));
  s = await press('ArrowLeft');
  check('schede: dalla prima la freccia sinistra va all\'ultima', s.selected === 'data' && s.focus === 'data', JSON.stringify(s));
  s = await press('Home');
  check('schede: Inizio torna alla prima', s.selected === 'general' && s.focus === 'general' && (await page.locator('#profile-form').count()) === 1, JSON.stringify(s));
  await page.click('[data-tab=data]');
  s = await tabState();
  check('schede: il tocco funziona come prima', s.selected === 'data' && s.stops === 'data', JSON.stringify(s));
  // Ogni vista, e dentro la vista ogni scheda principale: così si incontrano anche gli elenchi di schede
  // secondari (giorni dei promemoria, elenchi di Progressi) e i gruppi di opzioni (tema, giornata).
  // FW-UX-003 su tutte le viste: una label contiene solo il controllo e il suo testo, mai un pulsante.
  const semantics = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const bad = { stops: [], panels: [], radios: [], labels: [] };
    const seen = { lists: new Set(), groups: new Set() };
    const inspect = (where) => {
      for (const list of document.querySelectorAll('#content [role=tablist]')) {
        const name = `${where}/${list.getAttribute('aria-label')}`;
        seen.lists.add(list.getAttribute('aria-label'));
        const tabs = [...list.querySelectorAll('[role=tab]')];
        const stops = tabs.filter((t) => t.tabIndex === 0 && !t.disabled).length;
        if (!tabs.length || stops !== 1) bad.stops.push(`${name}: ${tabs.length} schede, ${stops} soste`);
        for (const tab of tabs) {
          const panel = document.getElementById(tab.getAttribute('aria-controls') || '');
          if (!panel || panel.getAttribute('role') !== 'tabpanel') { bad.panels.push(`${name}: ${tab.id || tab.textContent.trim()} senza tabpanel`); continue; }
          const by = panel.getAttribute('aria-labelledby');
          if (!by || !document.getElementById(by)) bad.panels.push(`${name}: ${panel.id} etichetta rotta (${by})`);
          if (tab.getAttribute('aria-selected') === 'true' && by !== tab.id) bad.panels.push(`${name}: ${panel.id} etichettato da ${by}, scheda attiva ${tab.id}`);
        }
      }
      if (document.querySelector('#content label button')) bad.labels.push(where);
      for (const group of document.querySelectorAll('#content [role=radiogroup]')) {
        const name = `${where}/${group.getAttribute('aria-label')}`;
        seen.groups.add(group.getAttribute('aria-label'));
        const radios = [...group.querySelectorAll('[role=radio]')];
        const on = radios.filter((r) => r.getAttribute('aria-checked') === 'true');
        if (!radios.length || on.length !== 1 || radios.filter((r) => r.tabIndex === 0).length !== 1 || on[0].tabIndex !== 0) bad.radios.push(`${name}: ${radios.length} opzioni, ${on.length} scelte`);
        if (group.querySelector('[role=tab], [aria-selected], [aria-controls]')) bad.radios.push(`${name}: attributi da scheda in un gruppo di opzioni`);
      }
    };
    for (const view of ['dashboard', 'training', 'progress', 'settings']) {
      location.hash = view;
      await wait(400);
      const keys = [...document.querySelectorAll('#content [role=tablist] [data-tab]')].map((t) => t.dataset.tab);
      if (!keys.length) inspect(view);
      for (const key of keys) {
        document.querySelector(`#content [role=tablist] [data-tab="${key}"]`).click();
        await wait(500);
        inspect(`${view}:${key}`);
      }
    }
    return { ...bad, lists: [...seen.lists].sort(), groups: [...seen.groups].sort() };
  });
  check('schede: in ogni vista ogni elenco di schede ha una sola sosta per Tab', semantics.stops.length === 0, semantics.stops.join(' | '));
  check('schede: OGNI scheda (non solo quelle con aria-controls) comanda un tabpanel esistente, etichettato dalla scheda attiva', semantics.panels.length === 0, semantics.panels.join(' | '));
  const expectedLists = ['Giorno', 'Impostazioni', 'Progressi', 'Oggi'];
  check('nessun pulsante dentro una label, in nessuna vista', semantics.labels.length === 0, semantics.labels.join(', '));
  check('schede: il controllo ha davvero incontrato gli elenchi secondari', expectedLists.every((l) => semantics.lists.includes(l)), semantics.lists.join(', '));
  check('opzioni: tema e giornata sono gruppi di opzioni con una sola scelta e una sola sosta', semantics.radios.length === 0 && ['Giornata', 'Tema'].every((g) => semantics.groups.includes(g)), `${semantics.radios.join(' | ')} [${semantics.groups.join(', ')}]`);
  // gruppo di opzioni da tastiera: le frecce scelgono il tema e il fuoco resta sull'opzione scelta
  await page.evaluate(() => (location.hash = 'settings'));
  await page.click('[data-tab=general]');
  await page.focus('[role=radiogroup][aria-label="Tema"] [role=radio][aria-checked=true]');
  const themeBefore = await page.evaluate(() => document.activeElement.dataset.themeSet);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  const themeAfter = await page.evaluate(() => ({ focus: document.activeElement?.dataset?.themeSet, checked: document.querySelector('[role=radiogroup][aria-label="Tema"] [aria-checked=true]')?.dataset.themeSet }));
  check('opzioni: freccia destra sceglie il tema successivo e tiene il fuoco', themeAfter.checked !== themeBefore && themeAfter.focus === themeAfter.checked, `${themeBefore} → ${JSON.stringify(themeAfter)}`);
  await page.click(`[data-theme-set=${themeBefore}]`);
  // ---- FW-ARCH-001: la conferma del ripristino dice cosa viene sostituito e cosa resta
  const full = await api('/api/backup');
  const legacy = { format: 'fitweek-backup-v2', version: full.version, data: full.data, workout_sessions: full.workout_sessions };
  // un pasto legacy (l'API non li scrive più, D-051): entra da un backup, come in un'installazione esistente
  await api('/api/v1/restore', 'POST', { ...full, meal_logs: [{ id: 'e2e-keep', date: '2026-11-10', slot: 'lunch', status: 'eaten', description: 'Resta dopo il ripristino', note: '', logged_at: '2026-11-10T12:00:00+01:00', items: [] }] });
  const mealsBefore = (await api('/api/backup')).meal_logs.length;
  const restoreWith = async (obj, accept) => {
    await page.click('.topbar [data-view=settings]');
    await page.click('[data-tab=data]');
    await page.setInputFiles('#import-file', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(obj)) });
    let asked = '';
    page.once('dialog', (d) => { asked = d.message(); (accept ? d.accept() : d.dismiss()).catch(() => {}); }); // già gestita (raro): conta il testo letto
    await page.click('[data-import-backup]');
    for (let i = 0; i < 100 && !asked; i++) await page.waitForTimeout(50);
    return asked;
  };
  let asked = await restoreWith(legacy, false);
  check('ripristino di un backup vecchio: la conferma elenca cosa viene sostituito e cosa resta', /SOSTITUISCE/.test(asked) && /sedute e serie/.test(asked) && /RESTANO come sono ora/.test(asked) && /diario dei pasti/.test(asked) && /sonno/.test(asked), asked.replace(/\n/g, ' ').slice(0, 160));
  check('ripristino annullato: nulla è cambiato', (await api('/api/backup')).meal_logs.length === mealsBefore);
  asked = await restoreWith(legacy, true);
  // attesa con diagnosi: se l'avviso non arriva, il controllo dice cosa c'era a schermo invece di scadere muto
  for (let i = 0; i < 300 && !/Backup ripristinato|Ripristino rifiutato/.test(await page.textContent('#toast')); i++) await page.waitForTimeout(100);
  const done = `${await page.textContent('#toast')}${asked ? '' : ' [nessuna conferma chiesta]'}${(await page.locator('#modal[open]').count()) ? ' [finestra aperta: ' + (await page.textContent('#modal')).slice(0, 80) + ']' : ''}`;
  check('ripristino di un backup vecchio: il diario dei pasti resta e il messaggio lo dice', /Non toccati: .*diario dei pasti/.test(done) && (await api('/api/backup')).meal_logs.length === mealsBefore, done);
  asked = await restoreWith(full, false);
  check('ripristino di un backup completo: la conferma non parla di dati che restano', /SOSTITUISCE/.test(asked) && !/RESTANO/.test(asked) && /copia di tutti i dati attuali/.test(asked), asked.replace(/\n/g, ' ').slice(0, 120));

  // D-052: spegnendo sonno e peso in "Cosa segui" spariscono riquadri e schede, i dati restano
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  await page.uncheck('#tracking-form [name=sleep]');
  await page.uncheck('#tracking-form [name=weight]');
  await page.click('#tracking-form button[type=submit]');
  await saved();
  const f = (await api('/api/state')).data.features;
  await page.click('.bottom-nav [data-view=dashboard]');
  const tilesOff = (await page.locator('[data-sleep]').count()) === 0;
  await page.click('.bottom-nav [data-view=progress]');
  await page.waitForSelector('[data-tab][aria-controls=progress-panel]');
  const progressTabs = await page.locator('[data-tab][aria-controls=progress-panel]').evaluateAll((els) => els.map((e) => e.dataset.tab));
  check('Cosa segui: sonno e peso spenti tolgono riquadri e schede, l\'orologio resta', same(f, { weight: false, sleep: false, watch: true }) && tilesOff && same(progressTabs, ['training', 'heart']), JSON.stringify([f, progressTabs]));

  // D-053: i giorni della palestra si scelgono in Impostazioni e decidono la giornata di oggi
  const wd = String((new Date().getDay() + 6) % 7);
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  for (let i = 0; i < 7; i++) await page.selectOption(`#sch-${i}`, String(i) === wd ? 'C' : '');
  await page.click('#schedule-form button[type=submit]');
  await saved();
  const sched = (await api('/api/state')).data.schedule;
  const todayRoutine = (await api('/api/v1/today')).routine;
  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('[data-pick-routine=C]');
  const chosenDay = await page.textContent('[data-pick-routine=C]');
  check('Giorni della palestra: la scelta è salvata e oggi propone la giornata scelta', same(sched, { [wd]: 'C' }) && todayRoutine === 'C' && chosenDay.includes(['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'][wd]), JSON.stringify([sched, todayRoutine, chosenDay]));
  await page.screenshot({ path: `${SHOTS}/ux-schedule.png` });

  // D-065: la giornata del calendario non fatta ieri compare in Palestra; si segna saltata (con Annulla) o si fa oggi
  {
    const localIso = (daysAgo) => { const d = new Date(Date.now() - daysAgo * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const yd = String((new Date(Date.now() - 864e5).getDay() + 6) % 7);
    const st = await api('/api/state');
    st.data.schedule = { [wd]: 'C', [yd]: 'B' };
    st.data.profile.startDate = localIso(3);
    await api('/api/state', 'PUT', st);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('.bottom-nav [data-view=training]');
    await page.waitForSelector('.missed-note [data-missed-skip]');
    const note = await page.textContent('.missed-note');
    await page.screenshot({ path: `${SHOTS}/ux-missed.png` });
    const skippedYesterday = async () => (await api('/api/v1/workout-sessions?limit=200')).items.filter((x) => x.status === 'skipped' && x.date === localIso(1));
    const until = async (cond) => { for (let i = 0; i < 200 && !(await cond()); i++) await page.waitForTimeout(50); return cond(); };
    await page.click('.missed-note [data-missed-skip]');
    const skipped = await until(async () => (await skippedYesterday()).length === 1);
    const gone = (await page.locator('.missed-note').count()) === 0;
    await page.click('#toast .toast-action');
    const undone = await until(async () => (await skippedYesterday()).length === 0);
    await page.waitForSelector('.missed-note [data-missed-do=B]');
    await page.click('.missed-note [data-missed-do=B]');
    const picked = await page.getAttribute('[data-pick-routine=B]', 'aria-checked');
    check('Giornata non fatta (D-065): si vede, si segna saltata, si annulla e si fa oggi',
      /Da recuperare/.test(note) && /nessuna seduta/.test(note) && skipped && gone && undone && picked === 'true', JSON.stringify([note.slice(0, 80), skipped, gone, undone, picked]));
  }

  // D-054: in rotazione libera oggi propone la giornata dopo l'ultima fatta (qui nessuna: la prima), non quella del calendario
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  await page.check('#schedule-form [name=rotation]');
  await page.click('#schedule-form button[type=submit]');
  await saved();
  const rot = [(await api('/api/state')).data.rotation, (await api('/api/v1/today')).routine];
  await page.click('.bottom-nav [data-view=progress]');
  await page.click('[data-tab=training]');
  const rotHead = await page.textContent('.cons-head');
  check('Rotazione libera: salvata, oggi propone la prima giornata e la costanza conta le sedute', same(rot, [true, 'A']) && /in rotazione/.test(rotHead), JSON.stringify([rot, rotHead]));

  // D-055: la durata del programma si sceglie; settimane proposte e /today la seguono
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  await page.fill('#prog-weeks', '4');
  await page.selectOption('#prog-week', '2');
  await page.click('#program-form button[type=submit]');
  for (let i = 0; i < 200 && !/Programma di 4/.test(await page.textContent('#toast')); i++) await page.waitForTimeout(50);
  const t4 = await api('/api/v1/today');
  const weekOptions = await page.locator('#prog-week option').count();
  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('.week-chips [data-pick-week]');
  const chips = await page.locator('.week-chips [data-pick-week]').count();
  check('Durata del programma: 4 settimane ovunque, settimana scelta mantenuta', same([t4.program_weeks, t4.program_week, t4.program_over, weekOptions], [4, 2, false, 4]) && chips === 4, JSON.stringify([t4.program_weeks, t4.program_week, weekOptions, chips]));

  // D-056: pausa e ripresa del programma dal pannello; in pausa Palestra lo dice e la settimana resta quella
  const toastSays = async (re) => { for (let i = 0; i < 200 && !re.test(await page.textContent('#toast')); i++) await page.waitForTimeout(50); };
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  await page.click('[data-program-pause=pause]');
  await toastSays(/Programma in pausa/);
  const p1 = await api('/api/v1/today');
  await page.click('.bottom-nav [data-view=training]');
  await page.waitForSelector('.week-chips [data-pick-week]');
  const note = /Programma in pausa/.test(await page.textContent('#content'));
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=general]');
  await page.click('[data-program-pause=resume]');
  await toastSays(/Programma ripreso/);
  const p2 = await api('/api/v1/today');
  check('Pausa del programma: ferma e riprende dalla stessa settimana, Palestra lo dice', same([p1.paused, p1.routine, p1.program_week, p2.paused, p2.program_week], [true, null, 2, false, 2]) && note, JSON.stringify([p1.paused, p1.routine, p1.program_week, p2.paused, p2.program_week, note]));

  // D-057: a fine programma Palestra chiede come continuare; ogni scelta ha il suo effetto
  const endProgram = async () => {
    const st = await api('/api/state');
    st.data.programWeeks = 1;
    st.data.profile.startDate = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
    await api('/api/state', 'PUT', st);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('.bottom-nav [data-view=training]');
    await page.waitForSelector('[data-program-end]');
  };
  await endProgram();
  await page.locator('[data-program-end=restart]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/ux-program-end.png` });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('[data-program-end=restart]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/ux-program-end-wide.png` });
  const eyebrow = await page.textContent('#page-eyebrow');
  await page.setViewportSize({ width: 412, height: 915 });
  await page.click('[data-program-end=continue]');
  await page.waitForSelector('[data-program-end=ask]');
  const kept = (await api('/api/state')).data.profile.keepLastWeek;
  await page.click('[data-program-end=ask]');
  await page.click('[data-program-end=extend]');
  await page.waitForSelector('[data-program-end]', { state: 'detached' });
  const ext = await api('/api/v1/today');
  await endProgram();
  await page.click('[data-program-end=restart]');
  await page.waitForSelector('[data-program-end]', { state: 'detached' });
  const rst = await api('/api/v1/today');
  check('Fine del programma: continua, allunga e ricomincia fanno ciò che dicono', /di 1$/.test(eyebrow.trim()) && kept === true && same([ext.program_weeks, ext.program_over], [5, false]) && same([rst.program_week, rst.program_over], [1, false]), JSON.stringify([eyebrow, kept, ext.program_weeks, ext.program_over, rst.program_week, rst.program_over]));

  // D-060: più programmi; si passa a uno nuovo e si torna alla scheda del PDF senza perdere nulla
  {
    const toastHas = async (re) => { for (let i = 0; i < 200 && !re.test(await page.textContent('#toast')); i++) await page.waitForTimeout(50); };
    const pdfRoutines = JSON.stringify((await api('/api/state')).data.routines);
    await page.click('.topbar [data-view=settings]');
    await page.click('[data-tab=general]');
    page.once('dialog', (d) => d.accept());
    await page.click('[data-program-new]');
    await toastHas(/Programma in uso: Programma 2/);
    const fresh = (await api('/api/state')).data;
    await page.fill('#program-name', 'Forza');
    await page.click('#program-name-form button[type=submit]');
    await toastHas(/rinominato: Forza/);
    await saved();
    await page.screenshot({ path: `${SHOTS}/ux-programs.png` });
    const pdf = (await api('/api/state')).data.programs.find((x) => x.name === 'Programma del PDF');
    page.once('dialog', (d) => d.accept());
    await page.click(`[data-program-use="${pdf.id}"]`);
    await toastHas(/Programma in uso: Programma del PDF/);
    await saved();
    const back = (await api('/api/state')).data;
    const forza = back.programs.find((x) => x.name === 'Forza');
    await page.click(`[data-program-drop="${forza.id}"]`);
    await page.locator('#toast', { hasText: 'Forza eliminato' }).waitFor();
    await page.click('#toast button');
    await saved();
    const kept = (await api('/api/state')).data.programs.map((x) => x.name);
    check('Più programmi: nuovo vuoto, ritorno alla scheda del PDF intatta, eliminazione annullabile',
      same(Object.keys(fresh.routines), ['A']) && fresh.authorProgram === false && JSON.stringify(back.routines) === pdfRoutines && back.authorProgram === true && same(kept, ['Forza']),
      JSON.stringify([Object.keys(fresh.routines), back.authorProgram, kept]));
  }

  // D-058: un'installazione nuova non ha la scheda dell'autore: niente PDF né cardio, una giornata vuota, se ne aggiungono altre
  {
    const st = await api('/api/state');
    Object.assign(st.data, { routines: { A: [] }, authorProgram: false, rotation: true, schedule: {} });
    await api('/api/state', 'PUT', st);
    await page.reload();
    await page.waitForSelector('#shell:not(.hidden)');
    await page.click('.bottom-nav [data-view=training]');
    await page.waitForSelector('[data-pick-routine=A]');
    const view = await page.textContent('#content');
    const authorBits = await page.locator('#content a[href="/api/original-pdf"]').count() + (/Cardio|BPM/.test(view) ? 1 : 0);
    await page.click('[data-edit-program]');
    await page.click('[data-add-day]');
    await saved();
    let days = [];
    for (let i = 0; i < 40 && days.length < 2; i++) { // "Sincronizzato" può precedere l'invio: si aspetta il server
      days = Object.keys((await api('/api/state')).data.routines);
      if (days.length < 2) await page.waitForTimeout(250);
    }
    await page.screenshot({ path: `${SHOTS}/ux-new-install.png` });
    await page.click('[data-remove-day]');
    await saved();
    let after = days;
    for (let i = 0; i < 40 && after.length > 1; i++) {
      after = Object.keys((await api('/api/state')).data.routines);
      if (after.length > 1) await page.waitForTimeout(250);
    }
    // D-059: la giornata prende un nome scelto dall'utente
    await page.fill('#day-name', 'Spinta');
    await page.click('#day-name-form button[type=submit]');
    await saved();
    const named = [(await api('/api/state')).data.dayNames, (await page.textContent('[data-pick-routine=A]')).trim(), /Spinta non ha esercizi/.test(await page.textContent('[data-start]'))];
    check('Nome della giornata: salvato e mostrato al posto della lettera', same(named, [{ A: 'Spinta' }, 'Spinta', true]), JSON.stringify(named));
    // §13: programma vuoto: "Primi passi" con i tre modi di cominciare; nessuna seduta vuota da avviare
    await page.click('[data-edit-program]');
    const steps = await page.locator('.first-steps [data-add-ex], .first-steps [data-first-import], .first-steps [data-start-free]').count();
    const startOff = await page.locator('[data-start]').isDisabled();
    await page.screenshot({ path: `${SHOTS}/ux-first-steps.png`, fullPage: true });
    await page.click('.first-steps [data-first-import]');
    const importOpen = await page.locator('#modal', { hasText: 'Copia il prompt' }).isVisible();
    await page.click('#modal [data-m=close]');
    check('Primi passi (§13): con il programma vuoto tre modi di cominciare, importazione raggiungibile, "Inizia" spento',
      steps === 3 && startOff && importOpen, JSON.stringify({ steps, startOff, importOpen }));
    // D-061: avviando la seduta il server riceve la fotografia del programma (nome del programma e della giornata)
    await api('/api/state').then(async (x) => { x.data.routines.A = [{ id: 'n-squat', name: 'Squat', reps: '5', sets: [3] }]; await api('/api/state', 'PUT', x); });
    await page.reload();
    await page.waitForSelector('[data-start]:not([disabled])');
    const firstGone = await page.locator('.first-steps').count() === 0;
    await page.click('[data-start]');
    await saved();
    const plan = (await api('/api/v1/today')).active_session?.plan;
    const inUse = (await api('/api/state')).data.programName; // il programma in uso, rimasto dal passo "Più programmi"
    check('Seduta avviata: fotografia del programma salvata; "Primi passi" sparisce con il primo esercizio',
      firstGone && same(plan, { program: inUse, day: 'Spinta', exercises: [{ id: 'n-squat', name: 'Squat', reps: '5', sets: 3, rest: null, muscle: '' }] }) && !!inUse, JSON.stringify([firstGone, plan, inUse]));
    check('Installazione nuova: nessun dato dell\'autore in Palestra, giornate aggiunte e tolte', authorBits === 0 && /Nessun esercizio/.test(view) && same(days, ['A', 'B']) && same(after, ['A']), JSON.stringify([authorBits, days, after]));
  }

  // D-067: il diario dell'app arriva al server e si vede in Impostazioni → Dati e accesso (una voce scritta dal test:
  // un errore vero farebbe fallire il controllo "nessun errore JS")
  {
    const sent = await page.evaluate(async () => {
      const m = await import('/static/js/applog.js');
      m.log('error', 'e2e', 'prova del diario', 'pila finta');
      return m.sendLogs();
    });
    const onServer = (await api('/api/v1/client-logs?level=error')).items.find((i) => i.message === 'prova del diario');
    const started = (await api('/api/v1/client-logs?level=info')).items.some((i) => /^Avvio web /.test(i.message));
    await page.click('.topbar [data-view=settings]');
    await page.click('[data-tab=data]');
    await page.waitForSelector('.app-log');
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
    await page.locator('.app-log').scrollIntoViewIfNeeded();
    const panelText = await page.textContent('.app-log');
    await page.screenshot({ path: `${SHOTS}/ux-applog.png` });
    check('Diario dell\'app (D-067): voce inviata al server con versione e piattaforma, avvio registrato, visibile in Impostazioni',
      sent && onServer?.platform === 'web' && onServer.detail === 'pila finta' && /^\d+\.\d+\.\d+$/.test(onServer.app_version) && started && /prova del diario/.test(panelText),
      JSON.stringify([sent, onServer, started]));
    // §13: diagnostica da copiare (appunti simulati: il testo copiato si legge dalla pagina)
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied = t; } } }));
    await page.click('[data-applog-copy]');
    await page.locator('#toast', { hasText: 'Diagnostica copiata' }).waitFor();
    const copied = await page.evaluate(() => window.__copied || '');
    check('Copia diagnostica (§13): versione, server, stato dei dati e ultimi eventi, senza i dettagli',
      /^FitWeek \d+\.\d+\.\d+ · web\nServer: stessa origine · \d+\.\d+\.\d+/.test(copied) && /Modifiche in attesa: 0/.test(copied) && /prova del diario/.test(copied) && !/pila finta/.test(copied),
      copied.slice(0, 300));
    // §13: versione e licenze di carattere e icone raggiungibili dall'app
    const info = (await page.locator('.panel', { hasText: 'Privacy e informazioni' }).textContent()).replace(/\s+/g, ' ');
    const licenses = [];
    for (const href of await page.locator('.panel', { hasText: 'Privacy e informazioni' }).locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))) {
      licenses.push((await page.request.get(new URL(href, page.url()).href)).status());
    }
    check('Privacy e informazioni (§13): versione dell\'app, nessun servizio di terzi, licenze di carattere e icone raggiungibili',
      /FitWeek \d+\.\d+\.\d+/.test(info) && /Nessun servizio di terzi/.test(info) && licenses.length === 2 && licenses.every((x) => x === 200), JSON.stringify([info.slice(0, 200), licenses]));
  }

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/ux-error.png' }).catch(() => {});
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
