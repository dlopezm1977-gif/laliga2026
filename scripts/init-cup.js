/**
 * Crea las tablas (colecciones) de las copas (Copa del Rey y Champions League) en Firestore y las rellena
 * por primera vez. Sirve también para arrancar una temporada nueva: detecta la temporada en curso en la API y
 * la añade; las anteriores se conservan (meta.seasons), cada una con sus documentos {temporada}_{ronda}.
 *
 * Qué crea, por competición (copa → matches_cache_copa…, champions → matches_cache_champions…):
 *   matches_cache_{comp}/meta           → temporada en curso y lista de temporadas
 *   matches_cache_{comp}/{temp}_{ronda} → partidos de cada ronda (ej. 2627_round-of-32, 2627_league-phase-6)
 *   match_detail_cache_{comp}/{id}      → detalle (stats, alineaciones, incidencias) de los partidos de hoy/ayer;
 *                                         con --backfill, de todos los ya finalizados
 *   standings_cache_champions/{temp}    → clasificación de la fase de liga (solo Champions)
 *
 * Uso (desde scripts/):
 *   node init-cup.js --dry-run                      # no escribe nada ni necesita credenciales de Firebase
 *   node init-cup.js                                # todas las competiciones
 *   node init-cup.js --comp=champions               # solo una (copa | champions)
 *   node init-cup.js --comp=champions --backfill    # además, detalle de TODOS los partidos finalizados
 *                                                   # (~4 llamadas a la API por partido: en Champions son cientos)
 *
 * Credenciales: BZZOIRO_TOKEN (scripts/.env o variable de entorno; también vale VITE_BZZOIRO_TOKEN del .env de la raíz)
 * y FIREBASE_SERVICE_ACCOUNT (JSON) o scripts/serviceAccountKey.json, igual que sync-laliga.js.
 *
 * Es idempotente: se puede repetir sin riesgo. No envía notificaciones (la primera carga no tiene estado previo).
 * Después, el sync normal (sync-laliga.js) mantiene todo al día y detecta solo la temporada nueva.
 */

const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { resolveSeason, roundDocId } = require('./cup-season');

for (const envPath of [path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')]) {
  try {
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
      const [k, ...rest] = line.split('=');
      if (k && rest.length && !process.env[k.trim()]) process.env[k.trim()] = rest.join('=').trim();
    });
  } catch {}
}
const TOKEN = process.env.BZZOIRO_TOKEN || process.env.VITE_BZZOIRO_TOKEN;
if (!TOKEN) { console.error('Missing BZZOIRO_TOKEN (scripts/.env o variable de entorno)'); process.exit(1); }
process.env.BZZOIRO_TOKEN = TOKEN;   // el sync hijo la lee con este nombre

const BASE_URL = 'https://sports.bzzoiro.com/api/v2';

// Misma agrupación que COMPS[...].groupKey de sync-laliga.js (aquí solo para mostrar el plan)
const CUPS = {
  copa:      { label: 'Copa del Rey',      leagueId: 41, coll: 'matches_cache_copa',      group: e => e.stage },
  champions: { label: 'Champions League',  leagueId: 7,  coll: 'matches_cache_champions',
               group: e => (e.stage === 'league-phase' ? (e.round_number ? `league-phase-${e.round_number}` : null) : e.stage) },
};

const dryRun   = process.argv.includes('--dry-run');
const backfill = process.argv.includes('--backfill');
const only     = process.argv.find(a => a.startsWith('--comp='))?.split('=')[1];
if (only && !CUPS[only]) { console.error(`Competición desconocida: ${only} (disponibles: ${Object.keys(CUPS).join(', ')})`); process.exit(1); }
const keys = only ? [only] : Object.keys(CUPS);

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Authorization: `Token ${TOKEN}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}\n${await res.text().catch(() => '')}`);
  return res.json();
}

async function initCup(key, admin) {
  const cup = CUPS[key];
  const season = await resolveSeason(fetchJson, BASE_URL, cup.leagueId);
  console.log(`\n════ ${cup.label} ════`);
  console.log(`Temporada   : ${season.name} → clave "${season.key}" (api id ${season.id}, ${season.from} … ${season.to})`);

  // Rondas que se crearán (cuenta partidos sin descartar aplazados/cancelados: es solo informativo)
  const counts = {};
  let url = `${BASE_URL}/events/?league_id=${cup.leagueId}&date_from=${season.from}&limit=200`;
  while (url) {
    const data = await fetchJson(url);
    for (const e of data.results) { const g = cup.group(e); if (g) counts[g] = (counts[g] ?? 0) + 1; }
    url = data.next || null;
  }
  console.log('Documentos de rondas (según la API ahora mismo):');
  for (const [g, n] of Object.entries(counts)) console.log(`  ${cup.coll}/${roundDocId(season, g)}  (${n} eventos)`);

  if (dryRun) {
    console.log(`[dry-run] Se escribiría ${cup.coll}/meta con currentSeason="${season.key}" y se lanzaría el sync${backfill ? ' con --backfill' : ''}. No se ha escrito nada.`);
    return;
  }

  await admin.firestore().collection(cup.coll).doc('meta').set({
    currentSeason: season.key,
    seasonName:    season.name,
    seasonId:      season.id,
    seasonFrom:    season.from,
    seasonTo:      season.to,
    seasons:       admin.firestore.FieldValue.arrayUnion(season.key),
    updatedAt:     admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  console.log(`✔ ${cup.coll}/meta creado/actualizado\n`);

  // Relleno inicial: reutiliza el sync normal (solo esta competición)
  const args = [path.join(__dirname, 'sync-laliga.js'), `--comp=${key}`, ...(backfill ? ['--backfill'] : [])];
  const res = spawnSync(process.execPath, args, { stdio: 'inherit', env: process.env });
  if (res.status !== 0) throw new Error(`El sync de ${cup.label} terminó con error (${res.status})`);
  console.log(`✔ ${cup.label}: tablas creadas y rellenadas`);
}

async function main() {
  let admin = null;
  if (!dryRun) {
    admin = require('firebase-admin');
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
      ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
      : require('./serviceAccountKey.json');
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  }
  let failed = 0;
  for (const key of keys) {
    try { await initCup(key, admin); }
    catch (err) { failed++; console.error(`✖ ${CUPS[key].label}:`, err.message); }
  }
  if (failed) process.exit(1);
}
main().catch(err => { console.error(err); process.exit(1); });
