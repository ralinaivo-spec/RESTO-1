// Montants et dates. Tous les montants sont des nombres ENTIERS d'Ariary (jamais de virgule flottante).

/** Groupe les chiffres par milliers avec une espace insécable fine : 1250000 → « 1 250 000 ». */
export function groupDigits(n: number): string {
  const neg = n < 0;
  const s = String(Math.abs(Math.round(n)));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ' ';
    out += s[i];
  }
  return (neg ? '−' : '') + out;
}

/** Montant avec la devise : 100000 → « 100 000 Ar ». */
export function money(n: number, currency = 'Ar'): string {
  return `${groupDigits(n)} ${currency}`;
}

/** Montant total = quantité × prix unitaire, arrondi à l'Ariary (la quantité peut avoir des décimales : 5,5 kg). */
export function lineTotal(qty: number, unitPrice: number): number {
  // Arrondi sur des centièmes de quantité pour éviter les erreurs de virgule flottante (0,1 × 3 = 0,30000000000000004).
  const q100 = Math.round(qty * 100);
  return Math.round((q100 * Math.round(unitPrice)) / 100);
}

/** Lit un nombre saisi à la française : « 5,5 », « 20 000 », « 20.000 » (séparateur de milliers). */
export function parseNumber(input: string): number | null {
  const t = input.replace(/[\s  ]/g, '').replace(/Ar$/i, '');
  if (!t) return null;
  let norm = t;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) norm = t.replace(/\./g, '');
  else norm = t.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(norm)) return null;
  return Number(norm);
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Date locale AAAA-MM-JJ (jamais en UTC : à Madagascar, minuit UTC = 3 h du matin). */
export function ymd(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function frDate(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
export function frDateTime(iso: string): string {
  const d = new Date(iso);
  return `${frDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
