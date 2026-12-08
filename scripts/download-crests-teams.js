// Descarga los escudos de los equipos de las copas (Copa del Rey y Champions League) → public/crests-teams/{teamId}.png
// Uso:  node download-crests-teams.js   (el token se busca abajo)
// Es idempotente: solo descarga los que faltan, así que se puede repetir si aparecen equipos nuevos
// (p. ej. cuando se conocen los clasificados de una ronda o empieza otra temporada).
// Los ids de equipo son los de la API, comunes a todas las competiciones: un equipo en varias copas se descarga una vez.

const fs   = require('fs');
const path = require('path');

// Token: variable de entorno, scripts/.env (BZZOIRO_TOKEN) o .env de la raíz (VITE_BZZOIRO_TOKEN)
for (const envPath of [path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')]) {
  try {
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
      const [k, ...rest] = line.split('=');
      if (k && rest.length && !process.env[k.trim()]) process.env[k.trim()] = rest.join('=').trim();
    });
  } catch {}
}
const TOKEN = process.env.BZZOIRO_TOKEN || process.env.VITE_BZZOIRO_TOKEN;
if (!TOKEN) { console.error('Missing BZZOIRO_TOKEN'); process.exit(1); }

const BASE       = 'https://sports.bzzoiro.com';
const LEAGUES    = { 'Copa del Rey': 41, 'Champions League': 7 };
const SEASON_FROM = '2026-07-01';
const OUT_DIR    = path.join(__dirname, '..', 'public', 'crests-teams');

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const teams = new Map();
  for (const [label, leagueId] of Object.entries(LEAGUES)) {
    let url = `${BASE}/api/v2/events/?league_id=${leagueId}&date_from=${SEASON_FROM}&limit=200`;
    let n = 0;
    while (url) {
      const res = await fetch(url, { headers: { Authorization: `Token ${TOKEN}` } });
      if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`);
      const data = await res.json();
      for (const e of data.results) {
        if (!teams.has(e.home_team_id)) { teams.set(e.home_team_id, e.home_team); n++; }
        if (!teams.has(e.away_team_id)) { teams.set(e.away_team_id, e.away_team); n++; }
      }
      url = data.next || null;
    }
    console.log(`${label}: ${n} equipos nuevos`);
  }
  console.log(`${teams.size} equipos en total`);

  let ok = 0, skipped = 0, failed = 0;
  for (const [id, name] of teams) {
    const dest = path.join(OUT_DIR, `${id}.png`);
    if (fs.existsSync(dest)) { skipped++; continue; }
    try {
      const res = await fetch(`${BASE}/img/team/${id}/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      ok++;
    } catch (err) {
      failed++;
      console.warn(`  ⚠ ${name} (${id}): ${err.message}`);
    }
  }
  console.log(`Descargados: ${ok} · ya existían: ${skipped} · fallidos: ${failed}`);
}
main().catch(err => { console.error(err); process.exit(1); });
