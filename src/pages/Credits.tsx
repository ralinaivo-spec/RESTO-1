// « À propos » : crédits des photos d'illustration et de la police manuscrite.
import { CREDITS_NOTE, PHOTO_CREDITS, RESTAURANT_VISUALS } from '../lib/photoCredits';
import { bundledUrl } from '../lib/photos';
import { Card } from '../ui/kit';

export function CreditsList() {
  return (
    <div className="stack">
      <b>Visuels du restaurant (écrans d’entrée)</b>
      <ul className="credits" data-testid="restaurant-credits">
        {RESTAURANT_VISUALS.map((p) => (
          <li key={p.slug}>
            <img className="dish dish-round" src={`./photos/restaurant/${p.slug}.webp`} alt="" loading="lazy" decoding="async" />
            <div><b>{p.dish}</b><div className="small">Visuel fourni par le restaurant (affiche « {p.poster} »), recadré sur le plat.</div></div>
          </li>
        ))}
      </ul>
      <b>Photos de plats malgaches (Wikimedia Commons)</b>
      <ul className="credits" data-testid="photo-credits">
        {PHOTO_CREDITS.map((p) => (
          <li key={p.slug}>
            <img className="dish dish-round" src={bundledUrl(p.slug)} alt="" loading="lazy" decoding="async" />
            <div>
              <b>{p.dish}</b>
              <div className="small">Photo : {p.author} · <a href={p.licenseUrl} target="_blank" rel="noopener noreferrer">{p.license}</a></div>
              <div className="small"><a href={p.source} target="_blank" rel="noopener noreferrer">Voir sur Wikimedia Commons</a></div>
            </div>
          </li>
        ))}
      </ul>
      <p className="muted small">{CREDITS_NOTE}</p>
      <p className="muted small">Police manuscrite : Dancing Script (Impallari Type), licence SIL Open Font License 1.1.</p>
    </div>
  );
}

export function CreditsPage() {
  return (
    <div className="page">
      <header className="page-head">
        <div className="muted cap">À propos</div>
        <h1>Crédits photos</h1>
        <div className="muted">RESTO-1 · version {__APP_VERSION__}</div>
      </header>
      <Card title="Photos des plats malgaches" icon="info"><CreditsList /></Card>
    </div>
  );
}
