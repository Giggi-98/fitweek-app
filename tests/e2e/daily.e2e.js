// Test end-to-end della giornata: promemoria con popup, pesata, posticipo, promemoria in Impostazioni; pasti e spesa
// assenti dall'app (1.23, D-049) ma conservati nei dati.
// Esecuzione: scripts/e2e.sh
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

// Orario e giorno della settimana a Roma, un minuto fa (il server calcola "scaduto" con questo fuso).
function romeMinuteAgo() {
  const d = new Date(Date.now() - 60_000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((p) => [p.type, p.value]));
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  return { weekday, time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}` };
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'dark' });
  const page = await ctx.newPage();
  global.__page = page;
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const api = (path, method = 'GET', body) => page.evaluate(([p, m, b]) => fetch(p, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()), [path, method, body]);
  const { weekday, time } = romeMinuteAgo();
  const addReminder = (id, extra) => api(`/api/v1/reminders/${id}`, 'PUT', { weekday, time, title: 'Test', enabled: true, ...extra });

  await page.goto(B);
  await page.fill('#pw', PW);
  await page.click('#login-form button');
  await page.waitForSelector('#shell:not(.hidden)');
  // Isola il test dai promemoria predefiniti di oggi: li disattiva tutti.
  const all = (await api('/api/v1/reminders')).items;
  const pick = ({ weekday: w, time: t, kind, slot, title, action }) => ({ weekday: w, time: t, kind, slot, title, action });
  for (const r of all.filter((x) => x.weekday === weekday)) await api(`/api/v1/reminders/${r.id}`, 'PUT', { ...pick(r), enabled: false });

  // 1. Pasti e spesa sono usciti dall'app (1.23, D-049): un promemoria di pasto scaduto resta nei dati ma non apre
  //    popup, non compare nella giornata e non lascia tracce in Oggi.
  await addReminder('e2e-meal', { kind: 'meal', slot: 'lunch', action: 'log_meal', title: 'Pranzo legacy' });
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.waitForTimeout(2500); // il motore dei promemoria parte 1,5 s dopo l'avvio
  check('promemoria di pasto: nessun popup', !(await page.locator('#modal[open]').count()));
  const content = await page.textContent('#content');
  check('promemoria di pasto: non compare nella giornata', !/Pranzo legacy/.test(content), content.replace(/\s+/g, ' ').slice(0, 120));
  check('Oggi senza calorie, proteine, dispensa né pulsante Pasto', !/Calorie|Proteine|dispensa/i.test(content) && !(await page.locator('[data-quick-meal], [data-protein], .wk-chart').count()));
  check('navigazione senza Pasti e Spesa', !(await page.locator('[data-view=meals], [data-view=shopping]').count()));
  await page.evaluate(() => (location.hash = '#meals'));
  await page.waitForTimeout(400);
  check('un vecchio collegamento a #meals apre Oggi', (await page.textContent('#page-title')) === 'Oggi');
  check('il promemoria di pasto resta sul server', (await api('/api/v1/reminders')).items.some((r) => r.id === 'e2e-meal' && r.enabled));
  await page.screenshot({ path: `${SHOTS}/m4-2-dashboard.png`, fullPage: true });

  // 2. Popup pesata
  await addReminder('e2e-weigh', { kind: 'weigh_in', action: 'log_weight', title: 'Pesata' });
  await page.reload();
  await page.waitForSelector('#modal[open]', { timeout: 8000 });
  await page.fill('#m-weight', '89,4');
  await page.click('#modal [data-m=save]');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.waitForTimeout(500);
  const st = await api('/api/state');
  check('pesata salvata dal popup', st.data.weights.some((w) => w.weight === 89.4));

  // 3. Posticipa
  await addReminder('e2e-sleep', { kind: 'sleep', action: 'none', title: 'Verso il letto' });
  await page.reload();
  await page.waitForSelector('#modal[open]', { timeout: 8000 });
  await page.click('#modal [data-m=later]');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.waitForTimeout(800);
  const ag = (await api('/api/v1/agenda')).items.find((i) => i.id === 'e2e-sleep');
  check('posticipo di 15 minuti', ag.state === 'snoozed' && !ag.due);

  // 7. Impostazioni: promemoria
  await page.click('.topbar [data-view=settings]');
  await page.click('[data-tab=reminders]');
  await page.waitForSelector('.rem-row');
  check('Impostazioni: i promemoria di pasti e spesa non sono elencati né creabili', !(await page.locator('[data-rem-form="e2e-meal"]').count()) && !(await page.locator('#rn-type option[value=meal], #rn-type option[value=shopping]').count()));
  const row = page.locator('[data-rem-form="e2e-weigh"]');
  await row.locator('input[name=time]').fill('07:30');
  await row.locator('input[name=time]').dispatchEvent('change');
  await page.waitForTimeout(600);
  const r1 = (await api('/api/v1/reminders')).items.find((x) => x.id === 'e2e-weigh');
  check('orario promemoria modificato', r1.time === '07:30');
  const summary = page.locator('#content details.free summary').last();
  await summary.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await summary.click();
  await page.fill('#rn-title', 'Prepara la borsa');
  await page.fill('#rn-time', '07:45');
  await page.locator('#rem-new button[type=submit]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.click('#rem-new button[type=submit]');
  await page.waitForTimeout(600);
  const r2 = (await api('/api/v1/reminders')).items.find((x) => x.title === 'Prepara la borsa');
  check('promemoria personalizzato creato', r2 && r2.time === '07:45' && r2.weekday === weekday);
  await page.screenshot({ path: `${SHOTS}/m4-4-settings.png`, fullPage: true });

  // 7b. Pesata modificabile in un secondo momento
  await page.click('.bottom-nav [data-view=progress]');
  await page.waitForSelector('[data-edit-weight]');
  await page.click('[data-edit-weight]');
  await page.waitForSelector('#modal[open] #ew-kg');
  await page.fill('#ew-kg', '89,1');
  await page.click('#modal [data-m=save]');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.waitForTimeout(500);
  check('pesata modificata', (await api('/api/state')).data.weights.some((w) => w.weight === 89.1));

  // 8. Backup: i dati dei pasti restano esportabili (dati legacy, non cancellati)
  const backup = await api('/api/backup');
  check('backup v5 con i domini legacy e tutti i promemoria', backup.format === 'fitweek-backup-v5' && Array.isArray(backup.meal_logs) && backup.reminders.some((r) => r.id === 'e2e-meal') && backup.reminders.length > 30);

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
  if (out.some((l) => l.startsWith('FAIL'))) process.exit(1);
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/m4-error.png' }).catch(() => {});
  process.exit(1);
});
