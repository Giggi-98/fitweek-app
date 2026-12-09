// Test e2e dell'integrazione Android: simula il bridge Capacitor nel browser e verifica le notifiche
// programmate dai promemoria reali del server, il tocco su una notifica, il download dell'APK e
// l'aggiornamento dell'app (versione installata più vecchia di quella sul server → installazione dal plugin).
// Esecuzione: scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

// Finto bridge Capacitor: registra le chiamate al plugin in window.__ln
const FAKE_CAPACITOR = () => {
  const listeners = {};
  window.__ln = { scheduled: [], cancelled: [], channels: [], listeners };
  // Una notifica di un promemoria di pasto programmata da una versione precedente (1.22): va tolta (D-049).
  let pending = [{ id: 4242, title: 'Cena', body: '', channelId: 'promemoria', extra: { reminderId: 'legacy-dinner', date: '2099-01-01' }, schedule: { at: new Date(Date.now() + 3600e3), allowWhileIdle: true } }];
  window.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      LocalNotifications: {
        checkPermissions: async () => ({ display: 'granted' }),
        requestPermissions: async () => ({ display: 'granted' }),
        checkExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
        changeExactNotificationSetting: async () => ({ exact_alarm: 'granted' }),
        createChannel: async (c) => window.__ln.channels.push(c),
        getPending: async () => ({ notifications: pending.map((n) => ({ id: n.id })) }),
        cancel: async ({ notifications }) => { window.__ln.cancelled.push(...notifications.map((n) => n.id)); pending = pending.filter((p) => !notifications.some((n) => n.id === p.id)); window.__ln.scheduled = [...pending]; },
        schedule: async ({ notifications }) => {
          if (window.__ln.failSchedule) throw new Error('programmazione fallita');
          // come su Android: una notifica con lo stesso id sostituisce quella già programmata
          pending = pending.filter((p) => !notifications.some((n) => n.id === p.id)).concat(notifications);
          window.__ln.scheduled = [...pending];
          return { notifications };
        },
        addListener: (evt, cb) => { listeners[evt] = cb; return { remove() {} }; },
      },
      // app installata vecchissima: qualunque APK sul server è più recente
      AppUpdate: { install: async (args) => { (window.__ln.installs ||= []).push(args); if (window.__ln.failInstall) throw new Error(window.__ln.failInstall); return { started: true }; } },
      App: { getInfo: async () => ({ id: 'app.fitweek.personal.next', name: 'FitWeek', version: '1.0.0', build: '10000' }), addListener: (evt, cb) => { listeners['app:' + evt] = cb; return { remove() {} }; }, minimizeApp: async () => { window.__ln.minimized = true; } },
    },
  };
};

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Galaxy S9+'], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  await ctx.addInitScript(FAKE_CAPACITOR);
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()), [path, method, body]);

  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  // Un'installazione nuova non ha promemoria (D-050): se ne creano alcuni, inclusi quelli di pasti e spesa (legacy).
  for (let d = 0; d < 7; d++) {
    await api(`/api/v1/reminders/e2e-w${d}`, 'PUT', { weekday: d, time: '08:00', kind: 'weigh_in', slot: null, title: 'Pesata', action: 'log_weight', enabled: true });
    await api(`/api/v1/reminders/e2e-m${d}`, 'PUT', { weekday: d, time: '13:00', kind: 'meal', slot: 'lunch', title: 'Pranzo', action: 'log_meal', enabled: true });
    if (d % 2 === 0) await api(`/api/v1/reminders/e2e-g${d}`, 'PUT', { weekday: d, time: '19:15', kind: 'workout', slot: null, title: 'Palestra', action: 'start_workout', enabled: true });
  }
  await api('/api/v1/reminders/e2e-shop', 'PUT', { weekday: 6, time: '18:00', kind: 'shopping', slot: null, title: 'Spesa', action: 'open_shopping', enabled: true });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  // niente waitForFunction: la CSP blocca l'eval di Playwright
  await page.evaluate(() => new Promise((ok, ko) => { const t0 = Date.now(); (function poll() { if (window.__ln.scheduled.length > 0) ok(); else if (Date.now() - t0 > 8000) ko(new Error('nessuna notifica programmata')); else setTimeout(poll, 100); })(); }));
  const ln = await page.evaluate(() => ({ ...window.__ln, scheduled: window.__ln.scheduled.map((n) => ({ ...n, at: new Date(n.schedule.at).getTime() })) }));
  const all = (await api('/api/v1/reminders')).items;
  const reminders = all.filter((r) => r.enabled && r.kind !== 'meal' && r.kind !== 'shopping');
  const retired = new Set(all.filter((r) => r.kind === 'meal' || r.kind === 'shopping').map((r) => r.id));
  const now = Date.now();
  check('canale notifiche creato', ln.channels.some((c) => c.id === 'promemoria' && c.importance === 5));
  check('notifiche programmate per 14 giorni', ln.scheduled.length >= reminders.length * 2 - 10 && ln.scheduled.length <= reminders.length * 2, `${ln.scheduled.length} per ${reminders.length} promemoria`);
  check('tutte nel futuro, id univoci, allowWhileIdle', ln.scheduled.every((n) => n.at > now && n.schedule.allowWhileIdle) && new Set(ln.scheduled.map((n) => n.id)).size === ln.scheduled.length);
  check('canale e testo corretti', ln.scheduled.every((n) => n.channelId === 'promemoria' && n.title && n.body));
  check('nessuna notifica per i promemoria di pasti e spesa', retired.size > 0 && !ln.scheduled.some((n) => retired.has(n.extra.reminderId)));
  check('la notifica di pasto programmata da una versione precedente è tolta', ln.cancelled.includes(4242) && !ln.scheduled.some((n) => n.id === 4242));
  check('classe native sul documento', await page.evaluate(() => document.documentElement.classList.contains('native')));

  const today = (await api('/api/v1/today')).date;

  // Tocco su una notifica di oggi → popup giusto
  const target = (await api('/api/v1/agenda')).items.find((i) => i.action === 'log_weight');
  if (target) {
    await page.evaluate(([id, d]) => window.__ln.listeners.localNotificationActionPerformed({ notification: { extra: { reminderId: id, date: d } } }), [target.id, today]);
    await page.waitForSelector('#modal[open]', { timeout: 5000 });
    check('tocco sulla notifica apre il popup', (await page.textContent('#modal-title')).length > 0);
    // Tasto indietro Android chiude la modale
    await page.evaluate(() => window.__ln.listeners['app:backButton']({ canGoBack: false }));
    await page.waitForSelector('#modal', { state: 'hidden' });
    check('tasto indietro chiude il popup', true);
  }
  await page.evaluate(() => window.__ln.listeners['app:backButton']({ canGoBack: false }));
  check('tasto indietro dalla home riduce a icona', await page.evaluate(() => window.__ln.minimized === true));

  // Se la programmazione fallisce, le notifiche già programmate restano (prima venivano cancellate tutte)
  const before = await page.evaluate(() => window.__ln.scheduled.length);
  await page.evaluate(() => { window.__ln.failSchedule = true; window.dispatchEvent(new Event('fitweek:changed')); });
  await page.waitForTimeout(800);
  const afterFail = await page.evaluate(() => { window.__ln.failSchedule = false; return window.__ln.scheduled.length; });
  check('programmazione fallita: le notifiche precedenti restano', before > 0 && afterFail === before, `${before} → ${afterFail}`);

  // Un promemoria scaduto può aprire da solo il suo popup (dipende dall'ora reale): lo si chiude prima di proseguire.
  await page.waitForTimeout(1800);
  if (await page.locator('#modal[open]').count()) await page.evaluate(() => window.__ln.listeners['app:backButton']({ canGoBack: false }));
  await page.waitForSelector('#modal', { state: 'hidden' });

  // Pannello nativo in Impostazioni
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=app]');
  await page.waitForSelector('[data-native=test]');
  const panelText = await page.textContent('#content');
  check('pannello app: stato notifiche', /consentite ✓/.test(panelText) && /notifiche programmate/.test(panelText));
  // Aggiornamento dell'app: rilevato dal confronto tra versione installata e APK sul server
  const meta = (await api('/api/v1/app/android')).next; // l'unico APK distribuito: l'app autonoma
  if (meta) {
    await page.waitForSelector('[data-native=update]');
    check('aggiornamento: il pannello mostra versione installata e disponibile', new RegExp(`Versione ${meta.version.replace(/\./g, '\\.')} disponibile`).test(await page.textContent('#android-panel')) && /Installata: 1\.0\.0/.test(await page.textContent('#android-panel')), (await page.textContent('#android-panel')).slice(0, 120));
    await page.screenshot({ path: `${SHOTS}/m6-native-settings.png` });
    await page.click('[data-native=update]');
    await page.evaluate(() => new Promise((ok) => (function poll() { if (window.__ln.installs?.length === 1) ok(); else setTimeout(poll, 100); })()));
    const sent = await page.evaluate(() => window.__ln.installs[0]);
    check('aggiornamento: al plugin vanno l\'APK dello stesso canale e l\'impronta dichiarata dal server', sent.url === `${B}/api/v1/app/android/download?channel=next` && sent.sha256 === meta.sha256 && sent.authorization === '', JSON.stringify(sent));
    await page.locator('#toast', { hasText: 'conferma l\'installazione' }).waitFor();
    check('aggiornamento: l\'utente viene mandato alla conferma di Android', true);
    await page.evaluate(() => { window.__ln.failInstall = 'Il file scaricato non corrisponde all\'impronta attesa'; });
    await page.click('[data-native=update]');
    await page.locator('#toast', { hasText: 'Aggiornamento non riuscito' }).waitFor();
    await page.waitForSelector('#android-panel .inline-note.warn');
    check('aggiornamento rifiutato dal plugin: errore mostrato, pulsante di nuovo attivo', /impronta/.test(await page.textContent('#android-panel .inline-note.warn')) && !(await page.isDisabled('[data-native=update]')));
    // app senza il plugin (versioni fino alla 1.10): si vede la versione nuova e come ottenerla, senza pulsante
    await page.evaluate(() => { delete window.Capacitor.Plugins.AppUpdate; });
    await page.click('[data-native=check]');
    await page.waitForSelector('#android-panel .inline-note:not(.warn)');
    check('app senza plugin di aggiornamento: istruzioni al posto del pulsante', (await page.locator('[data-native=update]').count()) === 0 && /non sa ancora aggiornarsi da sola/.test(await page.textContent('#android-panel')));
  } else {
    check('aggiornamento (nessun APK montato nel container di test)', true);
    await page.screenshot({ path: `${SHOTS}/m6-native-settings.png` });
  }

  // Browser normale: pulsante di download dell'APK reale
  const web = await browser.newContext({ ...devices['Galaxy S9+'], locale: 'it-IT' });
  const wp = await web.newPage();
  await wp.goto(B);
  await wp.fill('#pw', PW);
  await wp.click('#login-form button');
  await wp.waitForSelector('#shell:not(.hidden)');
  await wp.waitForTimeout(1600);
  await wp.evaluate(() => document.querySelector('#modal')?.close());
  await wp.waitForSelector('#modal', { state: 'hidden' });
  await wp.click('.topbar [data-view=settings]');
  await wp.click('[data-tab=app]');
  const info = await wp.evaluate(() => fetch('/api/v1/app/android').then((r) => r.json()));
  if (info.next) {
    await wp.waitForSelector('a[href="/api/v1/app/android/download?channel=next"]');
    const [download] = await Promise.all([wp.waitForEvent('download'), wp.click('a[href="/api/v1/app/android/download?channel=next"]')]);
    check('download APK dal browser', /^fitweek-.*\.apk$/.test(download.suggestedFilename()), download.suggestedFilename());
    await wp.screenshot({ path: `${SHOTS}/m6-download.png` });
  } else {
    check('download APK (nessun APK montato nel container di test)', true);
  }

  // Tappa 8: notifica di fine recupero solo con l'app in secondo piano, tolta al rientro
  await page.evaluate(async () => (await import('/static/js/workout/timer.js')).startRest(90));
  await page.evaluate(() => window.__ln.listeners['app:pause']());
  await page.waitForTimeout(300);
  const restScheduled = await page.evaluate(() => window.__ln.scheduled.find((n) => n.id === 999998));
  check('in secondo piano con il recupero in corso: notifica alla fine del recupero', restScheduled && /Recupero finito/.test(restScheduled.title) && Math.abs(new Date(restScheduled.schedule.at) - Date.now() - 90000) < 5000, JSON.stringify(restScheduled?.schedule));
  await page.evaluate(() => window.dispatchEvent(new Event('fitweek:changed'))); // riallineamento dei promemoria
  await page.waitForTimeout(800);
  check('il riallineamento dei promemoria non toglie la notifica del recupero', await page.evaluate(() => window.__ln.scheduled.some((n) => n.id === 999998)));
  await page.evaluate(() => window.__ln.listeners['app:resume']());
  await page.waitForTimeout(800);
  check('di nuovo nell\'app: la notifica del recupero è tolta (c\'è il timer)', await page.evaluate(() => !window.__ln.scheduled.some((n) => n.id === 999998)));
  await page.evaluate(async () => (await import('/static/js/workout/timer.js')).stopRest());

  // Tappa 8: scorciatoie dall'icona dell'app
  await page.evaluate(() => document.querySelector('#modal')?.close());
  await page.evaluate(() => window.__ln.listeners['app:appUrlOpen']({ url: 'fitweek://open/weight' }));
  await page.waitForSelector('#modal[open] #m-weight', { timeout: 5000 });
  check('scorciatoia "Pesata": si apre la pesata', true);
  await page.evaluate(() => document.querySelector('#modal')?.close());
  await page.evaluate(() => window.__ln.listeners['app:appUrlOpen']({ url: 'fitweek://open/training' }));
  await page.waitForTimeout(500);
  check('scorciatoia "Allenamento": si apre la palestra', (await page.evaluate(() => location.hash)) === '#training');
  await page.evaluate(() => window.__ln.listeners['app:appUrlOpen']({ url: 'fitweek://open/meal' }));
  await page.waitForTimeout(500);
  check('scorciatoia "Pasto" di un\'app compilata prima della 1.23: apre Oggi, nessuna finestra', (await page.evaluate(() => location.hash)) === '#dashboard' && !(await page.locator('#modal[open]').count()));
  await page.evaluate(() => window.__ln.listeners['app:appUrlOpen']({ url: 'https://altro.example/open/weight' }));
  await page.waitForTimeout(300);
  check('un indirizzo che non è una scorciatoia non fa nulla', (await page.locator('#modal[open]').count()) === 0);

  // D-066: APK già scaricato in background → al ritorno nell'app una finestra; "Installa ora" chiama il plugin, una volta per versione
  await page.evaluate(() => {
    document.querySelector('#modal')?.close();
    window.Capacitor.Plugins.AppUpdate = { ready: async () => ({ version: '9.9.9', version_code: 99999 }), installReady: async () => { window.__ln.readyInstalls = (window.__ln.readyInstalls || 0) + 1; } };
  });
  await page.evaluate(() => window.__ln.listeners['app:resume']());
  await page.waitForSelector('#modal[open] [data-m=install]', { timeout: 5000 });
  const readyText = await page.textContent('#modal');
  await page.screenshot({ path: `${SHOTS}/native-update-ready.png` });
  await page.click('#modal [data-m=install]');
  await page.locator('#toast', { hasText: "Conferma l'installazione" }).waitFor();
  const readyInstalls = await page.evaluate(() => window.__ln.readyInstalls);
  await page.evaluate(() => window.__ln.listeners['app:resume']());
  await page.waitForTimeout(500);
  check('aggiornamento scaricato in background: finestra al ritorno, installazione dal plugin, non ripetuta',
    /9\.9\.9 è pronta/.test(readyText) && readyInstalls === 1 && (await page.locator('#modal[open]').count()) === 0, readyText.slice(0, 120));

  // Tappa 8: tasti rapidi sul computer
  await wp.evaluate(() => (location.hash = '#dashboard'));
  await wp.keyboard.press('3');
  check('tasto 3: Progressi', (await wp.evaluate(() => location.hash)) === '#progress');
  await wp.evaluate(() => (location.hash = '#dashboard'));
  await wp.keyboard.press('Shift+?');
  await wp.waitForSelector('#modal[open]');
  check('tasto ?: elenco dei tasti', /Tasti rapidi/.test(await wp.textContent('#modal')));
  await wp.screenshot({ path: `${SHOTS}/v122-keys-1280.png` });
  await wp.click('#modal [data-m=close]');
  await wp.keyboard.press('n');
  await wp.waitForTimeout(300);
  check('tasto N (nuovo pasto fino alla 1.22): non fa più nulla', !(await wp.locator('#modal[open]').count()) && (await wp.evaluate(() => location.hash)) === '#dashboard');
  await wp.evaluate(() => (location.hash = '#progress'));
  await wp.click('#content [data-tab=weight]');
  await wp.click('#content details.free summary');
  await wp.focus('#w-note');
  await wp.keyboard.type('2');
  check('scrivendo in un campo i tasti rapidi non scattano', (await wp.evaluate(() => location.hash)) === '#progress' && (await wp.inputValue('#w-note')) === '2');

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('FAIL'))) process.exit(1);
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/m6-error.png' }).catch(() => {});
  process.exit(1);
});
