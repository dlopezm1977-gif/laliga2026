import { useState, useCallback, useMemo } from 'react';
import { useMatchesCup } from '../../hooks/useMatchesCup';
import { useMatchDetailCup } from '../../hooks/useMatchDetailCup';
import { crestUrlTeam } from '../../lib/crests';
import { qualifiedSide, buildLegIndex } from '../../lib/cupQualified';
import ExtraPill, { hasExtraPill } from './ExtraPill';
import LoadingSpinner from '../LoadingSpinner';
import MatchDetailModal from '../Segunda/MatchDetailModal';
import { useAuth } from '../../contexts/AuthContext';

const LIVE_STATUSES = new Set(['live', 'in_progress', 'halftime', '1st_half', '2nd_half', 'extra_time', 'penalties']);

function formatTime(utcDate) {
  if (!utcDate) return '';
  return new Date(utcDate).toLocaleTimeString('es-ES', {
    hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid',
  });
}

function groupByDate(matches) {
  const sorted = matches.slice().sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate));
  const groups = [];
  const seen = new Map();
  sorted.forEach(m => {
    const label = new Date(m.utcDate).toLocaleDateString('es-ES', {
      weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Madrid',
    });
    if (!seen.has(label)) {
      const group = { label, matches: [] };
      seen.set(label, group);
      groups.push(group);
    }
    seen.get(label).matches.push(m);
  });
  return groups;
}

function stageDates(matches) {
  const dates = matches.map(m => new Date(m.utcDate)).filter(d => !isNaN(d)).sort((a, b) => a - b);
  if (!dates.length) return '';
  const fmt = d => d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', timeZone: 'Europe/Madrid' });
  return fmt(dates[0]) === fmt(dates[dates.length - 1])
    ? fmt(dates[0])
    : `${fmt(dates[0])} – ${fmt(dates[dates.length - 1])}`;
}

function StatusBadge({ status, minute }) {
  if (status === 'finished') return <span className="status-badge finished">Final</span>;
  if (LIVE_STATUSES.has(status)) {
    const label = status === 'halftime' ? 'Descanso'
      : status === 'penalties' ? 'Penaltis'
      : minute ? `${minute}'` : 'En juego';
    return <span className="status-badge live">{label}</span>;
  }
  return <span className="status-badge scheduled">Próximo</span>;
}

function Crest({ teamId, name, className = 'team-crest' }) {
  const src = crestUrlTeam(teamId);
  if (!src) return <span className={className} />;
  return <img className={className} src={src} alt={name} onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />;
}

function MatchCard({ match, onOpenDetail, isFav, qualified }) {
  const isFinished = match.status === 'finished';
  const isLive     = LIVE_STATUSES.has(match.status);

  return (
    <div className={`match-card${isFav ? ' match-card--favorite' : ''}${hasExtraPill(match) ? ' match-card--pill' : ''}`} onClick={() => onOpenDetail(match.matchId)} style={{ cursor: 'pointer' }}>
      <span className="match-time-col">{formatTime(match.utcDate)}</span>
      <div className="match-middle">
        <div className="match-team home">
          <span className={`team-name${qualified === 'home' ? ' team-name--qualified' : qualified === 'away' ? ' team-name--out' : ''}`}>{match.homeTeam}</span>
          <Crest teamId={match.homeTeamId} name={match.homeTeam} />
        </div>
        <div className="match-score-wrap">
          <div className="match-score">
            {isFinished || isLive ? (
              <>
                <span>{match.homeScore ?? '–'}</span>
                <span className="sep">:</span>
                <span>{match.awayScore ?? '–'}</span>
              </>
            ) : (
              <span className="sep">–</span>
            )}
          </div>
          <ExtraPill
            extraTime={match.extraTime}
            penalties={match.penalties}
            status={match.status}
            score90={match.homeScore90 != null ? `${match.homeScore90}-${match.awayScore90}` : null}
          />
        </div>
        <div className="match-team away">
          <Crest teamId={match.awayTeamId} name={match.awayTeam} />
          <span className={`team-name${qualified === 'away' ? ' team-name--qualified' : qualified === 'home' ? ' team-name--out' : ''}`}>{match.awayTeam}</span>
        </div>
      </div>
      <div className="match-status-col">
        <StatusBadge status={match.status} minute={match.currentMinute} />
      </div>
    </div>
  );
}

// Resultados y calendario de una copa (cup: 'copa' | 'champions'), por ronda (en la Champions, la fase de liga por jornada)
export default function CalendarCupTab({ cup, season = null }) {
  const { profile } = useAuth();
  const { stages, currentStage, loading, error, refresh } = useMatchesCup(cup, season);
  const { detail, stats, lineups, incidents, loading: loadingDetail, error: errorDetail, matchId, open, close } = useMatchDetailCup(cup);
  const [selected, setSelected]   = useState(null);
  const [collapsed, setCollapsed] = useState(new Set());
  const [filterFav, setFilterFav] = useState(false);

  // "Favorito" en las copas = el de Primera (nombre corto) o el de Segunda (nombre de la API)
  const favPrimera = profile?.favoriteTeam || null;
  const favSegunda = profile?.favoriteTeamSegunda || null;
  const hasFav     = !!(favPrimera || favSegunda);
  const isFav = useCallback(m =>
    (favPrimera && (m.homeTeam === favPrimera || m.awayTeam === favPrimera)) ||
    (favSegunda && (m.homeTeamFull === favSegunda || m.awayTeamFull === favSegunda)),
  [favPrimera, favSegunda]);

  // Índice de todas las rondas para resolver quién pasa (incluidas las eliminatorias de ida y vuelta)
  const legIndex = useMemo(() => buildLegIndex(stages), [stages]);

  const toggleGroup = useCallback(label => {
    setCollapsed(prev => {
      const next = new Set(prev);
      next.has(label) ? next.delete(label) : next.add(label);
      return next;
    });
  }, []);

  if (loading) return <LoadingSpinner text="Cargando partidos…" />;
  if (error) return (
    <div className="empty-state">
      <img src={`${import.meta.env.BASE_URL}icon-error.png`} alt="" className="empty-icon" />
      <p style={{ color: 'var(--accent)' }}>{error}</p>
    </div>
  );

  const activeId = selected ?? currentStage;
  const idx      = Math.max(0, stages.findIndex(s => s.id === activeId));
  const stage    = stages[idx];
  const matches  = stage?.matches ?? [];
  const visible  = filterFav && hasFav ? matches.filter(isFav) : matches;

  return (
    <>
      {(detail || loadingDetail || errorDetail) && (
        <MatchDetailModal
          detail={detail}
          stats={stats}
          lineups={lineups}
          incidents={incidents}
          loading={loadingDetail}
          error={errorDetail}
          onClose={close}
          qualified={qualifiedSide(legIndex.byId.get(matchId), legIndex)}
          crestFor={(name, teamId) => crestUrlTeam(teamId)}
        />
      )}

      <div className="jornada-nav">
        <button className="btn-nav" onClick={() => setSelected(stages[idx - 1].id)} disabled={idx <= 0}>‹</button>
        <div>
          <h2>{stage?.label}</h2>
          <span className="dates">{stageDates(matches)}</span>
        </div>
        <button className="btn-nav" onClick={() => setSelected(stages[idx + 1].id)} disabled={idx >= stages.length - 1}>›</button>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 1rem .25rem' }}>
        {hasFav ? (
          <button
            className={`fav-filter-btn${filterFav ? ' active' : ''}`}
            onClick={() => setFilterFav(f => !f)}
          >
            ⭐ {filterFav ? 'Solo mis equipos' : 'Mis equipos'}
          </button>
        ) : <span />}
        <button className="btn-refresh" onClick={refresh} disabled={loading} title="Actualizar partidos">↻ Actualizar</button>
      </div>

      {visible.length === 0 ? (
        <div className="loading">{filterFav ? 'Ninguno de tus equipos juega en esta ronda' : 'No hay datos para esta ronda'}</div>
      ) : (
        groupByDate(visible).map(({ label, matches: group }) => {
          const isCollapsed = collapsed.has(label);
          return (
            <div key={label}>
              <div className="date-group-header" onClick={() => toggleGroup(label)} style={{ cursor: 'pointer' }}>
                {label}
                <span className="date-group-chevron">{isCollapsed ? '›' : '‹'}</span>
              </div>
              {!isCollapsed && group.map(m => (
                <MatchCard key={m.matchId} match={m} onOpenDetail={open} isFav={isFav(m)} qualified={qualifiedSide(m, legIndex)} />
              ))}
            </div>
          );
        })
      )}
    </>
  );
}
