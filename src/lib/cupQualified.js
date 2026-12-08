// Qué equipo pasa de ronda en un partido de copa (Copa del Rey / Champions) ya disputado.
// match.homeScore/awayScore ya incluyen la prórroga; match.penalties es la tanda (si la hubo).
//
// - Partido único: gana quien tenga más goles; si empatan, decide la tanda de penaltis.
// - Eliminatoria a doble partido (match.previousLegId apunta a la ida): en la VUELTA se suman los dos partidos
//   (con la prórroga y la tanda de la vuelta si hace falta). La IDA no marca a nadie: aún no hay clasificado.
//
// Fases en las que no se «pasa de ronda» partido a partido (Champions: fase de liga, que se decide por clasificación)
const NO_ADVANCE_STAGES = new Set(['league-phase']);

// Devuelve 'home' | 'away' | null (null = sin clasificado todavía, o no se puede determinar).
export function qualifiedSide(match, { byId = new Map(), legsWithNext = new Set() } = {}) {
  if (!match || match.status !== 'finished') return null;
  if (NO_ADVANCE_STAGES.has(match.stage)) return null;
  if (match.homeScore == null || match.awayScore == null) return null;

  // Ida de una eliminatoria a doble partido: se decide en la vuelta
  if (legsWithNext.has(match.matchId)) return null;

  let home = match.homeScore;
  let away = match.awayScore;

  if (match.previousLegId != null) {
    const first = byId.get(match.previousLegId);
    if (!first || first.status !== 'finished' || first.homeScore == null || first.awayScore == null) return null;
    // En la ida los equipos juegan al revés: el visitante de la ida es el local de la vuelta
    home += first.awayScore;
    away += first.homeScore;
  }

  if (home !== away) return home > away ? 'home' : 'away';
  if (match.penalties && match.penalties.home !== match.penalties.away) {
    return match.penalties.home > match.penalties.away ? 'home' : 'away';
  }
  return null;
}

// Índices que necesita qualifiedSide a partir de todas las rondas
export function buildLegIndex(stages) {
  const byId = new Map();
  const legsWithNext = new Set();
  for (const s of stages) {
    for (const m of s.matches) {
      byId.set(m.matchId, m);
      if (m.previousLegId != null) legsWithNext.add(m.previousLegId);
    }
  }
  return { byId, legsWithNext };
}
