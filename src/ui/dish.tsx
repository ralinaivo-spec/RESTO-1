// Photo d'un plat (ou illustration de remplacement quand il n'y a pas encore de photo).
import { photoOf } from '../lib/photos';
import { Icon } from './icons';

const TONES = ['wine', 'saffron', 'leaf', 'clay'] as const;
const tone = (s: string) => TONES[[...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % TONES.length];

export function DishPhoto({ item, className = '', round }: { item: { name: string; photo?: string; typeId?: string; typeName?: string }; className?: string; round?: boolean }) {
  const src = photoOf(item);
  const cls = `dish ${round ? 'dish-round' : ''} ${className}`;
  if (src) return <img className={cls} src={src} alt="" loading="lazy" decoding="async" draggable={false} />;
  return <span className={`${cls} dish-art tone-${tone(item.name)}`} aria-hidden="true"><Icon name="plate" size={22} /></span>;
}
