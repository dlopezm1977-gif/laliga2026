// Competiciones de copa (Copa del Rey y Champions League): colecciones de Firestore y datos de presentación.
// Los documentos de rondas se llaman {temporada}_{ronda} y matches_cache_{comp}/meta guarda la temporada en curso
// (los escribe scripts/sync-laliga.js; se crean con scripts/init-cup.js).
export const CUPS = {
  copa: {
    id: 'copa',
    label: 'Copa del Rey',
    short: 'Copa',
    matchesColl: 'matches_cache_copa',
    detailColl:  'match_detail_cache_copa',
    standingsColl: null,
    badgeColor: '#e0334c',
  },
  champions: {
    id: 'champions',
    label: 'Champions League',
    short: 'UCL',
    matchesColl: 'matches_cache_champions',
    detailColl:  'match_detail_cache_champions',
    standingsColl: 'standings_cache_champions',
    badgeColor: '#4f8cff',
  },
};

export const CUP_IDS = Object.keys(CUPS);
