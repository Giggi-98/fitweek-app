// Test end-to-end della 1.8: linea del tempo live, profilo che conserva i dati legacy (1.23, D-049), sonno,
// RIR e note in palestra. Esecuzione: scripts/e2e.sh (oppure E2E_ONLY=v18 scripts/e2e.sh)
const { chromium, devices } = require('playwright');
const B = process.env.E2E_URL || 'http://127.0.0.1:18088';
const PW = process.env.E2E_PASSWORD;
const SHOTS = process.env.E2E_SHOTS || __dirname;
const out = [];
const check = (name, ok, extra = '') => out.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], timezoneId: 'Europe/Rome', locale: 'it-IT', colorScheme: 'dark' });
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

  // Giornata di prova: solo tre promemoria (uno già fatto, due futuri), così non compaiono popup.
  const today = (await api('/api/v1/today')).date;
  const weekday = (new Date(today + 'T12:00:00').getDay() + 6) % 7;
  for (const r of (await api('/api/v1/reminders')).items) await api(`/api/v1/reminders/${r.id}`, 'PUT', { weekday: r.weekday, time: r.time, kind: r.kind, slot: r.slot, title: r.title, action: r.action, enabled: false });
  await api('/api/v1/reminders/e2e-past', 'PUT', { weekday, time: '00:05', kind: 'custom', action: 'none', title: 'Mattina', enabled: true });
  await api('/api/v1/reminders/e2e-past/ack', 'PUT', { date: today, status: 'done' });
  await api('/api/v1/reminders/e2e-dinner', 'PUT', { weekday, time: '23:57', kind: 'custom', slot: null, action: 'none', title: 'Cena di prova', enabled: true });
  await api('/api/v1/reminders/e2e-late', 'PUT', { weekday, time: '23:59', kind: 'custom', action: 'none', title: 'Fine giornata', enabled: true });
  // Dalle 23:57 alle 00:05 (ora di Roma) la giornata di prova non ha un "prima" e un "dopo": i controlli che dipendono
  // dall'ora si saltano e i due promemoria serali si segnano fatti, così il loro popup non copre la pagina.
  const clockNow = () => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(new Date());
  const lateNight = () => clockNow() >= '23:56' || clockNow() < '00:06';
  const nearMidnight = lateNight();
  if (nearMidnight) for (const id of ['e2e-dinner', 'e2e-late']) await api(`/api/v1/reminders/${id}/ack`, 'PUT', { date: today, status: 'done' });
  const yesterday = new Date(today + 'T12:00:00');
  yesterday.setDate(yesterday.getDate() - 1);
  const yIso = yesterday.toISOString().slice(0, 10);
  // Seduta A precedente con tutte le serie di a1 a 10 ripetizioni: abilita la proposta di aumento del carico.
  await api('/api/v1/workout-sessions', 'POST', { id: 'e2e-prev', routine: 'A', week: 1, date: yIso });
  for (let n = 1; n <= 3; n++) await api(`/api/v1/workout-sessions/e2e-prev/sets/a1/${n}`, 'PUT', { kg: 40, reps: 10, completed: true });
  await api('/api/v1/workout-sessions/e2e-prev', 'PATCH', { status: 'done' });
  await page.reload();
  await page.waitForSelector('[data-timeline]');
  await page.waitForTimeout(1500);

  // 1. Linea del tempo con puntatore live
  const tl = await page.evaluate(() => {
    const y = (el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2; };
    const nodes = [...document.querySelectorAll('.tl-item .tl-node')].map(y);
    return { items: nodes.length, first: nodes[0], second: nodes[1], now: y(document.querySelector('.tl-now-dot')), clock: document.querySelector('.tl-now-time').textContent, next: document.querySelector('[data-next-label]').textContent, fill: document.querySelector('.tl-fill').getBoundingClientRect().height };
  });
  const nowClock = clockNow();
  check('linea del tempo: tre eventi', tl.items === 3, String(tl.items));
  if (nearMidnight || lateNight()) console.log(`SKIP puntatore e prossimo evento — ore ${nowClock}, fuori dalla giornata di prova`);
  else {
    check('puntatore tra l\'evento passato e il prossimo', tl.now > tl.first && tl.now < tl.second, `${Math.round(tl.first)} < ${Math.round(tl.now)} < ${Math.round(tl.second)}`);
    check('prossimo evento con conto alla rovescia', /^Cena di prova tra /.test(tl.next), tl.next);
  }
  check('puntatore con l\'ora corrente', tl.clock === nowClock || Math.abs(Number(tl.clock.slice(3)) - Number(nowClock.slice(3))) <= 1, `${tl.clock} / ${nowClock}`);
  check('binario riempito fino al puntatore', tl.fill > 0);
  await page.screenshot({ path: `${SHOTS}/v18-1-timeline.png` });

  // 2. Profilo: salvarlo non tocca budget, riferimenti e polvere proteica, che non sono più nel modulo (D-049)
  // dati legacy: l'API non li scrive più (D-051), entrano da un backup come in un'installazione esistente
  const legacy = await api('/api/backup');
  Object.assign(legacy.data.profile, { budget: 40, proteinTarget: 130, kcalTarget: 2100, proteinPowder: { name: 'Polvere', scoopG: 30, proteinG: 24, kcal: 120, source: 'label' } });
  await api('/api/v1/restore', 'POST', legacy);
  for (const id of ['e2e-past', ...(lateNight() ? ['e2e-dinner', 'e2e-late'] : [])]) await api(`/api/v1/reminders/${id}/ack`, 'PUT', { date: today, status: 'done' }); // il ripristino azzera le conferme
  await page.reload();
  await page.waitForSelector('#shell:not(.hidden)');
  await page.click('.topbar [data-view=settings]');
  check('profilo: niente budget, riferimenti o polvere proteica', !(await page.locator('#pf-b, #pf-prot, #pf-kcal, #powder-form').count()));
  await page.fill('#pf-name', 'Atleta');
  await page.click('#profile-form button[type=submit]');
  await page.locator('#toast', { hasText: 'Profilo aggiornato' }).waitFor();
  await page.waitForSelector('#sync[data-state=ok]');
  const prof = (await api('/api/state')).data.profile;
  check('profilo salvato: i dati legacy restano com\'erano', prof.name === 'Atleta' && prof.budget === 40 && prof.proteinTarget === 130 && prof.kcalTarget === 2100 && prof.proteinPowder?.proteinG === 24, JSON.stringify(prof).slice(0, 200));
  await page.click('.bottom-nav [data-view=dashboard]');
  await page.waitForSelector('[data-timeline]');

  // 3. Sonno: orari a 24 ore con i due punti automatici, durata calcolata
  await page.click('[data-sleep]');
  await page.fill('#sl-bed', '0030');
  await page.fill('#sl-wake', '0745');
  check('sonno: orario formattato e durata dal vivo', (await page.inputValue('#sl-bed')) === '00:30' && (await page.textContent('#sl-dur')) === '7 h 15', `${await page.inputValue('#sl-bed')} · ${await page.textContent('#sl-dur')}`);
  await page.click('#modal [data-m=save]');
  await page.waitForSelector('#modal', { state: 'hidden' });
  await page.locator('[data-sleep]', { hasText: '7 h 15' }).waitFor();
  const night = (await api(`/api/v1/sleep?from=${today}&to=${today}`)).items[0];
  check('sonno salvato', night && night.bed_time === '00:30' && night.duration_min === 435);

  // 6. Palestra: proposta di carico, RIR facoltativo, nota per esercizio
  await page.click('.bottom-nav [data-view=training]');
  await page.click('[data-pick-routine=A]');
  await page.click('[data-start]');
  await page.waitForSelector('#ex-a1 [data-goal]');
  await page.click('#ex-a1 [data-goal]');
  const bumped = await page.locator('#ex-a1 .set-row').nth(0).locator('[data-field=kg]').inputValue();
  check('obiettivo della serie: in cima alle ripetizioni propone +2,5 kg', bumped === '42,5', bumped);
  await page.locator('#ex-a1 .set-row').nth(0).locator('[data-check]').click();
  await page.waitForSelector('#ex-a1 .rir-strip');
  await page.click('#ex-a1 .rir-strip [data-rir="2"]');
  await page.locator('#ex-a1 .set-row').nth(0).locator('[data-step=reps][data-dir="1"]').click();
  await page.waitForSelector('#sync[data-state=ok]');
  await page.waitForTimeout(400);
  const set = (await api('/api/v1/today')).active_session.sets.find((s) => s.exercise_id === 'a1');
  check('RIR salvato e conservato quando si corregge la serie', set.rir === 2 && set.reps === 9, JSON.stringify(set));
  await page.click('#ex-a1 [data-note-ex]');
  await page.fill('#ex-note-text', 'Sedile 4');
  await page.click('#modal [data-m=save]');
  await page.waitForSelector('#ex-a1 .ex-note.has');
  await page.waitForSelector('#sync[data-state=ok]');
  check('nota per esercizio salvata', (await api('/api/v1/exercise-notes')).items.some((n) => n.exercise_id === 'a1' && n.note === 'Sedile 4'));
  await page.screenshot({ path: `${SHOTS}/v18-2-training.png` });
  page.once('dialog', (d) => d.accept());
  await page.click('[data-cancel-session]');
  await page.waitForSelector('[data-start]');

  // 8. Progressi: sonno
  await page.click('.bottom-nav [data-view=progress]');
  await page.click('[data-tab=sleep]');
  await page.waitForSelector('[data-edit-sleep]');
  check('progressi: notte nell\'elenco del sonno', /00:30/.test(await page.textContent('[data-edit-sleep]')));

  check('nessun errore JS', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(out.join('\n'));
})().catch(async (e) => {
  console.log(out.join('\n'));
  console.log('ERROR', e.message.split('\n')[0]);
  await global.__page?.screenshot({ path: SHOTS + '/v18-error.png' }).catch(() => {});
  console.log('HASH', await global.__page?.evaluate(() => location.hash + ' | ' + document.querySelector('#modal[open]')?.innerText.slice(0, 200) + ' | ' + document.querySelector('#content')?.innerText.slice(0, 200)).catch((x) => x.message));
  process.exit(1);
}).then(() => { if (out.some((l) => l.startsWith('FAIL'))) process.exit(1); });
