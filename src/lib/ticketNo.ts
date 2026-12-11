// Numéros de ticket « T-000245 » : lettre de l'appareil, tiret, nombre. Sans dépendance (utilisé aussi pour l'impression).
/** Préfixe d'un numéro de ticket (« T » pour T-000245). */
export const prefixOf = (number: string) => { const i = number.lastIndexOf('-'); return i > 0 ? number.slice(0, i).toUpperCase() : ''; };
/** Numéro court imprimé en grand : « T-245 » (lettre de l'appareil, sans zéros). */
export const shortNumber = (number: string) => {
  const i = number.lastIndexOf('-');
  const n = Number(number.slice(i + 1));
  if (i < 0 || !Number.isFinite(n)) return number;
  const p = prefixOf(number);
  return p ? `${p}-${n}` : String(n);
};
