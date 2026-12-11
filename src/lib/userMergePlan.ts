// Doublons de comptes (même identifiant, sans tenir compte des majuscules) : arrive quand deux appareils
// ont chacun fait leur « premier lancement » avant d'être reliés au même cloud, puis ont été synchronisés.
// Calcul pur et déterministe : tous les appareils choisissent le même compte à garder avec les mêmes données.
export interface MergeUser { id: string; username: string; active: boolean; deleted?: boolean; createdAt?: string; passwordChangedAt?: string; mergedInto?: string | null; mergedFrom?: string | null; mergedIds?: string[] }
export interface MergeLogin { userId?: string; ok: boolean; at: string }
export interface MergeStep { keeper: string; merged: string[]; username: string; restoreKeeper: boolean }

export const baseUsername = (u: MergeUser) => (u.mergedFrom ?? u.username).trim().toLowerCase();

/** Compte « réellement utilisé » : dernière connexion réussie, puis dernier changement de mot de passe, puis le plus ancien. */
export function planUserMerge(users: MergeUser[], logins: MergeLogin[]): MergeStep[] {
  const last = new Map<string, string>();
  for (const l of logins) if (l.ok && l.userId && (last.get(l.userId) ?? '') < l.at) last.set(l.userId, l.at);
  const groups = new Map<string, MergeUser[]>();
  for (const u of users) {
    if (u.deleted || (!u.active && !u.mergedInto)) continue;            // un compte désactivé volontairement n'est pas touché
    const k = baseUsername(u);
    groups.set(k, [...(groups.get(k) ?? []), u]);
  }
  const steps: MergeStep[] = [];
  for (const [username, g] of groups) {
    if (g.length === 1 && !g[0].mergedInto && g[0].active && g[0].username === username) continue;
    // Fiches « libres » : celles qui ne renvoient pas vers une autre fiche du groupe. En cas de boucle, on recalcule sur toutes.
    const free = g.filter((u) => !u.mergedInto || !g.some((x) => x.id === u.mergedInto));
    const pool = free.length ? free : g;
    const score = (u: MergeUser) => [last.get(u.id) ?? '', u.passwordChangedAt ?? ''];
    const keeper = [...pool].sort((a, b) => {
      const [la, pa] = score(a), [lb, pb] = score(b);
      return lb.localeCompare(la) || pb.localeCompare(pa) || (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id);
    })[0];
    const others = g.filter((u) => u !== keeper);
    const restoreKeeper = !!keeper.mergedInto || !keeper.active || keeper.username !== username;
    const done = !restoreKeeper && others.every((u) => u.mergedInto === keeper.id && !u.active && keeper.mergedIds?.includes(u.id));
    if (done) continue;
    const ids = new Set(g.map((u) => u.id));
    ids.delete(keeper.id);
    steps.push({ keeper: keeper.id, merged: [...ids].sort(), username, restoreKeeper });
  }
  return steps;
}

/** Tous les identifiants internes d'une même personne (fiches fusionnées comprises). */
export const idsOf = (u?: { id: string; mergedIds?: string[] }) => (u ? [u.id, ...(u.mergedIds ?? [])] : []);
