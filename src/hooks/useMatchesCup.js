import { useState, useEffect, useCallback } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildLegIndex } from '../lib/cupQualified';
import { CUPS } from '../lib/cups';

const LIVE_STATUSES   = new Set(['live', 'in_progress', 'halftime', '1st_half', '2nd_half', 'extra_time', 'penalties']);
const FINISHED_STATUS = 'finished';

const earliest = matches =>
  Math.min(...matches.map(m => new Date(m.utcDate).getTime()).filter(Number.isFinite));

// Las rondas a doble partido se muestran separadas: «Ronda preliminar (ida)» y «Ronda preliminar (vuelta)».
// Una vuelta es el partido que apunta a su ida (previousLegId); una ida, el que es apuntado por una vuelta.
// Los partidos únicos de la misma ronda (si los hubiera) se quedan en la entrada sin sufijo.
function splitLegs(stages) {
  const { legsWithNext } = buildLegIndex(stages);
  const out = [];
  for (const s of stages) {
    const ida    = s.matches.filter(m => legsWithNext.has(m.matchId));
    const vuelta = s.matches.filter(m => m.previousLegId != null);
    if (!ida.length && !vuelta.length) { out.push(s); continue; }
    const rest = s.matches.filter(m => !legsWithNext.has(m.matchId) && m.previousLegId == null);
    if (rest.length)   out.push({ ...s, matches: rest });
    if (ida.length)    out.push({ id: `${s.id}__ida`,    label: `${s.label} (ida)`,    matches: ida });
    if (vuelta.length) out.push({ id: `${s.id}__vuelta`, label: `${s.label} (vuelta)`, matches: vuelta });
  }
  return out;
}

// Ronda que se muestra por defecto: la que tiene un partido en vivo; si no, la que juega hoy;
// si no, la del próximo partido pendiente (ignorando pendientes con fecha pasada); si no, la última.
function detectCurrentStage(stages) {
  const live = stages.find(s => s.matches.some(m => LIVE_STATUSES.has(m.status)));
  if (live) return live.id;

  const today = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const todayStr = today(Date.now());
  const playsToday = stages.find(s => s.matches.some(m => m.utcDate && today(m.utcDate) === todayStr));
  if (playsToday) return playsToday.id;

  const nowMs = Date.now();
  let best = null, bestT = Infinity;
  for (const s of stages) {
    for (const m of s.matches) {
      if (m.status === FINISHED_STATUS) continue;
      const t = new Date(m.utcDate).getTime();
      if (t >= nowMs && t < bestT) { bestT = t; best = s.id; }
    }
  }
  if (best) return best;

  return stages[stages.length - 1]?.id ?? null;
}

// cup: 'copa' | 'champions'. season: clave de temporada (ej. '2627'); sin ella, la temporada en curso ({matchesColl}/meta)
export function useMatchesCup(cup, season = null) {
  const { matchesColl, label } = CUPS[cup];
  const [stages, setStages]             = useState([]);   // [{ id, label, matches }] en orden cronológico
  const [currentSeason, setCurrentSeason] = useState(null);
  const [seasons, setSeasons]           = useState([]);
  const [currentStage, setCurrentStage] = useState(null);
  const [loading, setLoading]           = useState(true);
  const [error, setError]               = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const metaSnap = await getDoc(doc(db, matchesColl, 'meta'));
      const meta = metaSnap.exists() ? metaSnap.data() : {};
      const cur = meta.currentSeason ?? null;
      if (!cur) {
        setError(`No hay datos de ${label} todavía. El sync aún no ha ejecutado.`);
        return;
      }
      setCurrentSeason(cur);
      setSeasons([...new Set([...(meta.seasons ?? []), cur])].sort());

      const snap = await getDocs(query(collection(db, matchesColl), where('season', '==', season ?? cur)));
      if (snap.empty) {
        setStages([]);
        setError(`No hay datos de ${label} para esa temporada.`);
        return;
      }
      const list = [];
      snap.forEach(d => {
        const data = d.data();
        const matches = data.matches || [];
        if (matches.length) list.push({ id: d.id, label: data.stageLabel || d.id, matches });
      });
      const split = splitLegs(list);
      split.sort((a, b) => earliest(a.matches) - earliest(b.matches));
      setStages(split);
      setCurrentStage(detectCurrentStage(split));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [matchesColl, label, season]);

  useEffect(() => { load(); }, [load]);

  return { stages, currentStage, currentSeason, seasons, loading, error, refresh: load };
}
