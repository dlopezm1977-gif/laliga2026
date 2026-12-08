// Etiqueta de prórroga / penaltis bajo el marcador de un partido de Copa.
//  · tanda de penaltis → violeta «PEN. 4–3» (la cifra del ganador, en negrita)
//  · prórroga          → ámbar «PRÓRROGA» (también mientras se está jugando)
// El marcador principal ya incluye la prórroga; los goles a los 90' van en el tooltip.
// ¿Se pintará etiqueta? (para reservar el hueco bajo el marcador)
export const hasExtraPill = ({ extraTime, penalties, status }) =>
  !!(penalties || (extraTime && (status === 'finished' || status === 'extra_time')));

export default function ExtraPill({ extraTime, penalties, status, score90 }) {
  const title = score90 ? `A los 90': ${score90}${extraTime ? ' · con prórroga' : ''}` : undefined;

  if (penalties) {
    const { home, away } = penalties;
    return (
      <span className="copa-pill copa-pill--pen" title={title ?? 'Decidido en los penaltis'}>
        Pen.&nbsp;
        <b className={home > away ? 'copa-pill__win' : undefined}>{home}</b>–
        <b className={away > home ? 'copa-pill__win' : undefined}>{away}</b>
      </span>
    );
  }
  if (extraTime && (status === 'finished' || status === 'extra_time')) {
    return <span className="copa-pill copa-pill--et" title={title}>Prórroga</span>;
  }
  return null;
}
