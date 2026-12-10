// Importation de plusieurs comptes depuis un fichier CSV ou Excel : lecture, vérification ligne par ligne, création.
import { all } from './db';
import { audit, normUsername, type Role, type User } from './auth';
import { parseCsv, toCsv } from './csv';
import { normHeader, readXlsx, writeXlsx, type Cell } from './xlsx';
import { canAssignRole, createUser, validateNewUser, type Actor } from './users';

export const IMPORT_COLUMNS = [
  { key: 'fullName', header: 'Nom complet', aliases: ['nom complet', 'nom', 'nom et prenom', 'nom prenom', 'prenom et nom'] },
  { key: 'username', header: "Nom d'utilisateur", aliases: ['nom d utilisateur', 'identifiant', 'utilisateur', 'login', 'username'] },
  { key: 'role', header: 'Rôle', aliases: ['role', 'fonction', 'poste'] },
  { key: 'email', header: 'E-mail (facultatif)', aliases: ['e mail', 'email', 'mail', 'e mail facultatif', 'adresse e mail'] },
  { key: 'password', header: 'Mot de passe provisoire (facultatif)', aliases: ['mot de passe', 'mot de passe provisoire', 'mot de passe provisoire facultatif', 'password'] },
] as const;
type Key = (typeof IMPORT_COLUMNS)[number]['key'];

export interface ImportRow { line: number; fullName: string; username: string; roleName: string; roleId?: string; email?: string; password?: string; error?: string }

/** Lit le fichier (xlsx ou csv) et renvoie les lignes brutes. */
export async function readTable(file: File): Promise<Cell[][]> {
  if (/\.xlsx$/i.test(file.name) || file.type.includes('spreadsheetml')) {
    const sheets = await readXlsx(await file.arrayBuffer());
    const sheet = sheets.find((s) => s.rows.some((r) => r.some((c) => /utilisateur|identifiant/.test(normHeader(c))))) ?? sheets[0];
    return sheet?.rows ?? [];
  }
  if (/\.xls$/i.test(file.name)) throw new Error('Ancien format Excel (.xls) : dans Excel, faites « Enregistrer sous » au format .xlsx ou .csv.');
  return parseCsv(await file.text());
}

const roleMatch = (name: string, roles: Role[]) => {
  const n = normHeader(name);
  return roles.find((r) => normHeader(r.name) === n) ?? (n.length >= 4 ? roles.find((r) => normHeader(r.name).split(' ')[0] === n.split(' ')[0]) : undefined);
};

/** Reconnaît les colonnes par leur titre, puis vérifie chaque ligne. */
export function analyse(rows: Cell[][], roles: Role[], existing: Pick<User, 'username'>[], actor: Actor): { rows: ImportRow[]; error?: string } {
  const isUserHeader = (c: Cell) => (IMPORT_COLUMNS[1].aliases as readonly string[]).includes(normHeader(c));
  const headerIdx = rows.findIndex((r) => r.some(isUserHeader));
  if (headerIdx < 0) return { rows: [], error: "Colonne « Nom d'utilisateur » introuvable. Utilisez le modèle à télécharger." };
  const head = rows[headerIdx].map(normHeader);
  const col = {} as Record<Key, number>;
  for (const c of IMPORT_COLUMNS) col[c.key] = head.findIndex((h) => (c.aliases as readonly string[]).includes(h));
  if (col.fullName < 0 || col.role < 0) return { rows: [], error: 'Colonnes « Nom complet » et « Rôle » obligatoires. Utilisez le modèle à télécharger.' };
  const val = (r: Cell[], k: Key) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
  const seen = new Set<string>();
  const out: ImportRow[] = [];
  rows.slice(headerIdx + 1).forEach((r, i) => {
    if (!r.some((c) => String(c ?? '').trim())) return;
    const row: ImportRow = {
      line: headerIdx + i + 2, fullName: val(r, 'fullName'), username: normUsername(val(r, 'username')), roleName: val(r, 'role'),
      email: val(r, 'email') || undefined, password: val(r, 'password') || undefined,
    };
    const role = row.roleName ? roleMatch(row.roleName, roles) : undefined;
    row.roleId = role?.id;
    const pwdWeak = row.password && (row.password.length < 8 || !/[a-z]/i.test(row.password) || !/\d/.test(row.password));
    row.error =
      validateNewUser({ fullName: row.fullName, username: row.username, roleId: row.roleId ?? '', email: row.email }, existing) ??
      (seen.has(row.username) ? `« ${row.username} » apparaît deux fois dans le fichier.` : null) ??
      (!row.roleName ? 'Rôle manquant.' : !role ? `Rôle « ${row.roleName} » inconnu.` : !canAssignRole(actor, role) ? `Vous ne pouvez pas donner le rôle « ${role.name} ».` : null) ??
      (pwdWeak ? 'Mot de passe provisoire trop faible (8 caractères, lettres et chiffres).' : null) ??
      undefined;
    seen.add(row.username);
    out.push(row);
  });
  return { rows: out };
}

export interface Created { fullName: string; username: string; role: string; password: string }
export async function importRows(rows: ImportRow[]): Promise<Created[]> {
  const done: Created[] = [];
  const roles = all<Role>('roles');
  for (const r of rows.filter((x) => !x.error)) {
    const { password } = await createUser({ fullName: r.fullName, username: r.username, roleId: r.roleId!, email: r.email, password: r.password }, { silent: true });
    done.push({ fullName: r.fullName, username: r.username, role: roles.find((x) => x.id === r.roleId)?.name ?? '', password });
  }
  if (done.length) await audit('user.import', `Importation de ${done.length} compte(s) : ${done.map((d) => d.username).join(', ')}`, 'high');
  return done;
}

/** Modèle Excel : feuille à remplir + liste des rôles + explications. */
export async function templateXlsx(roles: Role[], actor: Actor): Promise<Blob> {
  const names = roles.filter((r) => canAssignRole(actor, r)).map((r) => r.name);
  const pick = (re: RegExp) => names.find((n) => re.test(n)) ?? names[0] ?? '';
  return writeXlsx([
    {
      name: 'Utilisateurs',
      columns: IMPORT_COLUMNS.map((c, i) => ({ header: c.header, width: [26, 20, 28, 28, 32][i], input: true })),
      rows: [['Soa Rasoa', 'soa', pick(/vendeu/i), '', ''], ['Fara Rabe', 'fara', pick(/g.rante/i), '', '']],
      lists: [{ col: 2, rows: 500, formula: `'Rôles'!$A$2:$A$${names.length + 1}` }],
    },
    { name: 'Rôles', columns: [{ header: 'Rôles disponibles', width: 34 }], rows: names.map((n) => [n]) },
    { name: 'Explications', columns: [], rows: [], notes: [
      '#Importer des comptes dans RESTO-1',
      'Une ligne par personne. Remplacez les deux exemples.',
      "Nom d'utilisateur : lettres sans accent, chiffres, point ou tiret, sans espace. Il doit être unique.",
      'Rôle : choisissez dans la liste (voir la feuille « Rôles »).',
      "Mot de passe provisoire : laissez vide pour qu'il soit créé automatiquement. Chacun devra le changer à sa première connexion.",
    ] },
  ]);
}
export function templateCsv(roles: Role[], actor: Actor): string {
  const names = roles.filter((r) => canAssignRole(actor, r)).map((r) => r.name);
  return toCsv([IMPORT_COLUMNS.map((c) => c.header), ['Soa Rasoa', 'soa', names.find((n) => /vendeu/i.test(n)) ?? '', '', '']]);
}
