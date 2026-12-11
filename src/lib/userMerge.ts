// Applique la fusion des comptes en double : rien n'est supprimé, la fiche en trop est désactivée,
// renvoie vers le compte gardé (historique, ventes et journal restent rattachés à la même personne).
import { all, get, getMeta, save, setMeta } from './db';
import type { LoginLog, User } from './auth';
import { planUserMerge, type MergeUser } from './userMergePlan';

let running = false;
export async function mergeDuplicateUsers(): Promise<number> {
  if (running) return 0;
  running = true;
  try {
    const users = all<User>('users') as unknown as (User & MergeUser)[];
    const steps = planUserMerge(users, all<LoginLog>('logins'));
    for (const s of steps) {
      const keeper = get<User & MergeUser>('users', s.keeper)!;
      const mergedIds = [...new Set([...(keeper.mergedIds ?? []), ...s.merged])].filter((x) => x !== keeper.id).sort();
      await save('users', { id: keeper.id, active: true, mergedInto: null, username: s.username, mergedFrom: null, mergedIds });
      for (const id of s.merged) {
        const u = get<User & MergeUser>('users', id)!;
        await save('users', { id, active: false, mergedInto: keeper.id, mergedFrom: s.username, username: `${s.username}~${id.replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase()}`, mergedIds: [] });
        // Les fiches qui pointaient vers celle-ci suivent le compte gardé.
        for (const o of all<User & MergeUser>('users')) if (o.mergedInto === id) await save('users', { id: o.id, mergedInto: keeper.id });
        // Entrée de journal à identifiant fixe : écrite une seule fois même si plusieurs appareils fusionnent.
        await save('audit', { id: `fusion-${keeper.id}-${id}`, at: new Date().toISOString(), userId: keeper.id, userName: keeper.fullName, action: 'user.merge', level: 'high', review: 'todo', device: getMeta('deviceId', ''),
          details: `Compte « ${s.username} » en double fusionné : la fiche « ${u.fullName} » (créée le ${(u.createdAt ?? '').slice(0, 10)}) est rattachée à « ${keeper.fullName} », dont le mot de passe et le code de secours sont gardés. Historique conservé.` });
      }
    }
    // Sur cet appareil : la session et le code PIN de la fiche fusionnée passent au compte gardé.
    if (steps.length) {
      const users2 = all<User & MergeUser>('users');
      const target = (id: string) => { let u = users2.find((x) => x.id === id); for (let i = 0; u?.mergedInto && i < 5; i++) u = users2.find((x) => x.id === u!.mergedInto); return u?.id ?? id; };
      const sess = getMeta<{ userId: string; since: string } | null>('session', null);
      if (sess && target(sess.userId) !== sess.userId) await setMeta('session', { ...sess, userId: target(sess.userId) });
      const pins = { ...getMeta<Record<string, string>>('pins', {}) };
      let moved = false;
      for (const id of Object.keys(pins)) { const t = target(id); if (t !== id) { if (!pins[t]) pins[t] = pins[id]; delete pins[id]; moved = true; } }
      if (moved) await setMeta('pins', pins);
    }
    return steps.length;
  } finally { running = false; }
}
