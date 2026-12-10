// Photos des plats : photo prise par le restaurant (enregistrée avec le menu, partagée entre appareils),
// sinon photo libre de droits fournie avec l'application (public/photos, disponible hors ligne), reconnue au nom du plat.

/** Photos fournies avec l'application (nom de fichier sans .webp), listées à la construction. */
export const BUNDLED: string[] = typeof __PHOTOS__ !== 'undefined' ? __PHOTOS__ : [];

/** Reconnaissance du plat d'après son nom (le premier qui correspond l'emporte). */
const MATCH: [string, RegExp][] = [
  ['ravitoto', /ravitoto/i],
  ['romazava', /romazava/i],
  ['akoho-voanio', /akoho|poulet|voanio/i],
  ['vary-henakisoa', /henakisoa|kisoa|\bporc/i],
  ['tilapia', /tilapia|trondro|poisson/i],
  ['mofo-gasy', /mofo/i],
  ['nem', /\bnems?\b/i],
  ['sambos', /samb[o0]s|samou?ssa|samosa/i],
  ['jus', /\bjus\b|ranom-boankazo|smoothie/i],
];

export const bundledUrl = (slug: string) => `./photos/${slug}.webp`;
export function bundledFor(name: string): string | undefined {
  for (const [slug, re] of MATCH) if (re.test(name) && BUNDLED.includes(slug)) return bundledUrl(slug);
  return undefined;
}
export const photoOf = (it: { name: string; photo?: string }) => it.photo || bundledFor(it.name);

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
