// Una seduta su più dispositivi (D-106): il telefono la avvia, il computer la vede condotta altrove e la prende con
// "Continua qui"; due sedute aperte insieme (nate senza rete) restano tutte e due e una si conclude senza perdere serie.
// Esecuzione: E2E_ONLY=devices scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

async function device(browser, profile) {
  const ctx = await browser.newContext({ ...devices[profile], timezoneId: 'Europe/Rome', locale: 'it-IT' });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  page.api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()), [path, method, body]);
  page.device = () => page.evaluate(() => JSON.parse(localStorage.getItem('fitweek.deviceId.v1')));
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const phone = await device(browser, 'iPhone 13');
  const pc = await device(browser, 'Desktop Chrome');
  // la seduta sul server quando la condizione è vera (le scritture partono dalla coda)
  const until = async (read, ok) => {
    for (let i = 0; i < 50; i++) {
      const v = await read();
      if (ok(v)) return v;
      await phone.waitForTimeout(100);
    }
    return read();
  };
  try {
    for (const r of (await phone.api('/api/v1/reminders')).items) await phone.api(`/api/v1/reminders/${r.id}`, 'PUT', { ...r, enabled: false });
    await phone.click('.bottom-nav [data-view=training]');
    await phone.click('[data-start]:not([disabled])');
    const me = await phone.device();
    const started = await until(() => phone.api('/api/v1/today'), (t) => t.active_session?.layout?.v?.owner === me);
    check('Avviata dal telefono: la conduce il telefono', started.active_session?.layout?.v?.owner === me, JSON.stringify(started.active_session?.layout));

    await pc.goto(`${B}/#training`);
    await pc.reload(); // aperto prima dell'avvio: rilegge /today
    await pc.waitForSelector('[data-take-over]');
    await pc.screenshot({ path: `${SHOTS}/devices-elsewhere.png` });
    check('Sul computer: "in corso su un altro dispositivo"', /Seduta in corso su un altro dispositivo/.test(await pc.textContent('#content')));
    await pc.click('[data-take-over]');
    const pcId = await pc.device();
    const taken = await until(() => pc.api('/api/v1/today'), (t) => t.active_session?.layout?.v?.owner === pcId);
    check('"Continua qui": la seduta passa al computer, una sola', taken.active_session?.layout?.v?.owner === pcId && taken.other_open.length === 0 && await pc.locator('[data-take-over]').count() === 0);

    // due sedute aperte: la seconda nata su un altro dispositivo senza rete (avviata qui dall'API, come la coda la manderebbe)
    const sid = started.active_session.id;
    await phone.api('/api/v1/workout-sessions', 'POST', { id: 'offline-2', routine: started.active_session.routine, week: 1, date: started.date });
    await phone.api('/api/v1/workout-sessions/offline-2/sets/x1/1', 'PUT', { kg: 20, reps: 10, completed: true, kind: 'normal' });
    await phone.reload();
    await phone.waitForSelector('#shell:not(.hidden)');
    await phone.click('.bottom-nav [data-view=training]');
    await phone.waitForSelector('[data-finish-other]');
    const shown = await phone.textContent('#content');
    const both = await Promise.all([sid, 'offline-2'].map((id) => phone.api(`/api/v1/workout-sessions/${id}`)));
    check('Due sedute aperte: tutte e due restano, l\'altra è indicata', /Un'altra seduta è aperta/.test(shown) && both.every((x) => x.status === 'in_progress'), shown.slice(0, 120));
    const other = await phone.getAttribute('[data-finish-other]', 'data-finish-other');
    await phone.click('[data-finish-other]');
    const closed = await until(() => phone.api(`/api/v1/workout-sessions/${other}`), (s) => s.status === 'done');
    check('"Concludila": conclusa con le sue serie, nessuna eliminata', closed.status === 'done' && (await phone.api(`/api/v1/workout-sessions/${other}`)).sets.length === (other === 'offline-2' ? 1 : closed.sets.length) && (await phone.api(`/api/v1/workout-sessions/${other === sid ? 'offline-2' : sid}`)).status === 'in_progress');

    check('Nessun errore JavaScript', !phone.errors.length && !pc.errors.length, [...phone.errors, ...pc.errors].slice(0, 3).join(' | '));
  } catch (e) {
    check('flusso con più dispositivi completato', false, e.message.split('\n')[0] + ' | ' + [...phone.errors, ...pc.errors].join(' | '));
    await phone.screenshot({ path: `${SHOTS}/devices-error.png`, fullPage: true }).catch(() => {});
    await pc.screenshot({ path: `${SHOTS}/devices-error-pc.png` }).catch(() => {});
  }
  await browser.close();
  console.log(out.join('\n'));
  process.exit(out.some((l) => l.startsWith('FAIL')) ? 1 : 0);
})();
