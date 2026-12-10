// Collegare a un server un telefono usato senza server (D-105): indirizzo e password, anteprima con destinazione e
// categorie, trasferimento, esito. Veste provvisoria (componenti esistenti): la disegna la fase grafica.
import { remoteClient, request } from "../api.js";
import { log } from "../applog.js";
import { categoriesOf, forgetLink, pair, refusalOf } from "../pairing.js";
import { setLocalOnly, setServerUrl, setToken, validServerUrl } from "../platform.js";
import { closeModal, openModal, toast } from "../ui.js";
import { esc, uid } from "../util.js";
import { flush, pendingCount } from "../workout/queue.js";

const STEP_TEXT = { info: "Controllo del server…", send: "Invio dei dati…", "catch-up": "Invio delle modifiche fatte nel frattempo…", done: "Fatto" };
const rows = (cats) => `<div class="summary-list">${cats.map((c) => `<div class="summary-row"><div><strong>${esc(c.what)}</strong><small>${esc(c.count)}</small></div></div>`).join("")}</div>`;

export function openPairing() {
  let url = "", token = null;
  const form = (message = "") =>
    openModal(
      `<h2 id="modal-title">Collega a un server</h2>
      <p class="subtle">I dati di questo telefono vanno nel tuo server, che deve essere vuoto. Sul telefono non si cancella nulla.</p>
      <div class="field"><label for="pair-url">Indirizzo del server</label><input id="pair-url" inputmode="url" autocomplete="off" placeholder="http://192.168.1.10:8088" value="${esc(url)}"></div>
      <div class="field"><label for="pair-pw">Password</label><input id="pair-pw" type="password" autocomplete="current-password"></div>
      <p class="subtle" role="alert">${esc(message)}</p>
      <button type="button" class="btn primary full" data-m="check">Controlla il server</button>
      <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
      (t) => t.dataset.m === "close" || (t.dataset.m === "check" && check()),
    );

  async function check() {
    url = document.querySelector("#pair-url").value.trim().replace(/\/+$/, "");
    if (!validServerUrl(url)) return form("Indirizzo non valido (es. http://192.168.1.10:8088)"), false;
    try {
      token = (await remoteClient(url)("/api/login", { method: "POST", body: { password: document.querySelector("#pair-pw").value, client: "app" } })).token;
      const info = await remoteClient(url, token)("/api/v1/sync/info");
      const refusal = refusalOf(info);
      if (refusal) return form(refusal), false;
      preview(categoriesOf(await request("/api/backup")));
    } catch (e) {
      form(e.message);
    }
    return false;
  }

  const preview = (cats) =>
    openModal(
      `<h2 id="modal-title">Trasferire i dati?</h2>
      <p class="subtle">Destinazione: <strong>${esc(url)}</strong> (vuoto). Si trasferiscono:</p>${rows(cats)}
      <p class="subtle">Puoi continuare ad allenarti: ciò che cambi nel frattempo viene mandato alla fine. Se la connessione cade, riprova: nulla viene inviato due volte.</p>
      <button type="button" class="btn primary full" data-m="go">Trasferisci</button>
      <div class="modal-secondary"><button type="button" data-m="close">Annulla</button></div>`,
      (t) => t.dataset.m === "close" || (t.dataset.m === "go" && transfer()),
    );

  async function transfer() {
    const step = (name) => openModal(`<h2 id="modal-title">Collegamento</h2><p class="subtle" role="status">${esc(STEP_TEXT[name])}</p>`, () => false);
    try {
      if (pendingCount()) await flush(); // ciò che è in coda entra prima nella copia del telefono
      const r = await pair({ remote: remoteClient(url, token), localBackup: () => request("/api/backup"), newId: () => `imp-${uid()}`, url, onStep: step });
      if (!r.ok) return form(r.error), false;
      log("info", "app", `Telefono collegato al server (${r.conflicts.length} conflitti)`);
      setServerUrl(url);
      await setToken(token);
      setLocalOnly(false);
      openModal(
        `<h2 id="modal-title">Collegato</h2>${rows(r.categories || [])}
        ${r.conflicts.length ? `<p class="subtle">${esc(r.conflicts.length)} elementi sono stati cambiati sia qui sia sul server durante il trasferimento: sul server resta la sua versione, sul telefono la tua copia senza server.</p>` : ""}
        <button type="button" class="btn primary full" data-m="reload">Continua</button>`,
        (t) => t.dataset.m === "reload" && (location.reload(), true),
      );
    } catch (e) {
      toast(`Collegamento interrotto: ${e.message}. Riprova: riprende da dove si era fermato.`, { timeout: 8000 });
      closeModal();
    }
    return false;
  }
  form();
}

/** Scollegare (D-105): i dati attuali del server diventano i dati del telefono senza server. Sul server non si
 *  cancella nulla; con modifiche non ancora inviate non si scollega (andrebbero perse per il server). */
export async function disconnect() {
  if (pendingCount()) await flush();
  if (pendingCount()) return toast("Ci sono modifiche non ancora inviate al server: scollega quando sono partite.", { timeout: 7000 });
  if (!confirm("Scollegare il telefono dal server? I dati di adesso restano sul telefono e l'app continua senza server. Sul server non si cancella nulla.")) return;
  const backup = await request("/api/backup", { fresh: true }).catch((e) => toast(`Server non raggiungibile (${e.message}): serve per copiare i dati sul telefono.`, { timeout: 7000 }));
  if (!backup) return;
  setLocalOnly(true);
  try {
    await request("/api/v1/restore", { method: "POST", body: backup });
  } catch (e) {
    setLocalOnly(false); // la copia sul telefono non è riuscita: si resta collegati
    return toast(`Il telefono non ha salvato i dati (${e.message}): ancora collegato al server.`, { timeout: 8000 });
  }
  forgetLink();
  log("info", "app", "Telefono scollegato dal server: continua senza server");
  location.reload();
}
