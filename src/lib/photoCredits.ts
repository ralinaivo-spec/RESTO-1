// Crédits des photos d'illustration fournies avec l'application (public/photos).
// Toutes viennent de Wikimedia Commons ; elles ont été recadrées, réduites et converties en WebP pour RESTO-1.

export interface PhotoCredit { slug: string; dish: string; author: string; license: string; licenseUrl: string; source: string }

const L = {
  by2: ['CC BY 2.0', 'https://creativecommons.org/licenses/by/2.0/deed.fr'],
  by3: ['CC BY 3.0', 'https://creativecommons.org/licenses/by/3.0/deed.fr'],
  bysa4: ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/deed.fr'],
  cc0: ['CC0 (domaine public)', 'https://creativecommons.org/publicdomain/zero/1.0/deed.fr'],
} as const;
const c = (slug: string, dish: string, author: string, lic: keyof typeof L, file: string): PhotoCredit =>
  ({ slug, dish, author, license: L[lic][0], licenseUrl: L[lic][1], source: `https://commons.wikimedia.org/wiki/File:${file}` });

export const PHOTO_CREDITS: PhotoCredit[] = [
  c('ravitoto', 'Ravitoto', 'lovarakotomalala', 'by2', 'Ravitoto.jpg'),
  c('tsaramaso-henakisoa', 'Tsaramaso sy henakisoa', 'Andriaherinosy Mendrika', 'bysa4', 'Tsaramaso_sy_henakisoa.jpg'),
  c('trondro-voanio', 'Trondro sy voanio', 'Chirocca77', 'cc0', 'Poisson_au_coco,_accompagné_du_riz_à_Majunga.jpg'),
  c('mokary', 'Mokary', 'Andria2', 'bysa4', 'Mokary_vary.jpg'),
  c('nem', 'Nems', 'Mammysou17', 'cc0', 'Plat_de_nems.jpg'),
  c('jus-naturel', 'Jus naturel', 'Bluerose25', 'bysa4', 'Jus_de_fruit-bluerose25-Mada.jpg'),
  c('voanjobory-henakisoa', 'Voanjobory sy henakisoa', 'Lemurbaby (English Wikipedia)', 'by3', 'Voanjobory_Bambara_Groundnut_Madagascar.jpg'),
  c('akoho-voanio', 'Akoho sy voanio', 'Chirocca77', 'cc0', 'Poulet_au_coco.jpg'),
  c('vary-sy-henakisoa', 'Vary sy henakisoa', 'Bienvenue Fidèle', 'bysa4', 'Sakafo_Malagasy_Vary_sy_Laoka.jpg'),
  c('sambos', 'Sambos', 'Ayshamarjana', 'bysa4', 'Samoosa.jpg'),
];
export const CREDITS_NOTE = 'Photos recadrées, réduites et converties en WebP pour RESTO-1 (le bandeau de l’écran de connexion est tiré de « Akoho sy voanio »). Les photos sous licence CC BY-SA sont redistribuées sous la même licence.';

/** Visuels fournis par le restaurant (ses propres affiches), recadrés sur les plats pour les écrans d'entrée. */
export const RESTAURANT_VISUALS: { slug: string; dish: string; poster: string }[] = [
  { slug: 'henakisoa-ravitoto', dish: 'Henakisoa sy ravitoto', poster: 'Henakisoa sy ravitoto' },
  { slug: 'vorona-henakisoa', dish: 'Vorona sy henakisoa', poster: 'Vorona sy henakisoa' },
  { slug: 'tilapia-sauce', dish: 'Tilapia sauce', poster: 'Tilapia sauce' },
  { slug: 'tilapia-vary', dish: 'Tilapia sauce et riz', poster: 'Vary sy laoka' },
  { slug: 'saosisy', dish: 'Saosisy vao mafana', poster: 'Saosisy vao mafana' },
  { slug: 'cotelette', dish: 'Côtelette', poster: 'Côtelette' },
  { slug: 'jus-naturel', dish: 'Jus naturel', poster: 'Jus naturel, Nem, Sambos, Frite' },
  { slug: 'nem', dish: 'Nem', poster: 'Jus naturel, Nem, Sambos, Frite' },
  { slug: 'sambos', dish: 'Sambos', poster: 'Jus naturel, Nem, Sambos, Frite' },
  { slug: 'frites', dish: 'Frites', poster: 'Jus naturel, Nem, Sambos, Frite' },
];
