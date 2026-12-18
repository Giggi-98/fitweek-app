// Catalogo degli esercizi da palestra, da cui scegliere quando si aggiunge un esercizio (programma o seduta).
// Solo nomi e gruppo muscolare: serie, ripetizioni e carichi li decide l'utente. Il video è una ricerca su YouTube
// del nome, non un video scelto da noi: funziona sempre e non porta indirizzi inventati (regola 9 di CLAUDE.md).
// I gruppi sono quelli di MUSCLES in program.js; "Altro" raccoglie cardio, movimenti completi e trasporti.
import { MUSCLES } from "./program.js";
import { INFO } from "./catalog-info.js";

const GROUPS = {
  Petto: [
    "Panca piana con bilanciere", "Panca piana con manubri", "Panca inclinata con bilanciere", "Panca inclinata con manubri",
    "Panca declinata con bilanciere", "Panca declinata con manubri", "Panca piana al multipower", "Panca inclinata al multipower",
    "Chest press", "Chest press inclinata", "Croci con manubri su panca piana", "Croci con manubri su panca inclinata",
    "Croci ai cavi alti", "Croci ai cavi bassi", "Pectoral machine", "Piegamenti sulle braccia", "Piegamenti con i piedi rialzati",
    "Dip alle parallele per il petto", "Pullover con manubrio", "Floor press con manubri", "Svend press",
  ],
  Dorsali: [
    "Trazioni alla sbarra presa prona", "Trazioni alla sbarra presa supina", "Trazioni alla sbarra presa neutra", "Trazioni assistite",
    "Lat machine avanti", "Lat machine presa stretta", "Lat machine presa inversa", "Lat machine presa neutra",
    "Pulley basso presa stretta", "Pulley basso presa larga", "Rematore con bilanciere", "Rematore con manubrio",
    "Rematore con manubri su panca inclinata", "Rematore T-bar", "Pendlay row", "Low row alla macchina", "High row alla macchina",
    "Pullover ai cavi a braccia tese", "Rematore inverso alla sbarra", "Rematore Yates", "Seal row", "Meadows row",
  ],
  Spalle: [
    "Lento avanti con bilanciere", "Lento avanti con manubri seduto", "Arnold press", "Shoulder press alla macchina", "Push press",
    "Landmine press", "Alzate laterali con manubri", "Alzate laterali ai cavi", "Alzate laterali alla macchina",
    "Alzate frontali con manubri", "Alzate frontali con bilanciere", "Alzate frontali ai cavi", "Alzate posteriori a busto flesso",
    "Reverse pectoral machine", "Face pull", "Tirate al mento con bilanciere", "Y raise su panca inclinata",
    "Scrollate con bilanciere", "Scrollate con manubri",
  ],
  Bicipiti: [
    "Curl con bilanciere", "Curl con bilanciere EZ", "Curl con manubri alternato", "Curl a martello", "Curl su panca inclinata",
    "Curl concentrato", "Curl alla panca Scott", "Curl alla macchina", "Curl ai cavi", "Curl a martello con corda ai cavi",
    "Curl ai cavi alti", "Curl Zottman", "Spider curl", "Curl inverso con bilanciere",
  ],
  Tricipiti: [
    "French press con bilanciere EZ", "French press con manubri", "Push down ai cavi con barra", "Push down ai cavi con corda",
    "Push down presa inversa", "Estensioni sopra la testa ai cavi", "Estensioni sopra la testa con manubrio", "Kickback con manubrio",
    "Kickback ai cavi", "Dip alle parallele per i tricipiti", "Dip su panca", "Panca piana presa stretta", "Skull crusher con manubri",
    "Tricipiti alla macchina",
  ],
  Quadricipiti: [
    "Squat con bilanciere", "Front squat", "Squat al multipower", "Goblet squat", "Squat con manubri", "Box squat", "Zercher squat",
    "Hack squat", "Pendulum squat", "Belt squat", "Leg press 45 gradi", "Leg press orizzontale", "Leg extension",
    "Affondi con manubri", "Affondi camminati", "Affondi indietro", "Split squat bulgaro", "Step up su panca", "Sissy squat", "Pistol squat",
  ],
  Femorali: [
    "Stacco rumeno con bilanciere", "Stacco rumeno con manubri", "Stacco rumeno su una gamba", "Stacco a gambe tese",
    "Leg curl sdraiato", "Leg curl seduto", "Leg curl in piedi", "Good morning", "Nordic curl", "Glute ham raise", "Leg curl con fitball",
  ],
  Glutei: [
    "Hip thrust con bilanciere", "Hip thrust al multipower", "Hip thrust alla macchina", "Glute bridge", "Glute bridge su una gamba",
    "Kickback ai cavi per i glutei", "Abductor machine", "Abduzioni ai cavi", "Pull through ai cavi", "Stacco sumo",
    "Affondi laterali", "Reverse hyperextension", "Frog pump",
  ],
  Polpacci: [
    "Calf raise in piedi alla macchina", "Calf raise seduto", "Calf alla leg press", "Calf raise al multipower",
    "Calf raise su rialzo con manubrio", "Donkey calf raise", "Calf raise a corpo libero", "Tibialis raise",
  ],
  Lombari: ["Stacco da terra", "Stacco con trap bar", "Rack pull", "Hyperextension", "Hyperextension a 45 gradi", "Bird dog", "Superman"],
  Addome: [
    "Crunch", "Crunch inverso", "Crunch ai cavi", "Crunch alla macchina", "Bicycle crunch", "Plank", "Plank laterale", "Hollow hold",
    "Sollevamento gambe alla sbarra", "Sollevamento gambe alla captain's chair", "Sollevamento gambe a terra", "Ruota addominale",
    "Russian twist", "Mountain climber", "Dead bug", "Pallof press", "Woodchopper ai cavi", "V up", "Dragon flag",
  ],
  Altro: [
    "Adductor machine", "Camminata in salita sul tapis roulant", "Corsa sul tapis roulant", "Cyclette", "Ellittica", "Vogatore",
    "Stair climber", "Assault bike", "Ski erg", "Salto con la corda", "Burpees", "Kettlebell swing", "Thruster", "Power clean",
    "Farmer walk", "Spinta della slitta", "Battle rope", "Box jump", "Turkish get up", "Wall ball",
  ],
};

/** [{name, muscle}] nell'ordine di MUSCLES. */
export const CATALOG = MUSCLES.flatMap((muscle) => (GROUPS[muscle] || []).map((name) => ({ name, muscle })));

/** Link al video: ricerca su YouTube del nome, con "esecuzione" per trovare la tecnica e non altro. */
// L'apostrofo va codificato a mano (encodeURIComponent lo lascia): il server rifiuta i link con ' (HttpsUrl, app/schemas.py).
export const videoSearch = (name) => `https://www.youtube.com/results?search_query=${encodeURIComponent(`${name} esecuzione`).replace(/'/g, "%27")}`;
/** Il link è una ricerca su YouTube (quella proposta dall'app), non un video scelto. */
export const isVideoSearch = (url) => /^https:\/\/(www\.|m\.)?youtube\.com\/results\?/.test(url || "");

/** Testo confrontabile: minuscole, senza accenti né punteggiatura, spazi singoli; l'apostrofo unisce ("captain's" → "captains"). */
export const fold = (text) =>
  String(text).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/['’]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Ogni parola cercata deve comparire nel nome o nel gruppo ("panca manubri", "spalle cavi"). */
export function matches(entry, query) {
  const words = fold(query).split(" ").filter(Boolean);
  const hay = fold(`${entry.name} ${entry.muscle || ""}`);
  return words.every((w) => hay.includes(w));
}

// ---- attrezzo e scheda dell'esercizio (P2.10) ------------------------------------------------------------
export const EQUIPMENT = ["Bilanciere", "Manubri", "Cavi", "Macchina", "Corpo libero", "Cardio", "Altro"];
// Regole sul nome, in ordine: la prima che corrisponde vince ("Panca piana al multipower" è Macchina, non Bilanciere).
const EQUIPMENT_RULES = [
  ["Cardio", /tapis|cyclette|ellittica|vogatore|stair climber|assault bike|ski erg|salto con la corda/],
  ["Corpo libero", /inverso alla sbarra|trazioni(?! assistite)|piegamenti|dip|sissy|pistol/],
  ["Altro", /kettlebell|slitta|battle rope|box jump|turkish|wall ball|farmer|fitball|ruota|svend|trap bar|landmine|meadows|t bar/],
  ["Cavi", /cav|pulley|face pull|push down|pallof/],
  ["Macchina", /macchina|machine|assistite|multipower|leg press|leg extension|leg curl|hack squat|pendulum|belt squat|chest press|pectoral|calf alla|glute ham|captains|abductor|adductor|calf raise seduto|reverse hyperextension|shoulder press/],
  ["Manubri", /manubri|goblet|arnold|alzate laterali|alzate posteriori|curl a martello|curl concentrato|curl su panca|kickback|spider|zottman|y raise|seal row|affondi|step up|split squat|pullover|su una gamba/],
  ["Bilanciere", /bilanciere|ez|squat|stacco|rematore|pendlay|lento avanti|push press|panca|rack pull|good morning|thruster|power clean|tirate|yates|hip thrust|zercher|scott/],
];
/** Attrezzo di un esercizio del catalogo, dal nome; "Corpo libero" se nessuna regola corrisponde. */
export function equipmentOf(name) {
  const n = fold(name);
  return EQUIPMENT_RULES.find(([, re]) => re.test(n))?.[0] || "Corpo libero";
}

const BY_NAME = new Map(CATALOG.map((c) => [fold(c.name), c]));
/** Scheda di un esercizio con lo stesso nome di uno del catalogo: gruppo, attrezzo, secondari, tecnica; null altrimenti. */
export function catalogInfo(name) {
  const c = BY_NAME.get(fold(name));
  if (!c) return null;
  const [secondary, technique] = INFO[c.name];
  return { ...c, equipment: equipmentOf(c.name), secondary: secondary ? secondary.split(", ") : [], technique };
}
