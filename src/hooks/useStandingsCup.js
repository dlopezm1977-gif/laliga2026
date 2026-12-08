import { useState, useEffect, useCallback } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { CUPS } from '../lib/cups';

// Clasificación de una copa con fase de liga (Champions): {standingsColl}/{temporada}
// season: clave de temporada; sin ella, la actual ({matchesColl}/meta.currentSeason)
export function useStandingsCup(cup, season = null) {
  const { standingsColl, matchesColl } = CUPS[cup];
  const [standings, setStandings] = useState([]);
  const [zones, setZones]         = useState([]);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let key = season;
      if (!key) {
        const meta = await getDoc(doc(db, matchesColl, 'meta'));
        key = meta.exists() ? meta.data().currentSeason : null;
      }
      if (!key) { setStandings([]); setZones([]); return; }
      const snap = await getDoc(doc(db, standingsColl, key));
      const data = snap.exists() ? snap.data() : {};
      setStandings(data.standings ?? []);
      setZones(data.zones ?? []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [standingsColl, matchesColl, season]);

  useEffect(() => { load(); }, [load]);

  return { standings, zones, loading, error, refresh: load };
}
