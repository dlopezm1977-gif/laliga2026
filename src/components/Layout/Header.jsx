import { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useInstallPrompt } from '../../hooks/useInstallPrompt';
import { useTheme } from '../../hooks/useTheme';
import { SEASON_EMOJI } from '../../lib/seasonalTheme';
import { crestUrl } from '../../lib/crests';
import { isAdmin } from '../../lib/admin';
import ProfileModal from '../Profile/ProfileModal';
import InstructionsModal from '../Auth/InstructionsModal';
import { version } from '../../../package.json';

function initials(name) {
  if (!name) return '?';
  return name.split(' ').slice(0, 2).map(w => w[0]).join('').toUpperCase();
}

function InstallBanner({ onDismiss, isIos }) {
  return (
    <div className="ios-install-banner">
      <div className="ios-install-steps">
        {isIos ? (
          <>
            <span>Para instalar la app:</span>
            <span>1· Pulsa el botón <strong>Compartir</strong> <span className="ios-share-icon">⎙</span> (barra inferior)</span>
            <span>2· Selecciona <strong>"Añadir a pantalla de inicio"</strong></span>
          </>
        ) : (
          <>
            <span>Para instalar la app:</span>
            <span>1· Pulsa el menú <strong>⋮</strong> de Chrome (esquina superior derecha)</span>
            <span>2· Selecciona <strong>"Añadir a pantalla de inicio"</strong></span>
          </>
        )}
      </div>
      <button className="ios-install-dismiss" onClick={onDismiss} aria-label="Cerrar">✕</button>
    </div>
  );
}

// Logo de una copa: public/{copa|champions}-logo.png (modo claro) y public/{…}-logo-dark.png (modo oscuro: trazos
// oscuros pasados a blanco para que se vean sobre el fondo oscuro). El CSS muestra una u otra según el tema.
// Si el fichero no existe, se muestra el emoji.
const CUP_LOGOS = {
  copa:      { alt: 'Copa del Rey',     emoji: '🏆' },
  champions: { alt: 'Champions League', emoji: '⭐' },
};
function CupLogo({ cup, className, emojiClassName }) {
  const [failed, setFailed] = useState(false);
  const { alt, emoji } = CUP_LOGOS[cup];
  if (failed) return <span className={emojiClassName} aria-hidden="true">{emoji}</span>;
  const base = import.meta.env.BASE_URL;
  return (
    <>
      <img src={`${base}${cup}-logo.png`}      alt={alt} className={`${className} cup-logo--light`} onError={() => setFailed(true)} />
      <img src={`${base}${cup}-logo-dark.png`} alt=""    className={`${className} cup-logo--dark`} />
    </>
  );
}

function LeagueDropdown({ current, onChange, onClose, showAdmin }) {
  const ref = useRef(null);

  useEffect(() => {
    function handleClick(e) {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [onClose]);

  return (
    <div className="league-dropdown" ref={ref}>
      <button
        className={`league-option${current === 'primera' ? ' active' : ''}`}
        onClick={() => { onChange('primera'); onClose(); }}
      >
        <img src={`${import.meta.env.BASE_URL}laliga-logo.png`} alt="LaLiga" className="league-option-logo" />
        <div>
          <span className="league-option-name">LaLiga EA Sports</span>
          <span className="league-option-sub">Primera División</span>
        </div>
      </button>
      <button
        className={`league-option${current === 'champions' ? ' active' : ''}`}
        onClick={() => { onChange('champions'); onClose(); }}
      >
        <CupLogo cup="champions" className="league-option-logo league-option-logo--rffm" emojiClassName="league-option-logo league-option-logo--emoji" />
        <div>
          <span className="league-option-name">Champions League</span>
          <span className="league-option-sub">UEFA</span>
        </div>
      </button>
      <button
        className={`league-option${current === 'segunda' ? ' active' : ''}`}
        onClick={() => { onChange('segunda'); onClose(); }}
      >
        <span className="hm-logo-wrap"><img src={`${import.meta.env.BASE_URL}hypermotion-logo.png`} alt="Hypermotion" className="league-option-logo" /></span>
        <div>
          <span className="league-option-name">LaLiga Hypermotion</span>
          <span className="league-option-sub">Segunda División</span>
        </div>
      </button>
      <button
        className={`league-option${current === 'copa' ? ' active' : ''}`}
        onClick={() => { onChange('copa'); onClose(); }}
      >
        <CupLogo cup="copa" className="league-option-logo league-option-logo--rffm" emojiClassName="league-option-logo league-option-logo--emoji" />
        <div>
          <span className="league-option-name">Copa del Rey</span>
          <span className="league-option-sub">Eliminatorias</span>
        </div>
      </button>
      <button
        className={`league-option${current === 'juvenil' ? ' active' : ''}`}
        onClick={() => { onChange('juvenil'); onClose(); }}
      >
        <img src={`${import.meta.env.BASE_URL}rffm-logo.png`} alt="RFFM" className="league-option-logo league-option-logo--rffm" />
        <div>
          <span className="league-option-name">Pref. Juvenil Gr.2</span>
          <span className="league-option-sub">Temporada 26/27</span>
        </div>
      </button>
      <button
        className={`league-option${current === 'municipal' ? ' active' : ''}`}
        onClick={() => { onChange('municipal'); onClose(); }}
      >
        <img src={`${import.meta.env.BASE_URL}municipal-logo.png`} alt="JDM" className="league-option-logo league-option-logo--rffm" />
        <div>
          <span className="league-option-name">Juegos Municipales</span>
          <span className="league-option-sub">Fútbol Sala</span>
        </div>
      </button>
      {showAdmin && (
        <button
          className={`league-option${current === 'admin' ? ' active' : ''}`}
          onClick={() => { onChange('admin'); onClose(); }}
        >
          <span className="league-option-logo league-option-logo--emoji">🛠️</span>
          <div>
            <span className="league-option-name">Administración</span>
            <span className="league-option-sub">Solo visible para ti</span>
          </div>
        </button>
      )}
    </div>
  );
}

export default function Header({ onLogin, league, onLeagueChange, season }) {
  const { user, profile, isGuest, logout } = useAuth();
  const { canInstall, install, isIos, isStandalone } = useInstallPrompt();
  const { theme, toggle: toggleTheme } = useTheme();
  const [installBannerOpen, setInstallBannerOpen] = useState(false);
  const [profileOpen, setProfileOpen]             = useState(false);
  const [instructionsOpen, setInstructionsOpen]   = useState(false);
  const [leagueOpen, setLeagueOpen]               = useState(false);

  const isSegunda   = league === 'segunda';
  const isCopa      = league === 'copa';
  const isChampions = league === 'champions';
  const isJuvenil   = league === 'juvenil';
  const isMunicipal = league === 'municipal';
  const isAdminLeague = league === 'admin';

  return (
    <>
      <header className={`app-header${isSegunda ? ' app-header--segunda' : isCopa ? ' app-header--copa' : isChampions ? ' app-header--champions' : isJuvenil ? ' app-header--juvenil' : isMunicipal ? ' app-header--municipal' : ''}`}>
        <div
          className="logo logo--clickable"
          onClick={() => setLeagueOpen(v => !v)}
          title="Cambiar liga"
        >
          {isSegunda ? (
            <img
              src={`${import.meta.env.BASE_URL}hypermotion-logo.png`}
              alt="LaLiga Hypermotion"
              className="logo-laliga logo-laliga--hm"
            />
          ) : isCopa ? (
            <CupLogo cup="copa" className="logo-laliga logo-laliga--rffm" emojiClassName="logo-admin-emoji" />
          ) : isChampions ? (
            <CupLogo cup="champions" className="logo-laliga logo-laliga--rffm" emojiClassName="logo-admin-emoji" />
          ) : isJuvenil ? (
            <img src={`${import.meta.env.BASE_URL}rffm-logo.png`} alt="RFFM" className="logo-laliga logo-laliga--rffm" />
          ) : isMunicipal ? (
            <img src={`${import.meta.env.BASE_URL}municipal-logo.png`} alt="JDM" className="logo-laliga logo-laliga--rffm" />
          ) : isAdminLeague ? (
            <span className="logo-admin-emoji" aria-hidden="true">🛠️</span>
          ) : (
            <img
              src={`${import.meta.env.BASE_URL}laliga-logo.png`}
              alt="LaLiga"
              className="logo-laliga"
            />
          )}
          <span>{isSegunda ? 'Hypermotion' : isCopa ? 'Copa del Rey' : isChampions ? 'Champions' : isJuvenil ? 'Pref. Juvenil' : isMunicipal ? 'Liga Municipal' : isAdminLeague ? 'Administración' : 'Quiniela 26/27'}</span>
          {season && <span className="season-emoji" aria-hidden="true">{SEASON_EMOJI[season]}</span>}
          <span className="logo-chevron">▾</span>
          <span className="app-version">v{version}</span>
        </div>

        {leagueOpen && (
          <LeagueDropdown
            current={league}
            onChange={onLeagueChange}
            onClose={() => setLeagueOpen(false)}
            showAdmin={isAdmin(user)}
          />
        )}

        {!isStandalone && (
          <button className="btn-install" onClick={() => {
            if (canInstall) install();
            else setInstallBannerOpen(v => !v);
          }}>⬇ Instalar</button>
        )}

        {isGuest ? (
          <>
            <button className="btn-theme" onClick={toggleTheme} aria-label="Cambiar tema">{theme === 'dark' ? '☀' : '🌙'}</button>
            <button className="btn-help" onClick={() => setInstructionsOpen(true)}>?</button>
            <button className="btn-login" onClick={onLogin}>Iniciar sesión</button>
          </>
        ) : (
          <>
            <button className="btn-theme" onClick={toggleTheme} aria-label="Cambiar tema">{theme === 'dark' ? '☀' : '🌙'}</button>
            <button className="btn-help" onClick={() => setInstructionsOpen(true)}>?</button>
            <button className="avatar-btn" onClick={() => setProfileOpen(true)} title={profile?.username}>
              {profile?.avatar
                ? <img className="avatar-user-img" src={`${import.meta.env.BASE_URL}avatars/${profile.avatar}`} alt="avatar" />
                : profile?.favoriteTeam
                  ? <img className="avatar-crest" src={crestUrl(profile.favoriteTeam)} alt={profile.favoriteTeam} />
                  : initials(profile?.username || '')
              }
            </button>
            <button className="btn-logout" onClick={logout}>Salir</button>
          </>
        )}
      </header>

      {installBannerOpen  && <InstallBanner isIos={isIos} onDismiss={() => setInstallBannerOpen(false)} />}
      {profileOpen        && <ProfileModal onClose={() => setProfileOpen(false)} />}
      {instructionsOpen   && <InstructionsModal onClose={() => setInstructionsOpen(false)} />}
    </>
  );
}
