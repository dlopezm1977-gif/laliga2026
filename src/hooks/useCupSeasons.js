import { useState, useEffect } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { CUPS } from '../lib/cups';

// Temporadas disponibles de una copa ({matchesColl}/meta) y la seleccionada. Solo consulta cuando la liga está activa.
export function useCupSeasons(cup, active) {
  const { matchesColl } = CUPS[cup];
  const [season, setSeason]   = useState(null);
  const [seasons, setSeasons] = useState([]);
  const [current, setCurrent] = useState(null);

  useEffect(() => {
    if (!active) return;
    getDoc(doc(db, matchesColl, 'meta')).then(snap => {
      if (!snap.exists()) return;
      const meta = snap.data();
      const cur = meta.currentSeason ?? null;
      setSeasons([...new Set([...(meta.seasons ?? []), ...(cur ? [cur] : [])])].sort());
      setCurrent(cur);
      setSeason(s => s ?? cur);
    }).catch(() => {});
  }, [active, matchesColl]);

  return { season, setSeason, seasons, current };
}
