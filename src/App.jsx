import { useState, useEffect } from 'react';
import { getDoc, doc } from 'firebase/firestore';
import { db } from './lib/firebase';
import { refreshDeviceToken } from './lib/notifications';
import { RFFM_DEFAULT_SEASON, rffmSeasonConfig } from './lib/rffmSeasons';
import { useSeason } from './hooks/useSeason';
import SeasonDecor from './components/SeasonDecor';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Header  from './components/Layout/Header';
import TabBar  from './components/Layout/TabBar';
import LoginPage    from './components/Auth/LoginPage';
import LoadingSpinner from './components/LoadingSpinner';
import CalendarTab  from './components/Calendar/CalendarTab';
import StandingsTab from './components/Standings/StandingsTab';
import PredictTab   from './components/Predict/PredictTab';
import RankingTab   from './components/Ranking/RankingTab';
import HistoryTab   from './components/History/HistoryTab';
import CalendarSegundaTab  from './components/Segunda/CalendarSegundaTab';
import CalendarCupTab      from './components/Cup/CalendarCupTab';
import StandingsCupTab     from './components/Cup/StandingsCupTab';
import { useCupSeasons } from './hooks/useCupSeasons';
import StandingsSegundaTab from './components/Segunda/StandingsSegundaTab';
import CalendarRffmTab       from './components/Rffm/CalendarRffmTab';
import StandingsRffmTab      from './components/Rffm/StandingsRffmTab';
import CalendarMunicipalTab  from './components/Municipal/CalendarMunicipalTab';
import StandingsMunicipalTab from './components/Municipal/StandingsMunicipalTab';
import AdminVideosTab from './components/Admin/AdminVideosTab';
import AdminPrizesTab from './components/Admin/AdminPrizesTab';
import { isAdmin } from './lib/admin';

const DEFAULT_TAB_ADMIN     = 'videos';
const DEFAULT_TAB_PRIMERA   = 'calendar';
const DEFAULT_TAB_SEGUNDA   = 'resultados';
const DEFAULT_TAB_COPA      = 'resultados';
const DEFAULT_TAB_CHAMPIONS = 'resultados';
const DEFAULT_TAB_JUVENIL   = 'resultados';
const DEFAULT_TAB_MUNICIPAL = 'resultados';

// Pestaña por defecto de cada liga (si la URL trae ?league= sin ?tab=)
const defaultTabFor = league =>
  league === 'segunda'   ? DEFAULT_TAB_SEGUNDA   :
  league === 'copa'      ? DEFAULT_TAB_COPA      :
  league === 'champions' ? DEFAULT_TAB_CHAMPIONS :
  league === 'juvenil'   ? DEFAULT_TAB_JUVENIL   :
  league === 'municipal' ? DEFAULT_TAB_MUNICIPAL :
  league === 'admin'     ? DEFAULT_TAB_ADMIN     :
  DEFAULT_TAB_PRIMERA;

function AppShell({ season }) {
  const { user, isLoading, isGuest } = useAuth();
  const [league, setLeague] = useState(() => {
    const p = new URLSearchParams(location.search);
    return ['primera', 'segunda', 'copa', 'champions', 'juvenil', 'municipal', 'admin'].includes(p.get('league')) ? p.get('league') : 'primera';
  });
  const [tab, setTab] = useState(() => {
    const p = new URLSearchParams(location.search);
    return p.get('tab') || defaultTabFor(p.get('league'));
  });
  const [showAuth, setShowAuth] = useState(false);

  // Renueva el token de notificaciones de este dispositivo si ha cambiado
  useEffect(() => {
    if (user) refreshDeviceToken(user.uid).catch(() => {});
  }, [user]);

  // La liga de administración solo existe para el administrador (también si llega por URL)
  const admin = isAdmin(user);
  useEffect(() => {
    if (!isLoading && league === 'admin' && !admin) {
      setLeague('primera');
      setTab(DEFAULT_TAB_PRIMERA);
    }
  }, [isLoading, league, admin]);
  const [municipalSeason, setMunicipalSeason]         = useState(null);
  const [municipalSeasons, setMunicipalSeasons]       = useState([]);
  const [municipalCurrentSeason, setMunicipalCurrentSeason] = useState(null);

  useEffect(() => {
    if (league !== 'municipal') return;
    getDoc(doc(db, 'matches_cache_municipal', 'meta')).then(snap => {
      if (!snap.exists()) return;
      const meta = snap.data();
      const cur = meta.currentSeason ?? null;
      setMunicipalSeasons(meta.seasons ?? (cur ? [cur] : []));
      setMunicipalCurrentSeason(cur);
      setMunicipalSeason(s => s ?? cur);
    }).catch(() => {});
  }, [league]);

  // Copas: temporadas disponibles y la seleccionada (selector solo si hay más de una)
  const copaS      = useCupSeasons('copa',      league === 'copa');
  const championsS = useCupSeasons('champions', league === 'champions');
  const cupS       = league === 'champions' ? championsS : copaS;

  const [rffmSeason, setRffmSeason]               = useState(null);
  const [rffmSeasons, setRffmSeasons]             = useState([]);
  const [rffmCurrentSeason, setRffmCurrentSeason] = useState(null);

  useEffect(() => {
    if (league !== 'juvenil') return;
    getDoc(doc(db, 'matches_cache_rffm', 'meta')).then(snap => {
      const meta = snap.exists() ? snap.data() : {};
      const cur = meta.currentSeason ?? RFFM_DEFAULT_SEASON;
      setRffmSeasons([...new Set([...(meta.seasons ?? []), cur])].sort());
      setRffmCurrentSeason(cur);
      setRffmSeason(s => s ?? cur);
    }).catch(() => {});
  }, [league]);

  useEffect(() => {
    if (!navigator.serviceWorker) return;
    const handler = ({ data }) => {
      if (data?.type !== 'NAVIGATE') return;
      handleLeagueChange(data.league);
      if (data.tab) setTab(data.tab);
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, []);

  if (isLoading) return <LoadingSpinner />;

  if (showAuth && isGuest) {
    return <LoginPage onClose={() => setShowAuth(false)} />;
  }

  function handleLeagueChange(newLeague) {
    setLeague(newLeague);
    setTab(
      newLeague === 'segunda'   ? DEFAULT_TAB_SEGUNDA   :
      newLeague === 'copa'      ? DEFAULT_TAB_COPA      :
      newLeague === 'champions' ? DEFAULT_TAB_CHAMPIONS :
      newLeague === 'juvenil'   ? DEFAULT_TAB_JUVENIL   :
      newLeague === 'municipal' ? DEFAULT_TAB_MUNICIPAL :
      newLeague === 'admin'     ? DEFAULT_TAB_ADMIN     :
      DEFAULT_TAB_PRIMERA
    );
  }

  function handleTabChange(newTab) {
    const requiresAuth = ['predict', 'ranking', 'history'].includes(newTab);
    if (requiresAuth && isGuest) {
      setShowAuth(true);
      return;
    }
    setTab(newTab);
  }

  return (
    <div className={`app-shell${league === 'segunda' ? ' app-shell--segunda' : league === 'copa' ? ' app-shell--copa' : league === 'champions' ? ' app-shell--champions' : league === 'juvenil' ? ' app-shell--juvenil' : league === 'municipal' ? ' app-shell--municipal' : ''}`}>
      <Header
        onLogin={() => setShowAuth(true)}
        league={league}
        onLeagueChange={handleLeagueChange}
        season={season}
      />
      <TabBar activeTab={tab} onTabChange={handleTabChange} league={league} />
      {league === 'municipal' && municipalSeasons.length >= 1 && (
        <div className="season-selector season-selector--municipal">
          {[...municipalSeasons].reverse().map(s => (
            <button
              key={s}
              className={`season-btn${municipalSeason === s ? ' active' : ''}`}
              onClick={() => setMunicipalSeason(s)}
            >
              {s.slice(0, 2)}/{s.slice(2)}
              {s === municipalCurrentSeason && <span className="season-btn__now" />}
            </button>
          ))}
        </div>
      )}
      {(league === 'copa' || league === 'champions') && cupS.seasons.length > 1 && (
        <div className={`season-selector season-selector--${league}`}>
          {[...cupS.seasons].reverse().map(s => (
            <button
              key={s}
              className={`season-btn${cupS.season === s ? ' active' : ''}`}
              onClick={() => cupS.setSeason(s)}
            >
              {s.slice(0, 2)}/{s.slice(2)}
              {s === cupS.current && <span className="season-btn__now" />}
            </button>
          ))}
        </div>
      )}
      {league === 'juvenil' && rffmSeasons.length > 1 && (
        <>
          <div className="season-selector season-selector--juvenil">
            {[...rffmSeasons].reverse().map(s => (
              <button
                key={s}
                className={`season-btn${rffmSeason === s ? ' active' : ''}`}
                onClick={() => setRffmSeason(s)}
              >
                {s.slice(0, 2)}/{s.slice(2)}
                {s === rffmCurrentSeason && <span className="season-btn__now" />}
              </button>
            ))}
          </div>
          <div className="season-competition">
            {rffmSeasonConfig(rffmSeason ?? rffmCurrentSeason).competition}
          </div>
        </>
      )}
      <main className="main-content">
        {league === 'primera' && tab === 'calendar'       && <CalendarTab />}
        {league === 'primera' && tab === 'standings'      && <StandingsTab />}
        {league === 'primera' && tab === 'predict'        && <PredictTab />}
        {league === 'primera' && tab === 'ranking'        && <RankingTab />}
        {league === 'primera' && tab === 'history'        && <HistoryTab />}
        {league === 'segunda' && tab === 'resultados'     && <CalendarSegundaTab />}
        {league === 'segunda' && tab === 'clasificacion'  && <StandingsSegundaTab />}
        {league === 'copa'      && tab === 'resultados'     && <CalendarCupTab cup="copa" season={copaS.season} />}
        {league === 'champions' && tab === 'resultados'     && <CalendarCupTab cup="champions" season={championsS.season} />}
        {league === 'champions' && tab === 'clasificacion'  && <StandingsCupTab cup="champions" season={championsS.season} />}
        {league === 'juvenil'   && tab === 'resultados'     && <CalendarRffmTab season={rffmSeason} />}
        {league === 'juvenil'   && tab === 'clasificacion'  && <StandingsRffmTab season={rffmSeason} />}
        {league === 'municipal' && tab === 'resultados'     && <CalendarMunicipalTab season={municipalSeason} />}
        {league === 'municipal' && tab === 'clasificacion'  && <StandingsMunicipalTab season={municipalSeason} />}
        {league === 'admin' && admin && tab === 'videos'    && <AdminVideosTab />}
        {league === 'admin' && admin && tab === 'premios'   && <AdminPrizesTab />}
      </main>
    </div>
  );
}

export default function App() {
  const season = useSeason();
  return (
    <AuthProvider>
      <AppShell season={season} />
      <SeasonDecor season={season} />
    </AuthProvider>
  );
}
