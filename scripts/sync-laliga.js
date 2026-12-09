// Sync LaLiga (Primera División) from sports.bzzoiro.com → Firestore
// Local:  node sync-laliga.js   (lee BZZOIRO_TOKEN de .env)
// CI/CD:  BZZOIRO_TOKEN=xxx FIREBASE_SERVICE_ACCOUNT='{...}' node sync-laliga.js

const fs    = require('fs');
const path  = require('path');
const admin = require('firebase-admin');
const { handleSendError } = require('./fcm-utils');
const { resolveSeason, roundDocId } = require('./cup-season');

if (!process.env.BZZOIRO_TOKEN) {
  try {
    const envPath = path.join(__dirname, '.env');
    fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
      const [k, ...rest] = line.split('=');
      if (k && rest.length) process.env[k.trim()] = rest.join('=').trim();
    });
  } catch {}
}

const BZZOIRO_TOKEN = process.env.BZZOIRO_TOKEN;
if (!BZZOIRO_TOKEN) {
  console.error('Missing BZZOIRO_TOKEN (añádelo en scripts/.env o como variable de entorno)');
  process.exit(1);
}

const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
  : require('./serviceAccountKey.json');
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
const db = admin.firestore();

const BASE_URL    = 'https://sports.bzzoiro.com/api/v2';
const SEASON_FROM = '2026-07-01';
const HEADERS     = { Authorization: `Token ${BZZOIRO_TOKEN}` };
const SCORERS_TTL_MS = 60 * 60 * 1000;
const LIVE_STATUSES  = new Set(['live', 'in_progress', 'halftime', '1st_half', '2nd_half', 'extra_time', 'penalties']);
const NOTIF_URL_PRIMERA  = '/laliga2026/?league=primera&tab=resultados';
const NOTIF_URL_COPA     = '/laliga2026/?league=copa&tab=resultados';
const NOTIF_URL_CHAMPIONS = '/laliga2026/?league=champions&tab=resultados';
const NOTIF_URL_QUINIELA = '/laliga2026/?tab=predict';

// Competiciones que sincroniza este script. Sin --comp se ejecutan todas, en este orden
// (una falla no impide que se ejecuten las demás).
//   groupKey  → cómo se agrupan los partidos en documentos de Firestore (jornada / ronda)
//   favorite  → true si el favorito del usuario (Primera y/o Segunda) juega ese partido
//   cup       → competición de copa: prórroga/penaltis, rondas por temporada, ida y vuelta
//   standings → colección donde se guarda la clasificación (si la competición la tiene)

// Favorito en las copas: el de Primera (nombre corto) o el de Segunda (nombre de la API)
const cupFavorite = (u, m) =>
  (u.favoriteTeam        && (u.favoriteTeam === m.homeTeam     || u.favoriteTeam === m.awayTeam)) ||
  (u.favoriteTeamSegunda && (u.favoriteTeamSegunda === m.homeTeamFull || u.favoriteTeamSegunda === m.awayTeamFull));

const COMPS = {
  laliga: {
    key: 'laliga', label: 'LaLiga', leagueId: 3, pageSize: 50,
    matchesColl: 'matches_cache', detailColl: 'match_detail_cache_laliga',
    notifKey: 'primera', notifUrl: NOTIF_URL_PRIMERA,
    groupKey: e => e.round_number,
    scorers: true, extras: true, lightDetail: false,
    favorite: (u, m) => u.favoriteTeam === m.homeTeam || u.favoriteTeam === m.awayTeam,
  },
  copa: {
    key: 'copa', label: 'Copa del Rey', leagueId: 41, pageSize: 200,
    matchesColl: 'matches_cache_copa', detailColl: 'match_detail_cache_copa',
    notifKey: 'copa', notifUrl: NOTIF_URL_COPA,
    groupKey: e => e.stage,
    scorers: false, extras: false, lightDetail: true,
    cup: true,
    dedupe: true,     // la API repite a veces el mismo partido con otro id (se queda el de id menor)
    seasonal: true,   // documentos por temporada (ver cup-season.js); la temporada se detecta en la API
    favorite: cupFavorite,
  },
  champions: {
    key: 'champions', label: 'Champions League', leagueId: 7, pageSize: 200,
    matchesColl: 'matches_cache_champions', detailColl: 'match_detail_cache_champions',
    standings: 'standings_cache_champions',
    notifKey: 'champions', notifUrl: NOTIF_URL_CHAMPIONS,
    // La fase de liga se divide por jornada (1–8); el resto de fases, por ronda
    groupKey: e => (e.stage === 'league-phase' ? (e.round_number ? `league-phase-${e.round_number}` : null) : e.stage),
    scorers: false, extras: false, lightDetail: true,
    cup: true, dedupe: true, seasonal: true,
    socialVideos: true,   // los highlights del detalle general son incorrectos: el bueno viene en /social/
    favorite: cupFavorite,
  },
};

const STAGE_LABELS = {
  'preliminary':          'Ronda preliminar',
  'preliminary-round':    'Ronda preliminar',
  'round-1':              'Primera ronda',
  'round-2':              'Segunda ronda',
  'round-3':              'Tercera ronda',
  'round-of-32':          'Dieciseisavos de final',
  'round-of-16':          'Octavos de final',
  'quarterfinals':        'Cuartos de final',
  'semifinals':           'Semifinales',
  'final':                'Final',
  // Champions League
  'qualification-round-1': 'Previa · 1ª ronda',
  'qualification-round-2': 'Previa · 2ª ronda',
  'qualification-round-3': 'Previa · 3ª ronda',
  'playoff-round':         'Previa · Playoff',
  'knockout-round-playoff':  'Playoffs de eliminatoria',
  'knockout-round-playoffs': 'Playoffs de eliminatoria',
  'knockout-phase-playoffs': 'Playoffs de eliminatoria',
};

const SHORT_NAMES = {
  'Real Madrid':              'Real Madrid',
  'FC Barcelona':             'Barcelona',
  'Barcelona':                'Barcelona',
  'Atletico de Madrid':       'Atlético',
  'Atlético Madrid':          'Atlético',
  'Club Atletico de Madrid':  'Atlético',
  'Sevilla FC':               'Sevilla',
  'Sevilla':                  'Sevilla',
  'Real Betis':               'Betis',
  'Real Sociedad':            'Real Sociedad',
  'Villarreal CF':            'Villarreal',
  'Villarreal':               'Villarreal',
  'Athletic Club':            'Athletic',
  'Valencia CF':              'Valencia',
  'Valencia':                 'Valencia',
  'CA Osasuna':               'Osasuna',
  'Osasuna':                  'Osasuna',
  'Celta de Vigo':            'Celta',
  'Celta Vigo':               'Celta',
  'RC Celta':                 'Celta',
  'Getafe CF':                'Getafe',
  'Getafe':                   'Getafe',
  'Rayo Vallecano':           'Rayo',
  'Deportivo Alaves':         'Alavés',
  'Deportivo Alavés':         'Alavés',
  'Alaves':                   'Alavés',
  'RCD Espanyol':             'Espanyol',
  'Espanyol':                 'Espanyol',
  'Racing Santander':         'Racing',
  'Real Racing Club':         'Racing',
  'Levante UD':               'Levante',
  'Levante':                  'Levante',
  'Deportivo de La Coruna':   'Deportivo',
  'Deportivo de A Coruña':    'Deportivo',
  'RC Deportivo':             'Deportivo',
  'Elche CF':                 'Elche',
  'Elche':                    'Elche',
  'Malaga CF':                'Málaga',
  'Málaga CF':                'Málaga',
  'Malaga':                   'Málaga',
};
const short = name => SHORT_NAMES[name] || name;

const ABBR_MAP = {
  'Real Madrid': 'RMA', 'Barcelona': 'BAR', 'Atlético': 'ATM',
  'Sevilla': 'SEV', 'Betis': 'BET', 'Real Sociedad': 'RSO',
  'Villarreal': 'VIL', 'Athletic': 'ATH', 'Valencia': 'VAL',
  'Osasuna': 'OSA', 'Celta': 'CEL', 'Getafe': 'GET',
  'Rayo': 'RAY', 'Alavés': 'ALA', 'Espanyol': 'ESP',
  'Racing': 'RAC', 'Levante': 'LEV', 'Deportivo': 'DEP',
  'Elche': 'ELC', 'Málaga': 'MAL',
};

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} — ${url}\n${txt}`);
  }
  return res.json();
}

async function fetchAllEvents(comp, season) {
  console.log(`Fetching all ${comp.label} events (paginated)…`);
  const events = [];
  const from = season?.from ?? SEASON_FROM;
  let url = `${BASE_URL}/events/?league_id=${comp.leagueId}&date_from=${from}&limit=${comp.pageSize}`;
  while (url) {
    const data = await fetchJson(url);
    events.push(...data.results);
    url = data.next || null;
    if (url) console.log(`  Fetched ${events.length}/${data.count}…`);
  }
  console.log(`Got ${events.length} events from API (${comp.label})`);
  return events;
}

function normalizeEvent(e, comp) {
  const base = {
    matchId:       e.id,
    homeTeam:      short(e.home_team),
    awayTeam:      short(e.away_team),
    homeScore:     e.home_score ?? null,
    awayScore:     e.away_score ?? null,
    homeScoreHT:   e.home_score_ht ?? null,
    awayScoreHT:   e.away_score_ht ?? null,
    status:        e.status,
    utcDate:       e.event_date,
    currentMinute: e.current_minute ?? null,
    period:        e.period ?? '',
  };
  if (!comp.cup) return base;

  // Copas: la API da el marcador a los 90' (home_score/away_score) y, aparte, solo los goles de la
  // prórroga (extra_time_score) y la tanda de penaltis (penalty_shootout).
  // homeScore/awayScore pasan a ser el marcador total (90' + prórroga, sin penaltis).
  const et  = e.extra_time_score ?? null;
  const pen = e.penalty_shootout ?? null;
  const has = e.home_score != null && e.away_score != null;
  return {
    ...base,
    homeScore:     has ? e.home_score + (et?.home ?? 0) : null,
    awayScore:     has ? e.away_score + (et?.away ?? 0) : null,
    homeScore90:   e.home_score ?? null,
    awayScore90:   e.away_score ?? null,
    extraTime:     et  ? { home: et.home,  away: et.away  } : null,
    penalties:     pen ? { home: pen.home, away: pen.away } : null,
    homeTeamFull:  e.home_team,   // nombre de la API (coincide con el favorito de Segunda)
    awayTeamFull:  e.away_team,
    homeTeamId:    e.home_team_id ?? null,
    awayTeamId:    e.away_team_id ?? null,
    stage:         e.stage ?? null,
    previousLegId: e.previous_leg_event_id ?? null,   // vuelta de una eliminatoria a doble partido → id de la ida
    stageLabel:    e.stage === 'league-phase' && e.round_number
                     ? `Fase de liga · Jornada ${e.round_number}`
                     : (STAGE_LABELS[e.stage] ?? e.stage_name ?? e.round_name ?? e.stage ?? ''),
  };
}

// 'unresolved': partido sin resultado ni fecha fiable en la API (se descarta como los aplazados)
const EXCLUDED_STATUSES = new Set(['postponed', 'cancelled', 'canceled', 'abandoned', 'unresolved']);

async function syncEvents(events, comp, season) {
  const byRound = {};
  const seenKeys = new Map();   // partido (ronda + equipos + fecha) → id con el que se guardó
  for (const e of events.slice().sort((a, b) => a.id - b.id)) {
    const rd = comp.groupKey(e);
    if (!rd) continue;
    if (EXCLUDED_STATUSES.has(e.status)) continue;
    if (comp.dedupe) {
      const key = `${rd}|${e.home_team_id}|${e.away_team_id}|${e.event_date}`;
      if (seenKeys.has(key)) {
        console.warn(`  ⚠ Duplicado en la API descartado: ${e.home_team} - ${e.away_team} (id ${e.id}, ya existe ${seenKeys.get(key)})`);
        continue;
      }
      seenKeys.set(key, e.id);
    }
    if (!byRound[rd]) byRound[rd] = [];
    byRound[rd].push(normalizeEvent(e, comp));
  }

  // Competiciones por temporada: los documentos se llaman {temporada}_{ronda} y solo se leen los de la temporada actual
  const docIdOf = rd => (season ? roundDocId(season, rd) : String(rd));
  const existingSnap = season
    ? await db.collection(comp.matchesColl).where('season', '==', season.key).get()
    : await db.collection(comp.matchesColl).get();
  const existing = {};
  existingSnap.forEach(d => { existing[d.id] = d.data(); });

  let updated = 0;
  const batch = db.batch();
  const changedMatches = [];
  const finishedMatches = [];
  const goalMatches = [];

  for (const [rd, rdMatches] of Object.entries(byRound)) {
    const prev = existing[docIdOf(rd)];
    const prevById = prev?.matches
      ? Object.fromEntries(prev.matches.map(m => [m.matchId, m]))
      : {};

    let merged = rdMatches;
    if (prev?.matches) {
      merged = rdMatches.map(m => {
        const old = prevById[m.matchId];
        const apiLostScore = old && old.homeScore != null && m.homeScore == null;
        if (apiLostScore) {
          console.warn(`  ⚠ Rnd${rd} match ${m.matchId} (${m.homeTeam}-${m.awayTeam}): API sin goles, manteniendo anterior (${old.homeScore}-${old.awayScore})`);
          return old;
        }
        return m;
      });
    }

    // Partido reprogramado: llega con id nuevo, se compara con el anterior por equipos (aplazado)
    const prevByTeams = prev?.matches
      ? Object.fromEntries(prev.matches.map(m => [`${m.homeTeam}|${m.awayTeam}`, m]))
      : {};

    for (const m of merged) {
      const old = prevById[m.matchId] ?? prevByTeams[`${m.homeTeam}|${m.awayTeam}`];
      if (!old) continue;
      if (m.status === 'notstarted' && old.utcDate !== m.utcDate) changedMatches.push(m);
      if (m.status === 'finished' && old.status !== 'finished') finishedMatches.push(m);
      if (LIVE_STATUSES.has(m.status) && m.homeScore !== null) {
        const homeGoals = (m.homeScore ?? 0) - (old.homeScore ?? 0);
        const awayGoals = (m.awayScore ?? 0) - (old.awayScore ?? 0);
        if (homeGoals > 0 || awayGoals > 0) goalMatches.push(m);
      }
    }

    const changed = !prev || JSON.stringify(prev.matches) !== JSON.stringify(merged);
    if (changed) {
      batch.set(db.collection(comp.matchesColl).doc(docIdOf(rd)), {
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        matches: merged,
        ...(season ? { season: season.key, stage: rd, stageLabel: merged[0]?.stageLabel ?? '' } : {}),
      });
      updated++;
    }
  }

  if (updated > 0) {
    await batch.commit();
    console.log(`Updated ${updated} jornadas/rondas in Firestore (${comp.matchesColl})`);
  } else {
    console.log(`No changes in events (${comp.label}) — Firestore not updated`);
  }

  return { changedMatches, finishedMatches, goalMatches };
}

async function syncScorers(comp) {
  const cached = await db.collection('scorers_cache').doc('laliga').get();
  if (cached.exists) {
    const updatedAt = cached.data().updatedAt?.toDate?.();
    if (updatedAt && Date.now() - updatedAt.getTime() < SCORERS_TTL_MS) {
      console.log(`Scorers recientes (${Math.round((Date.now() - updatedAt.getTime()) / 60000)} min), saltando sync`);
      return;
    }
  }

  console.log('Fetching scorers…');
  const scorersData = await fetchJson(`${BASE_URL}/leagues/${comp.leagueId}/top/scorers/?limit=30`);
  const scorers = scorersData.leaders ?? [];

  const teamIds = [...new Set(scorers.map(s => s.team_id).filter(Boolean))];
  console.log(`Fetching assists for ${teamIds.length} teams in parallel…`);
  const assistResponses = await Promise.all(
    teamIds.map(tid => fetchJson(`${BASE_URL}/leagues/${comp.leagueId}/top/assists/?team_id=${tid}`))
  );

  const assistsByPlayer = {};
  for (const res of assistResponses) {
    for (const a of (res.leaders ?? [])) {
      assistsByPlayer[a.player_id] = a.value;
    }
  }

  const leaders = scorers.map(s => {
    const teamName = short(s.team_name);
    return {
      name:          s.player_name,
      team:          teamName,
      teamAbbr:      ABBR_MAP[teamName] ?? teamName.slice(0, 3).toUpperCase(),
      goals:         s.value,
      assists:       assistsByPlayer[s.player_id] ?? 0,
      playedMatches: s.matches,
    };
  });

  await db.collection('scorers_cache').doc('laliga').set({
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    scorers: leaders,
  });

  console.log(`Scorers updated: ${leaders.length} jugadores`);
}

// Clasificación (fase de liga de la Champions): un documento por temporada → {standings}/{2627}.
// Se pide a la API si no existe, si ha cambiado un resultado en esta ejecución (final o gol) o, con partidos
// de hoy/ayer, si tiene más de 30 min; fuera de días de partido, cada 12 h. Solo se escribe si ha cambiado.
async function syncStandings(events, comp, season, { force = false } = {}) {
  const ref  = db.collection(comp.standings).doc(season.key);
  const snap = await ref.get();
  const fmt  = d => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(d);
  const days = new Set([fmt(new Date()), fmt(new Date(Date.now() - 24 * 60 * 60 * 1000))]);
  const activeNow = events.some(e => LIVE_STATUSES.has(e.status) || (e.event_date && days.has(fmt(new Date(e.event_date)))));

  const updatedAt = snap.exists ? snap.data().updatedAt?.toDate?.() : null;
  const age = updatedAt ? Date.now() - updatedAt.getTime() : Infinity;
  const ttl = activeNow ? 30 * 60 * 1000 : 12 * 60 * 60 * 1000;
  if (snap.exists && !force && age < ttl) {
    console.log(`Clasificación reciente (${Math.round(age / 60000)} min), saltando (${comp.label})`);
    return;
  }

  const data = await fetchJson(`${BASE_URL}/leagues/${comp.leagueId}/standings/`);
  const standings = (data.standings ?? []).map(r => ({
    position: r.position,
    teamId:   r.team_id,
    team:     short(r.team_name),      // nombre corto (coincide con el favorito de Primera)
    teamFull: r.team_name,             // nombre de la API (coincide con el favorito de Segunda)
    played: r.played, won: r.won, drawn: r.drawn, lost: r.lost,
    gf: r.gf, ga: r.ga, gd: r.gd, pts: r.pts,
    form: r.form ?? '',
    live: !!r.live,
    zone: r.zone?.key ?? null,
  }));
  const zones = (data.zones ?? []).map(z => ({ key: z.key, from: z.from, to: z.to }));

  if (snap.exists && JSON.stringify(snap.data().standings) === JSON.stringify(standings)) {
    console.log(`Clasificación sin cambios (${comp.label})`);
    await ref.set({ updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });   // renueva el TTL
    return;
  }
  await ref.set({
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    season: season.key,
    zones,
    standings,
  });
  console.log(`Clasificación actualizada: ${standings.length} equipos (${comp.standings}/${season.key})`);
}

// Champions: el /events/{id}/ trae unos highlights erróneos. En /events/{id}/social/ aparecen
// entradas type "video" (YouTube): la correcta es la que tiene una URL distinta a la del detalle general.
// Devuelve el detalle con `highlights` corregidos y `socialChecked: true`.
// Si no hay vídeo distinto, se conserva el del detalle general (si existe) y se reintenta en la siguiente sync.
async function applySocialHighlights(detail, eventId) {
  if (!detail) return detail;
  const social = await fetchJson(`${BASE_URL}/events/${eventId}/social/?limit=200`).catch(() => null);
  if (!social) return detail;   // fallo de red: sin socialChecked, se reintenta
  const wrong = new Set((detail.highlights ?? []).map(h => h.url));
  const seen = new Set();
  const good = (social.results ?? [])
    .filter(r => r.type === 'video' && r.url && !wrong.has(r.url) && !seen.has(r.url) && seen.add(r.url))
    .map(r => ({
      kind: 'full',
      title: r.title || r.text || '',
      url: r.url,
      thumbnail: r.thumbnail || '',
      published_at: r.published_at,
    }));
  if (good.length) return { ...detail, highlights: good, socialChecked: true };
  // Excepción: si el único vídeo disponible es el del detalle general, nos quedamos con él aunque pueda no ser el bueno.
  // Sin socialChecked, así se sigue intentando encontrar el correcto en próximas syncs.
  return { ...detail, highlights: detail.highlights ?? [], socialChecked: false };
}

async function syncMatchDetails(events, comp, { backfill = false } = {}) {
  const now = new Date();
  const fmt = d => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(d);
  const todayStr     = fmt(now);
  const yesterdayStr = fmt(new Date(now.getTime() - 24 * 60 * 60 * 1000));

  const qualifying = events.filter(e => {
    if (LIVE_STATUSES.has(e.status)) return true;
    if (!e.event_date) return false;
    if (backfill && e.status === 'finished') return true;
    const matchDay = fmt(new Date(e.event_date));
    return matchDay === todayStr || matchDay === yesterdayStr;
  });

  if (!qualifying.length) {
    console.log(`No hay partidos de hoy/ayer para sincronizar detalles (${comp.label})`);
    return;
  }

  console.log(`Syncing details for ${qualifying.length} ${comp.label} matches…`);

  const cachedSnaps = await Promise.all(
    qualifying.map(e => db.collection(comp.detailColl).doc(String(e.id)).get())
  );
  const cachedByMatchId = Object.fromEntries(
    qualifying.map((e, i) => [e.id, cachedSnaps[i].exists ? cachedSnaps[i].data() : null])
  );

  for (const e of qualifying) {
    try {
      const cached        = cachedByMatchId[e.id];
      const matchFinished = e.status === 'finished';
      const matchStarted  = LIVE_STATUSES.has(e.status) || matchFinished;
      const cachedAge     = cached?.syncedAt?.toDate ? Date.now() - cached.syncedAt.toDate().getTime() : Infinity;
      // lightDetail (Copa): muchos partidos el mismo día, así que un finalizado con caché reciente no se vuelve a pedir
      // socialVideos: un detalle cacheado sin socialChecked tiene los highlights erróneos y hay que rehacerlo
      const hasHighlights = comp.socialVideos
        ? cached?.detail?.socialChecked === true
        : (Array.isArray(cached?.detail?.highlights) && cached.detail.highlights.length > 0)
          || (comp.lightDetail && matchFinished && cached?.detail != null && cachedAge < SCORERS_TTL_MS);
      const hasLineups    = matchFinished && cached?.lineups != null;
      const finishedFresh = matchFinished && cachedAge < SCORERS_TTL_MS;

      const skipped = [
        hasHighlights && 'detail',
        hasLineups    && 'lineups',
        !matchStarted && 'stats',
        !matchStarted && 'incidents',
        finishedFresh && 'stats (TTL)',
        finishedFresh && 'incidents (TTL)',
      ].filter(Boolean);
      console.log(`  → Match ${e.id}: ${e.home_team} vs ${e.away_team}${skipped.length ? ` (saltado: ${skipped.join(', ')})` : ''}`);

      const [detail, stats, lineups, incidents] = await Promise.all([
        hasHighlights
          ? Promise.resolve(cached.detail)
          : fetchJson(`${BASE_URL}/events/${e.id}/`)
              .then(d => (comp.socialVideos && matchFinished ? applySocialHighlights(d, e.id) : d))
              .catch(() => null),
        (matchStarted && !finishedFresh)
          ? fetchJson(`${BASE_URL}/events/${e.id}/stats`).catch(() => null)
          : Promise.resolve(cached?.stats ?? null),
        hasLineups
          ? Promise.resolve(cached.lineups)
          : fetchJson(`${BASE_URL}/events/${e.id}/lineups`).catch(() => null),
        (matchStarted && !finishedFresh)
          ? fetchJson(`${BASE_URL}/events/${e.id}/incidents`).catch(() => null)
          : Promise.resolve(cached?.incidents ?? null),
      ]);

      await db.collection(comp.detailColl).doc(String(e.id)).set({
        detail, stats, lineups, incidents,
        syncedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      console.warn(`  ⚠ match ${e.id}: ${err.message}`);
    }
  }

  console.log(`Match details synced: ${qualifying.length} partidos (${comp.label})`);
}

function formatMatchDate(utcDate) {
  if (!utcDate) return '';
  return new Date(utcDate).toLocaleString('es-ES', {
    weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Madrid',
  });
}

// Devuelve los tokens por preferencia ('all' → todos, 'favorite' → solo si juega su favorito).
// Cada entrada de favoritos lleva los dos favoritos del usuario (Primera y Segunda);
// comp.favorite decide cuál cuenta en cada competición.
async function collectTokensByPref(prefPath) {
  const usersSnap = await db.collection('users').get();
  const allTokens = [];   // pref === 'all'
  const favEntries = [];  // pref === 'favorite' → { token, label, favoriteTeam, favoriteTeamSegunda }

  await Promise.all(usersSnap.docs.map(async doc => {
    const data = doc.data();
    const pref = prefPath.split('.').reduce((o, k) => o?.[k], data?.notifPrefs);
    if (!pref || pref === 'disabled') return;

    const tokSnap = await db.collection('users').doc(doc.id).collection('fcmTokens').get();
    const enabled = [];
    tokSnap.forEach(t => {
      const d = t.data();
      if (d.enabled && d.token) enabled.push({ token: d.token, label: d.label, ref: t.ref });
    });

    if (pref === 'all') {
      allTokens.push(...enabled);
    } else if (pref === 'favorite') {
      favEntries.push(...enabled.map(e => ({
        ...e,
        favoriteTeam:        data.favoriteTeam ?? null,
        favoriteTeamSegunda: data.favoriteTeamSegunda ?? null,
      })));
    }
  }));

  return { allTokens, favEntries };
}

// Envío común: avisa a quien tenga la preferencia `${group}.${comp.notifKey}` activada.
async function sendMatchNotifications({ comp, group, matches, heading, title, urgency, body }) {
  if (matches.length === 0) return;

  console.log(`\n${heading} (${comp.label}): ${matches.length} partido(s)`);
  matches.forEach(m => console.log(`  · ${body(m)}`));

  const { allTokens, favEntries } = await collectTokensByPref(`${group}.${comp.notifKey}`);
  let totalOk = 0, totalErr = 0;

  for (const m of matches) {
    const matchingFav = favEntries.filter(e => comp.favorite(e, m));
    const recipients = [...allTokens, ...matchingFav];
    if (recipients.length === 0) continue;

    const text = body(m);
    const results = await Promise.all(recipients.map(async r => {
      try {
        await admin.messaging().send({
          token: r.token,
          webpush: {
            headers: { Urgency: urgency },
            data: { title: `${title} — ${comp.label}`, body: text, url: comp.notifUrl },
          },
        });
        return true;
      } catch (e) { await handleSendError(r, e); return false; }
    }));
    totalOk  += results.filter(Boolean).length;
    totalErr += results.filter(r => !r).length;
  }

  console.log(`  Notificaciones enviadas: ${totalOk} OK, ${totalErr} error(es)`);
}

// Marcador para notificaciones; en Copa añade prórroga/penaltis y la ronda.
function scoreLine(m, comp) {
  const line = `${m.homeTeam} ${m.homeScore} - ${m.awayScore} ${m.awayTeam}`;
  if (!comp.cup) return line;
  const pen = m.penalties ? ` (pen. ${m.penalties.home}-${m.penalties.away})` : m.extraTime && m.status === 'finished' ? ' (prórroga)' : '';
  return `${line}${pen}${m.stageLabel ? ` · ${m.stageLabel}` : ''}`;
}

const sendScheduleChangeNotifications = (matches, comp) => sendMatchNotifications({
  comp, group: 'scheduleChange', matches, heading: 'Cambios de horario',
  title: '🗓️ Cambio de horario', urgency: 'normal',
  body: m => {
    const when = formatMatchDate(m.utcDate);
    return `${m.homeTeam} vs ${m.awayTeam}${when ? ` · ${when}` : ''}`;
  },
});

const sendMatchEndNotifications = (matches, comp) => sendMatchNotifications({
  comp, group: 'matchEnd', matches, heading: 'Finales de partido',
  title: '⚽ Final', urgency: 'high',
  body: m => scoreLine(m, comp),
});

const sendGoalNotifications = (matches, comp) => sendMatchNotifications({
  comp, group: 'goals', matches, heading: 'Goles en vivo',
  title: '⚽ Gol', urgency: 'high',
  body: m => `${m.homeTeam} ${m.homeScore} - ${m.awayScore} ${m.awayTeam}${m.currentMinute ? ` · min. ${m.currentMinute}` : ''}`,
});

async function collectBoolPrefTokens(prefKey) {
  const usersSnap = await db.collection('users').get();
  const tokens = [];
  await Promise.all(usersSnap.docs.map(async doc => {
    if (!doc.data()?.notifPrefs?.[prefKey]) return;
    const tokSnap = await db.collection('users').doc(doc.id).collection('fcmTokens').get();
    tokSnap.forEach(t => {
      const d = t.data();
      if (d.enabled && d.token) tokens.push({ token: d.token, ref: t.ref });
    });
  }));
  return tokens;
}

async function sendNewGameNotification(game) {
  const title = game.title || 'Juego de Parejas';
  console.log(`\nNuevo juego disponible: ${title}`);
  const tokens = await collectBoolPrefTokens('newGame');
  if (tokens.length === 0) return;

  const results = await Promise.all(tokens.map(async r => {
    try {
      await admin.messaging().send({
        token: r.token,
        webpush: {
          headers: { Urgency: 'normal' },
          data: {
            title: '🎮 Nuevo juego disponible',
            body: `${title} — ¡juega y gana puntos!`,
            url: NOTIF_URL_QUINIELA,
          },
        },
      });
      return true;
    } catch (e) { await handleSendError(r, e); return false; }
  }));
  console.log(`  Notificaciones enviadas: ${results.filter(Boolean).length} OK, ${results.filter(r => !r).length} error(es)`);
}

async function sendPredReminderNotification(round, deadline) {
  console.log(`\nRecordatorio predicciones: jornada ${round}`);
  const tokens = await collectBoolPrefTokens('predReminder');
  if (tokens.length === 0) return;

  const deadlineStr = deadline.toLocaleString('es-ES', {
    weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid',
  });

  const results = await Promise.all(tokens.map(async r => {
    try {
      await admin.messaging().send({
        token: r.token,
        webpush: {
          headers: { Urgency: 'normal' },
          data: {
            title: '⏰ Cierre de predicciones',
            body: `Jornada ${round} cierra el ${deadlineStr} — ¡no te quedes sin jugar!`,
            url: NOTIF_URL_QUINIELA,
          },
        },
      });
      return true;
    } catch (e) { await handleSendError(r, e); return false; }
  }));
  console.log(`  Notificaciones enviadas: ${results.filter(Boolean).length} OK, ${results.filter(r => !r).length} error(es)`);
}

async function checkAndSendPredReminderNotification(events) {
  const now = new Date();

  const byRound = {};
  for (const e of events) {
    const rd = e.round_number;
    if (!rd || EXCLUDED_STATUSES.has(e.status)) continue;
    if (!byRound[rd]) byRound[rd] = [];
    byRound[rd].push(e);
  }

  const rounds = Object.keys(byRound).map(Number).sort((a, b) => a - b);
  let openRound = null;
  let firstKickoff = null;

  for (const rd of rounds) {
    const rdEvents = byRound[rd];
    if (!rdEvents.every(e => e.status === 'notstarted')) continue;
    const kickoffs = rdEvents.map(e => e.event_date ? new Date(e.event_date) : null).filter(Boolean);
    if (kickoffs.length === 0) continue;
    const first = new Date(Math.min(...kickoffs.map(d => d.getTime())));
    if (first > now) { openRound = rd; firstKickoff = first; break; }
  }

  if (!openRound) return;

  const metaRef = db.collection('notifications_meta').doc('laliga');
  const metaSnap = await metaRef.get();
  const meta = metaSnap.exists ? metaSnap.data() : {};

  const hoursUntil = (firstKickoff - now) / (1000 * 60 * 60);
  if (hoursUntil <= 24 && meta.predReminderSentForRound !== openRound) {
    await sendPredReminderNotification(openRound, firstKickoff);
    await metaRef.set({ predReminderSentForRound: openRound }, { merge: true });
  }
}

async function checkAndSendNewGameNotification() {
  const now = new Date();

  const snap = await db.collection('minigames').get();
  const activeGames = [];
  snap.forEach(d => {
    const g = { id: d.id, ...d.data() };
    const start = g.startDate?.toDate?.() ?? null;
    const end   = g.endDate?.toDate?.()   ?? null;
    if (start && end && now >= start && now <= end) activeGames.push(g);
  });

  if (activeGames.length === 0) return;

  const metaRef = db.collection('notifications_meta').doc('laliga');
  const metaSnap = await metaRef.get();
  const notifiedIds = new Set(metaSnap.exists ? (metaSnap.data().notifiedMinigameIds ?? []) : []);

  const newGames = activeGames.filter(g => !notifiedIds.has(g.id));
  if (newGames.length === 0) return;

  for (const game of newGames) {
    await sendNewGameNotification(game);
    notifiedIds.add(game.id);
  }

  await metaRef.set({ notifiedMinigameIds: [...notifiedIds] }, { merge: true });
}

// Detecta la temporada en curso en la API y la registra en {matchesColl}/meta si es nueva
// (así el cambio de edición no requiere tocar nada).
async function ensureSeason(comp) {
  const season = await resolveSeason(fetchJson, BASE_URL, comp.leagueId);
  const metaRef = db.collection(comp.matchesColl).doc('meta');
  const meta = (await metaRef.get()).data();
  if (meta?.currentSeason !== season.key || !meta?.seasons?.includes(season.key)) {
    await metaRef.set({
      currentSeason: season.key,
      seasonName:    season.name,
      seasonId:      season.id,
      seasonFrom:    season.from,
      seasonTo:      season.to,
      seasons:       admin.firestore.FieldValue.arrayUnion(season.key),
      updatedAt:     admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log(`Temporada ${season.key} (${season.name}) registrada en ${comp.matchesColl}/meta`);
  }
  return season;
}

async function syncCompetition(comp, { backfill }) {
  console.log(`
════ ${comp.label} ════`);
  if (backfill) console.log(`Modo backfill: sincronizando todos los partidos finalizados (${comp.label})…`);
  const season = comp.seasonal ? await ensureSeason(comp) : null;
  const events = await fetchAllEvents(comp, season);
  const { changedMatches, finishedMatches, goalMatches } = await syncEvents(events, comp, season);
  if (comp.scorers) await syncScorers(comp);
  if (comp.standings) await syncStandings(events, comp, season, { force: finishedMatches.length > 0 || goalMatches.length > 0 });
  await syncMatchDetails(events, comp, { backfill });
  await sendScheduleChangeNotifications(changedMatches, comp);
  await sendMatchEndNotifications(finishedMatches, comp);
  await sendGoalNotifications(goalMatches, comp);
  if (comp.extras) {
    await checkAndSendPredReminderNotification(events);
    await checkAndSendNewGameNotification();
  }
}

async function main() {
  const backfill = process.argv.includes('--backfill');
  const arg = process.argv.find(a => a.startsWith('--comp='))?.split('=')[1];
  if (arg && !COMPS[arg]) {
    console.error(`Competición desconocida: ${arg} (disponibles: ${Object.keys(COMPS).join(', ')})`);
    process.exit(1);
  }
  const keys = arg ? [arg] : Object.keys(COMPS);

  // Una competición que falla no impide sincronizar las demás; el proceso termina con error al final
  let failed = 0;
  for (const key of keys) {
    try {
      await syncCompetition(COMPS[key], { backfill });
    } catch (err) {
      failed++;
      console.error(`✖ Error sincronizando ${COMPS[key].label}:`, err);
    }
  }
  if (failed) process.exit(1);
}
main().catch(err => { console.error(err); process.exit(1); });
