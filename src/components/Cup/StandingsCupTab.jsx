import { useStandingsCup } from '../../hooks/useStandingsCup';
import { crestUrlTeam } from '../../lib/crests';
import LoadingSpinner from '../LoadingSpinner';
import { useAuth } from '../../contexts/AuthContext';

const FORM_ES = { W: 'V', D: 'E', L: 'D', w: 'V', d: 'E', l: 'D' };

function Form({ form }) {
  if (!form) return null;
  const chars = form.slice(-5).split('').reverse();
  return (
    <span className="hm-form">
      {chars.map((c, i) => (
        <span key={i} className={`hm-form-dot hm-form-${c.toLowerCase()}`}>{FORM_ES[c] ?? c}</span>
      ))}
    </span>
  );
}

// La API marca con la misma clave «playoff» las dos zonas de la Champions; se distinguen por orden:
// la primera (1–8) pasa directa a octavos y la segunda (9–24) juega el playoff de eliminatoria.
function zoneClass(zones, position) {
  const sorted = [...(zones ?? [])].sort((a, b) => a.from - b.from);
  const idx = sorted.findIndex(z => position >= z.from && position <= z.to);
  if (idx === 0) return 'zone-ucl-direct';
  if (idx === 1) return 'zone-ucl-playoff';
  return '';
}

// Clasificación de la fase de liga de una copa (cup: 'champions')
export default function StandingsCupTab({ cup, season = null }) {
  const { profile } = useAuth();
  const { standings, zones, loading, error } = useStandingsCup(cup, season);
  const favPrimera = profile?.favoriteTeam || null;
  const favSegunda = profile?.favoriteTeamSegunda || null;

  if (loading) return <LoadingSpinner text="Cargando clasificación…" />;
  if (error) return (
    <div className="empty-state">
      <img src={`${import.meta.env.BASE_URL}icon-error.png`} alt="" className="empty-icon" />
      <p style={{ color: 'var(--accent)' }}>Error al cargar la clasificación.<br />Inténtalo de nuevo.</p>
    </div>
  );
  if (!standings.length) return (
    <div className="empty-state">
      <img src={`${import.meta.env.BASE_URL}icon-empty.png`} alt="" className="empty-icon" />
      <p>No hay datos de clasificación todavía.</p>
    </div>
  );

  return (
    <div className="standings-wrap">
      <div className="standings">
        <table className="standings-table">
          <thead>
            <tr>
              <th className="col-pos">#</th>
              <th className="col-team">Equipo</th>
              <th>PJ</th>
              <th>G</th>
              <th>E</th>
              <th>P</th>
              <th className="col-hide">GF</th>
              <th className="col-hide">GC</th>
              <th>DG</th>
              <th className="col-pts">Pts</th>
              <th className="col-hide">Forma</th>
            </tr>
          </thead>
          <tbody>
            {standings.map(t => {
              const isFav = (favPrimera && t.team === favPrimera) || (favSegunda && t.teamFull === favSegunda);
              const cls = [zoneClass(zones, t.position), isFav ? 'row-favorite' : ''].filter(Boolean).join(' ');
              const crest = crestUrlTeam(t.teamId);
              return (
                <tr key={t.teamId} className={cls}>
                  <td className="col-pos">{t.position}</td>
                  <td className="col-team">
                    {crest && <img className="team-crest team-crest--sm" src={crest} alt="" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />}
                    <span className="team-full">{t.team}</span>
                    <span className="team-abbr">{t.team.slice(0, 3).toUpperCase()}</span>
                  </td>
                  <td>{t.played}</td>
                  <td>{t.won}</td>
                  <td>{t.drawn}</td>
                  <td>{t.lost}</td>
                  <td className="col-hide">{t.gf}</td>
                  <td className="col-hide">{t.ga}</td>
                  <td>{t.gd > 0 ? `+${t.gd}` : t.gd}</td>
                  <td className="col-pts">{t.pts}</td>
                  <td className="col-hide"><Form form={t.form} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="standings-legend hm-legend">
          <span className="legend-dot zone-ucl-direct" />Octavos (directo)
          <span className="legend-dot zone-ucl-playoff" />Playoff de eliminatoria
          <span className="legend-dot legend-dot--out" />Eliminados
        </div>
      </div>
    </div>
  );
}
