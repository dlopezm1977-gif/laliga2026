// Resolución de la temporada en curso de una competición de bzzoiro (compartido por sync-laliga.js e init-cup.js).
//
// La API expone la temporada actual en /leagues/{id}/ → current_season { id, name, start_date, end_date }.
// Se normaliza a una clave corta "2627" (años de inicio y fin) con la que se nombran los documentos de Firestore:
//   matches_cache_{copa|champions}/meta           → { currentSeason: '2627', seasons: ['2627', …], … }
//   matches_cache_{copa|champions}/2627_{ronda}   → partidos de esa ronda en esa temporada

function seasonKey(startDate, endDate) {
  const yy = d => String(new Date(d).getUTCFullYear()).slice(2);
  return `${yy(startDate)}${yy(endDate)}`;
}

async function resolveSeason(fetchJson, baseUrl, leagueId) {
  const lg = await fetchJson(`${baseUrl}/leagues/${leagueId}/`);
  const cs = lg.current_season;
  if (!cs?.start_date || !cs?.end_date) {
    throw new Error(`La liga ${leagueId} no devuelve current_season con fechas`);
  }
  return {
    key:        seasonKey(cs.start_date, cs.end_date),
    id:         cs.id,
    name:       cs.name,
    from:       cs.start_date,
    to:         cs.end_date,
    leagueName: lg.name,
  };
}

const roundDocId = (season, stage) => `${season.key}_${stage}`;

module.exports = { seasonKey, resolveSeason, roundDocId };
