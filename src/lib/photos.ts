// Photos des plats : photo prise par le restaurant (enregistrée avec le menu, partagée entre appareils),
// sinon photo libre de droits fournie avec l'application (public/photos, disponible hors ligne), reconnue au nom du plat.
import { get } from './db';

/** Photos fournies avec l'application (nom de fichier sans .webp), listées à la construction. */
export const BUNDLED: string[] = typeof __PHOTOS__ !== 'undefined' ? __PHOTOS__ : [];
/** Photos de plats seules (sans les bandeaux larges de l'écran de connexion). */
export const DISH_PHOTOS = BUNDLED.filter((s) => !s.startsWith('bandeau-'));

/** Reconnaissance du plat d'après son nom (le premier qui correspond l'emporte). */
const MATCH: [string, RegExp][] = [
  ['ravitoto', /ravitoto/i],
  ['tsaramaso-henakisoa', /tsaramaso|haricot/i],
  ['voanjobory-henakisoa', /voanjobory|pois\s*bambara/i],
  ['akoho-voanio', /akoho|poulet|chicken/i],
  ['trondro-voanio', /trondro|poisson|tilapia|fish|camaron|crevette/i],
  ['mokary', /mokary|mofo|galette|pancake|crêpe|crepe/i],
  ['nem', /\bnems?\b|rouleau/i],
  ['sambos', /samb[o0]s|samou?ssa|samosa|catless|croquette/i],
  ['jus-naturel', /\bjus\b|ranom-boankazo|smoothie|cocktail|limonade/i],
  ['vary-sy-henakisoa', /henakisoa|kisoa|\bporc|c[ôo]telette|\bvary\b|\briz\b|\bhena\b|viande|b[œo]e?uf|zebu|zébu/i],
];
/** Photo par défaut d'après le type (Vary sy laoka, Snack, Boissons…) quand le nom du plat n'est pas reconnu. */
const TYPE_MATCH: [string, RegExp][] = [
  ['jus-naturel', /boisson|jus|drink|rafra[îi]chi/i],
  ['sambos', /snack|amuse|entr[ée]e|friture|beignet/i],
  ['mokary', /dessert|go[ûu]ter|mofo|p[âa]tisserie|petit.?d[ée]j|caf[ée]/i],
  ['trondro-voanio', /poisson|trondro|fruits? de mer/i],
  ['vary-sy-henakisoa', /vary|laoka|plat|riz|repas|menu|cuisine|sakafo/i],
];

export const bundledUrl = (slug: string) => `./photos/${slug}.webp`;
const find = (list: [string, RegExp][], text: string) => {
  for (const [slug, re] of list) if (re.test(text) && BUNDLED.includes(slug)) return bundledUrl(slug);
  return undefined;
};
/** Photo fournie qui correspond au nom du plat, sinon (si le type est donné) la photo par défaut du type. */
export function bundledFor(name: string, typeName?: string): string | undefined {
  return find(MATCH, name) ?? (typeName ? find(TYPE_MATCH, typeName) : undefined);
}
/** Nom du type d'un plat (pour la photo par défaut). */
const typeNameOf = (typeId?: string) => (typeId ? (get('menuTypes', typeId) as { name?: string } | undefined)?.name : undefined);
export const photoOf = (it: { name: string; photo?: string; typeId?: string; typeName?: string }) =>
  it.photo || bundledFor(it.name, it.typeName ?? typeNameOf(it.typeId));

/** Photo prise ou choisie : recadrée au carré (centre), 320 px, WebP léger (JPEG si l'appareil ne sait pas faire de WebP). */
export async function photoFromFile(file: File, size = 320): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Ce fichier n'est pas une photo lisible."));
      i.src = url;
    });
    const s = Math.min(img.width, img.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const g = canvas.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    const webp = canvas.toDataURL('image/webp', 0.78);
    return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}
