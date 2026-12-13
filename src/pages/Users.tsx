// Utilisateurs, rôles et permissions, importation de comptes.
import { useMemo, useState } from 'react';
import { roleOf, useCurrentUser, type Role, type User } from '../lib/auth';
import { get, useTable } from '../lib/db';
import { frDateTime } from '../lib/format';
import { analyse, importRows, readTable, templateCsv, templateXlsx, type Created, type ImportRow } from '../lib/importUsers';
import { idsOf } from '../lib/userMergePlan';
import { effectivePermissions, perm, SUPERADMIN_ROLE, DEFAULT_ROLES } from '../lib/permissions';
import { toCsv } from '../lib/csv';
import { actorOf, canAssignRole, canEditRole, canManageUser, canSetPassword, createRole, createUser, deleteRole, setUserPassword, setUserActive, setUserPermissions, updateRole, updateUser, type Actor } from '../lib/users';
import { useCompany } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Badge, Card, download, Notice, PasswordInput, Select, Sheet, TextInput, toast, useAction } from '../ui/kit';
import { PermGrid } from '../ui/permGrid';
import { openJournal } from './Journal';

type Tab = 'users' | 'roles' | 'import';

export function UsersPage() {
  const me = useCurrentUser()!;
  useTable('roles');
  const actor = actorOf(me);
  const [tab, setTab] = useState<Tab>((sessionStorage.getItem('usersTab') as Tab) || 'users');
  const go = (t: Tab) => { setTab(t); sessionStorage.setItem('usersTab', t); };
  const tabs: { key: Tab; label: string; icon: string; show: boolean }[] = [
    { key: 'users', label: 'Utilisateurs', icon: 'user', show: true },
    { key: 'roles', label: 'Rôles et permissions', icon: 'shield', show: true },
    { key: 'import', label: 'Importer', icon: 'upload', show: actor.perms.has(perm('users', 'add')) },
  ];
  return (
    <div className="page">
      <header className="page-head"><h1>Utilisateurs</h1></header>
      <nav className="tabs" role="tablist">
        {tabs.filter((t) => t.show).map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => go(t.key)}><Icon name={t.icon} size={18} /> {t.label}</button>)}
      </nav>
      {tab === 'users' && <UsersTab actor={actor} me={me} />}
      {tab === 'roles' && <RolesTab actor={actor} me={me} />}
      {tab === 'import' && actor.perms.has(perm('users', 'add')) && <ImportTab actor={actor} />}
    </div>
  );
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('');

function lastLogin(userId: string, logins: any[]) {
  const ids = idsOf(get<User>('users', userId) ?? { id: userId });
  const l = logins.filter((x) => ids.includes(x.userId) && x.ok).sort((a, b) => b.at.localeCompare(a.at))[0];
  return l ? frDateTime(l.at) : 'jamais';
}

// ---------- Liste ----------
function UsersTab({ actor, me }: { actor: Actor; me: User }) {
  const users = useTable<User>('users');
  const roles = useTable<Role>('roles');
  const logins = useTable('logins');
  const [q, setQ] = useState('');
  const [roleF, setRoleF] = useState('');
  const [status, setStatus] = useState<'active' | 'all' | 'off'>('active');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<{ who: User; password: string; title: string } | null>(null);

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return users
      .filter((u) => !u.mergedInto)   // fiche en double fusionnée : cachée, son historique est rattaché au compte gardé
      .filter((u) => (status === 'all' ? true : status === 'active' ? u.active : !u.active))
      .filter((u) => !roleF || u.roleId === roleF)
      .filter((u) => !n || u.fullName.toLowerCase().includes(n) || u.username.includes(n))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.fullName.localeCompare(b.fullName, 'fr'));
  }, [users, q, roleF, status]);

  const exportCsv = () => {
    const rows = users.filter((u) => !u.mergedInto).map((u) => [u.fullName, u.username, roleOf(u)?.name ?? '', u.email ?? '', u.active ? 'Actif' : 'Désactivé', lastLogin(u.id, logins)]);
    download(toCsv([['Nom complet', "Nom d'utilisateur", 'Rôle', 'E-mail', 'Statut', 'Dernière connexion'], ...rows]), 'utilisateurs-resto1.csv');
  };

  return (
    <>
      <div className="toolbar">
        <TextInput label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom ou identifiant" />
        <Select label="Rôle" value={roleF} onChange={(e) => setRoleF(e.target.value)} options={[{ value: '', label: 'Tous les rôles' }, ...roles.map((r) => ({ value: r.id, label: r.name }))]} />
        <Select label="Statut" value={status} onChange={(e) => setStatus(e.target.value as any)} options={[{ value: 'active', label: 'Actifs' }, { value: 'off', label: 'Désactivés' }, { value: 'all', label: 'Tous' }]} />
      </div>
      <div className="row-wrap">
        {actor.perms.has(perm('users', 'add')) && <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="user" /> Ajouter un utilisateur</button>}
        {actor.perms.has(perm('users', 'export')) && <button className="btn btn-ghost" onClick={exportCsv}><Icon name="download" /> Exporter (CSV)</button>}
      </div>
      <div className="list" data-testid="user-list">
        {list.length === 0 && <div className="empty">Aucun utilisateur ne correspond.</div>}
        {list.map((u) => (
          <button key={u.id} className={`list-item ${u.active ? '' : 'off'}`} onClick={() => setOpen(u.id)}>
            <span className="avatar">{initials(u.fullName)}</span>
            <span className="li-main">
              <span className="li-title">{u.fullName}{u.id === me.id ? ' (vous)' : ''}</span>
              <span className="li-sub">{u.username} · {roleOf(u)?.name ?? 'Rôle inconnu'}</span>
            </span>
            <span className="li-side">
              {u.active ? <Badge kind="ok">Actif</Badge> : <Badge kind="err">Désactivé</Badge>}
              {u.mustChangePassword && u.active && <Badge kind="warn">Mot de passe provisoire</Badge>}
            </span>
          </button>
        ))}
      </div>
      {adding && <AddUser actor={actor} onClose={() => setAdding(false)} onCreated={(u, p) => { setAdding(false); setSecret({ who: u, password: p, title: 'Compte créé' }); }} />}
      {open && get<User>('users', open) && <UserSheet user={get<User>('users', open)!} actor={actor} lastLogin={lastLogin(open, logins)} onClose={() => setOpen(null)} onPassword={(u, p) => setSecret({ who: u, password: p, title: 'Mot de passe réinitialisé' })} />}
      {secret && <PasswordSheet {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}

function roleOptions(actor: Actor, roles: Role[], current?: string) {
  return roles.map((r) => ({ value: r.id, label: r.name + (canAssignRole(actor, r) ? '' : ' (non autorisé)'), disabled: !canAssignRole(actor, r) && r.id !== current }));
}

function AddUser({ actor, onClose, onCreated }: { actor: Actor; onClose: () => void; onCreated: (u: User, password: string) => void }) {
  const roles = useTable<Role>('roles');
  const first = roles.find((r) => r.id === 'role-vendeur' && canAssignRole(actor, r)) ?? roles.find((r) => canAssignRole(actor, r));
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [roleId, setRoleId] = useState(first?.id ?? '');
  const [email, setEmail] = useState('');
  const a = useAction();
  return (
    <Sheet title="Ajouter un utilisateur" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await createUser({ fullName, username, roleId, email }); onCreated(r.user, r.password); }); }}>
        <TextInput label="Nom complet" value={fullName} onChange={(e) => setFullName(e.target.value)} required autoFocus />
        <TextInput label="Nom d'utilisateur" value={username} onChange={(e) => setUsername(e.target.value)} required autoCapitalize="off" autoCorrect="off" hint="Pour se connecter. Lettres sans accent, chiffres, point ou tiret." />
        <Select label="Rôle" value={roleId} onChange={(e) => setRoleId(e.target.value)} options={roleOptions(actor, roles)} />
        <TextInput label="E-mail (facultatif)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} hint="Servira à réinitialiser le mot de passe par e-mail quand le cloud sera relié (phase 9)." />
        <Notice>Un mot de passe provisoire sera créé. La personne devra le changer à sa première connexion.</Notice>
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Créer le compte</button></div>
      </form>
    </Sheet>
  );
}

function PasswordSheet({ who, password, title, onClose }: { who: User; password: string; title: string; onClose: () => void }) {
  const c = useCompany();
  const print = () => {
    const w = window.open('', '_blank', 'width=420,height=520');
    if (!w) return;
    w.document.write(`<html><head><title>Accès RESTO-1</title></head><body style="font-family:sans-serif;padding:24px"><h2>${c.name}</h2><p>Accès à RESTO-1 pour <b>${who.fullName}</b></p><p>Nom d'utilisateur : <b>${who.username}</b><br>Mot de passe provisoire : <b style="font-family:monospace;font-size:1.3em">${password}</b></p><p>Vous devrez choisir votre propre mot de passe à la première connexion.</p></body></html>`);
    w.document.close(); w.focus(); w.print();
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <p>Donnez ces informations à <b>{who.fullName}</b>. Le mot de passe provisoire ne sera plus affiché.</p>
      <dl className="kv"><dt>Nom d'utilisateur</dt><dd>{who.username}</dd></dl>
      <div className="secret" data-testid="temp-password">{password}</div>
      <div className="row-wrap">
        <button className="btn btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(`${who.username} / ${password}`); toast('Copié'); } catch { /* */ } }}>Copier</button>
        <button className="btn btn-ghost" onClick={print}><Icon name="printer" /> Imprimer</button>
        <button className="btn btn-primary" onClick={onClose}>Terminé</button>
      </div>
    </Sheet>
  );
}

// ---------- Fiche d'un utilisateur ----------
/** Mot de passe d'un autre utilisateur : donné par l'Administrateur ou le Super Administrateur seulement. */
function PasswordCard({ user, actor, onPassword }: { user: User; actor: Actor; onPassword: (u: User, p: string) => void }) {
  const actorRole = get<User>('users', actor.id)?.roleId ?? '';
  const err = canSetPassword(actor, actorRole, user);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'temp' | 'typed'>('temp');
  const [pwd, setPwd] = useState('');
  const [mustChange, setMustChange] = useState(true);
  const a = useAction();
  return (
    <Card title="Mot de passe" icon="key">
      {err ? <p className="muted" data-testid="password-forbidden">{err}</p> : !open ? (
        <>
          <p className="muted">Donnez un nouveau mot de passe à {user.fullName}. Le compte est aussi débloqué et son code PIN effacé, sur tous les appareils.</p>
          <div><button className="btn btn-ghost" data-testid="change-password" onClick={() => setOpen(true)}><Icon name="key" /> Changer le mot de passe</button></div>
        </>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
          const p = await setUserPassword(user.id, { password: mode === 'typed' ? pwd : undefined, mustChange });
          setOpen(false); setPwd('');
          if (mode === 'temp') onPassword(user, p); else toast('Mot de passe changé');
        }); }}>
          <div className="segmented" role="radiogroup" aria-label="Type de mot de passe">
            <button type="button" role="radio" aria-checked={mode === 'temp'} className={mode === 'temp' ? 'on' : ''} onClick={() => { setMode('temp'); setMustChange(true); }}>Mot de passe provisoire</button>
            <button type="button" role="radio" aria-checked={mode === 'typed'} className={mode === 'typed' ? 'on' : ''} onClick={() => setMode('typed')}>Je le saisis</button>
          </div>
          {mode === 'temp'
            ? <p className="field-hint">Un mot de passe facile à dicter est créé et affiché une seule fois.</p>
            : <PasswordInput label="Nouveau mot de passe" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" hint="Au moins 8 caractères, lettres et chiffres, sans le nom d'utilisateur." />}
          <label className="check"><input type="checkbox" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} /> {user.fullName.split(' ')[0]} devra le changer à la prochaine connexion</label>
          {a.error && <Notice kind="error">{a.error}</Notice>}
          <div className="row-end">
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Annuler</button>
            <button className="btn btn-primary" disabled={a.busy}><Icon name="key" /> Changer le mot de passe</button>
          </div>
        </form>
      )}
    </Card>
  );
}

function UserSheet({ user, actor, lastLogin, onClose, onPassword }: { user: User; actor: Actor; lastLogin: string; onClose: () => void; onPassword: (u: User, p: string) => void }) {
  const roles = useTable<Role>('roles');
  const role = roles.find((r) => r.id === user.roleId);
  const editErr = canManageUser(actor, user, 'edit');
  const rightsErr = canManageUser(actor, user, 'rights');
  const [fullName, setFullName] = useState(user.fullName);
  const [email, setEmail] = useState(user.email ?? '');
  const [roleId, setRoleId] = useState(user.roleId);
  const [rights, setRights] = useState(() => effectivePermissions(role?.permissions, user.extraPermissions, user.removedPermissions));
  const [showRights, setShowRights] = useState(false);
  const a = useAction();
  const baseline = new Set(roles.find((r) => r.id === roleId)?.permissions ?? []);
  const isSuper = user.roleId === SUPERADMIN_ROLE;
  const overrides = (user.extraPermissions?.length ?? 0) + (user.removedPermissions?.length ?? 0);

  return (
    <Sheet title={user.fullName} onClose={onClose} wide={showRights}>
      <div className="row-wrap">
        {user.active ? <Badge kind="ok">Actif</Badge> : <Badge kind="err">Désactivé</Badge>}
        <Badge kind="brand">{role?.name ?? 'Rôle inconnu'}</Badge>
        {overrides > 0 && <Badge kind="warn">{overrides} droit(s) propre(s)</Badge>}
        <span className="muted small">Dernière connexion : {lastLogin} · <button type="button" className="link" data-testid="user-logins" onClick={() => openJournal({ tab: 'logins', who: user.id })}>Voir l’historique de ses connexions</button></span>
      </div>
      {editErr && <Notice>{editErr}</Notice>}
      <fieldset className="plain stack" disabled={!!editErr}>
        <TextInput label="Nom complet" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        <TextInput label="Nom d'utilisateur" value={user.username} disabled hint="Ne se modifie pas (il sert à retrouver l'historique)." />
        <TextInput label="E-mail (facultatif)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Select label="Rôle" value={roleId} onChange={(e) => { setRoleId(e.target.value); const r = roles.find((x) => x.id === e.target.value); setRights(new Set(r?.permissions ?? [])); }} disabled={!!rightsErr} options={roleOptions(actor, roles, user.roleId)} hint={rightsErr ?? undefined} />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end">
          <button className="btn btn-primary" disabled={a.busy} onClick={() => a.run(async () => { await updateUser(user.id, { fullName, email, ...(roleId !== user.roleId ? { roleId } : {}) }); toast('Compte enregistré'); })}>Enregistrer</button>
        </div>
      </fieldset>

      {!isSuper && !rightsErr && roleId === user.roleId && (
        <Card title="Droits de cette personne" icon="shield">
          <p className="muted">Par défaut, ceux du rôle « {role?.name} ». Vous pouvez en ajouter ou en retirer pour cette personne seulement ; les cases modifiées sont surlignées.</p>
          {showRights ? (
            <>
              <PermGrid value={rights} onChange={setRights} baseline={baseline} canToggle={(p) => actor.perms.has(p)} />
              <div className="row-end">
                <button className="btn btn-ghost" onClick={() => setRights(new Set(baseline))}>Revenir aux droits du rôle</button>
                <button className="btn btn-primary" disabled={a.busy} onClick={() => a.run(async () => { await setUserPermissions(user.id, rights); toast('Droits enregistrés'); })}>Enregistrer les droits</button>
              </div>
            </>
          ) : <div><button className="btn btn-ghost" onClick={() => setShowRights(true)}>Ajuster les droits</button></div>}
        </Card>
      )}

      {actor.id !== user.id && <PasswordCard user={user} actor={actor} onPassword={onPassword} />}

      {!editErr && (
        <Card title="Accès" icon="lock">
          <div className="row-wrap">
            {actor.id !== user.id && (user.active
              ? <button className="btn btn-ghost danger" disabled={a.busy} onClick={() => a.run(async () => { await setUserActive(user.id, false); toast('Compte désactivé'); })}><Icon name="lock" /> Désactiver le compte</button>
              : <button className="btn btn-ghost" disabled={a.busy} onClick={() => a.run(async () => { await setUserActive(user.id, true); toast('Compte réactivé'); })}><Icon name="check" /> Réactiver le compte</button>)}
            {actor.id === user.id && <p className="muted">Pour votre propre mot de passe, allez dans « Mon compte ».</p>}
          </div>
          <p className="field-hint">Un compte désactivé ne peut plus se connecter ; son historique est conservé. Aucun compte n'est jamais effacé.</p>
        </Card>
      )}
    </Sheet>
  );
}

// ---------- Rôles ----------
function RolesTab({ actor, me }: { actor: Actor; me: User }) {
  const roles = useTable<Role>('roles');
  const users = useTable<User>('users');
  const [sel, setSel] = useState(roles.find((r) => r.id !== SUPERADMIN_ROLE)?.id ?? roles[0]?.id);
  const [adding, setAdding] = useState(false);
  const role = roles.find((r) => r.id === sel) ?? roles[0];
  return (
    <div className="grid-roles">
      <div className="stack">
        <div className="list">
          {roles.map((r) => (
            <button key={r.id} className="list-item" aria-current={r.id === role?.id} onClick={() => setSel(r.id)} style={r.id === role?.id ? { background: 'var(--brand-soft)' } : undefined}>
              <span className="li-main"><span className="li-title">{r.name}</span><span className="li-sub">{users.filter((u) => u.roleId === r.id && u.active).length} compte(s) actif(s)</span></span>
              {r.locked && <Icon name="lock" />}
            </button>
          ))}
        </div>
        {actor.perms.has(perm('users', 'add')) && <button className="btn btn-ghost" onClick={() => setAdding(true)}>Nouveau rôle</button>}
        <Notice kind="info"><span className="small" data-testid="roles-help"><strong>Droits de départ :</strong> Versements, Apports du propriétaire, Rapports, Résultat par menu, Paramètres (sauvegardes, restauration, remise à zéro, imprimantes partagées), Utilisateurs et Rôles, export Excel complet et charges du mois sont réservés à l’Administrateur et au Super Administrateur. La Gérante voit le bénéfice du jour ; les Vendeurs et Serveurs ne le voient pas. Vous pouvez modifier ces droits ici.<br /><strong>À savoir :</strong> ces restrictions cachent les écrans et bloquent leur adresse, mais les données restent enregistrées sur chaque appareil synchronisé. Elles ne remplacent pas la confiance dans les personnes qui utilisent l’appareil.</span></Notice>
      </div>
      {role && <RoleEditor key={role.id + (role.updatedAt ?? '')} role={role} actor={actor} me={me} onDeleted={() => setSel(roles[1]?.id)} />}
      {adding && <NewRole actor={actor} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setSel(id); }} />}
    </div>
  );
}

function RoleEditor({ role, actor, me, onDeleted }: { role: Role; actor: Actor; me: User; onDeleted: () => void }) {
  const err = canEditRole(actor, role, me.roleId);
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description);
  const [perms, setPerms] = useState(new Set(role.permissions));
  const a = useAction();
  const custom = !DEFAULT_ROLES.some((r) => r.id === role.id);
  const dirty = name !== role.name || description !== role.description || perms.size !== role.permissions.length || role.permissions.some((p) => !perms.has(p));
  return (
    <Card title={role.name} icon="shield">
      {err ? <Notice>{err}</Notice> : <p className="muted">Cochez ce que ce rôle peut faire. Vous ne pouvez cocher que des droits que vous avez vous-même.</p>}
      <fieldset className="plain stack" disabled={!!err}>
        <div className="grid2 tight">
          <TextInput label="Nom du rôle" value={name} onChange={(e) => setName(e.target.value)} />
          <TextInput label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </fieldset>
      <PermGrid value={perms} onChange={err ? undefined : setPerms} canToggle={(p) => !err && actor.perms.has(p)} />
      {a.error && <Notice kind="error">{a.error}</Notice>}
      {!err && (
        <div className="row-end">
          {custom && actor.perms.has(perm('users', 'delete')) && <button className="btn btn-ghost danger" disabled={a.busy} onClick={() => a.run(async () => { await deleteRole(role.id); toast('Rôle supprimé'); onDeleted(); })}><Icon name="trash" /> Supprimer le rôle</button>}
          <button className="btn btn-ghost" disabled={!dirty} onClick={() => { setName(role.name); setDescription(role.description); setPerms(new Set(role.permissions)); }}>Annuler</button>
          <button className="btn btn-primary" disabled={!dirty || a.busy} onClick={() => a.run(async () => { await updateRole(role.id, { name, description, permissions: [...perms] }); toast('Rôle enregistré'); })}>Enregistrer le rôle</button>
        </div>
      )}
    </Card>
  );
}

function NewRole({ actor, onClose, onCreated }: { actor: Actor; onClose: () => void; onCreated: (id: string) => void }) {
  const roles = useTable<Role>('roles');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [copy, setCopy] = useState('role-vendeur');
  const a = useAction();
  void actor;
  return (
    <Sheet title="Nouveau rôle" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await createRole(name, description, copy || undefined); toast('Rôle créé'); onCreated(r.id); }); }}>
        <TextInput label="Nom du rôle" value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder="Ex. : Caissière du soir" />
        <TextInput label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <Select label="Partir des droits de" value={copy} onChange={(e) => setCopy(e.target.value)} options={[{ value: '', label: 'Aucun droit' }, ...roles.filter((r) => r.id !== SUPERADMIN_ROLE).map((r) => ({ value: r.id, label: r.name }))]} />
        {a.error && <Notice kind="error">{a.error}</Notice>}
        <div className="row-end"><button type="button" className="btn btn-ghost" onClick={onClose}>Annuler</button><button className="btn btn-primary" disabled={a.busy}>Créer le rôle</button></div>
      </form>
    </Sheet>
  );
}

// ---------- Importation ----------
function ImportTab({ actor }: { actor: Actor }) {
  const roles = useTable<Role>('roles');
  const users = useTable<User>('users');
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [done, setDone] = useState<Created[] | null>(null);
  const a = useAction();
  const good = rows?.filter((r) => !r.error) ?? [];
  const bad = rows?.filter((r) => r.error) ?? [];

  const onFile = (f: File) => a.run(async () => {
    setDone(null); setFileName(f.name);
    const res = analyse(await readTable(f), roles, users, actor);
    if (res.error) { setRows(null); throw new Error(res.error); }
    if (!res.rows.length) { setRows(null); throw new Error('Aucune ligne à importer dans ce fichier.'); }
    setRows(res.rows);
  });

  if (done) {
    return (
      <Card title={`${done.length} compte(s) créé(s)`} icon="check" actions={<>
        <button className="btn btn-ghost" onClick={() => download(toCsv([['Nom complet', "Nom d'utilisateur", 'Rôle', 'Mot de passe provisoire'], ...done.map((d) => [d.fullName, d.username, d.role, d.password])]), 'acces-provisoires-resto1.csv')}><Icon name="download" /> Télécharger la liste</button>
        <button className="btn btn-ghost" onClick={() => window.print()}><Icon name="printer" /> Imprimer</button>
        <button className="btn btn-primary" onClick={() => { setDone(null); setRows(null); }}>Terminé</button>
      </>}>
        <Notice kind="warn">Mots de passe provisoires affichés une seule fois : imprimez ou téléchargez la liste maintenant, puis remettez à chacun ses accès. Chacun devra choisir son mot de passe à la première connexion.</Notice>
        <div className="table-wrap"><table className="t" data-testid="import-done">
          <thead><tr><th>Nom</th><th>Nom d'utilisateur</th><th>Rôle</th><th>Mot de passe provisoire</th></tr></thead>
          <tbody>{done.map((d) => <tr key={d.username}><td>{d.fullName}</td><td>{d.username}</td><td>{d.role}</td><td style={{ fontFamily: 'monospace', fontWeight: 700 }}>{d.password}</td></tr>)}</tbody>
        </table></div>
      </Card>
    );
  }

  return (
    <div className="stack">
      <Card title="1. Télécharger le modèle" icon="download">
        <p className="muted">Remplissez une ligne par personne : nom complet, nom d'utilisateur, rôle, et si vous voulez un e-mail et un mot de passe provisoire.</p>
        <div className="row-wrap">
          <button className="btn btn-ghost" onClick={async () => download(await templateXlsx(roles, actor), 'modele-utilisateurs-resto1.xlsx')}><Icon name="download" /> Modèle Excel</button>
          <button className="btn btn-ghost" onClick={() => download(templateCsv(roles, actor), 'modele-utilisateurs-resto1.csv')}><Icon name="download" /> Modèle CSV</button>
        </div>
      </Card>
      <Card title="2. Choisir le fichier rempli" icon="upload">
        <label className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>
          <Icon name="upload" /> Choisir un fichier (.xlsx ou .csv)
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
        </label>
        {a.error && <Notice kind="error">{a.error}</Notice>}
      </Card>
      {rows && (
        <Card title={`3. Vérifier « ${fileName} »`} icon="check">
          <div className="row-wrap"><Badge kind="ok">{good.length} prête(s)</Badge>{bad.length > 0 && <Badge kind="err">{bad.length} à corriger</Badge>}</div>
          <div className="table-wrap"><table className="t" data-testid="import-preview">
            <thead><tr><th>Ligne</th><th>Nom</th><th>Nom d'utilisateur</th><th>Rôle</th><th>État</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.line} className={r.error ? 'bad' : ''}><td>{r.line}</td><td>{r.fullName}</td><td>{r.username}</td><td>{r.roleName}</td><td>{r.error ?? 'Prête'}</td></tr>)}</tbody>
          </table></div>
          {bad.length > 0 && <Notice kind="warn">Les lignes en rouge seront ignorées. Corrigez-les dans le fichier puis choisissez-le à nouveau, ou importez seulement les lignes prêtes.</Notice>}
          <div className="row-end">
            <button className="btn btn-ghost" onClick={() => setRows(null)}>Annuler</button>
            <button className="btn btn-primary" disabled={!good.length || a.busy} onClick={() => a.run(async () => { setDone(await importRows(rows)); setRows(null); toast('Importation terminée'); })}>Créer {good.length} compte(s)</button>
          </div>
        </Card>
      )}
    </div>
  );
}
