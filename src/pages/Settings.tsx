// Paramètres : Société, Apparence, Imprimantes, Cloud et synchronisation, Sauvegardes, Outils, Système (comme TSENA-1).
import { fmtWa, waNumber } from '../lib/dayReport';
import { useEffect, useState } from 'react';
import { audit, useCan } from '../lib/auth';
import { setMeta, useMeta } from '../lib/db';
import { perm } from '../lib/permissions';
import { DEFAULT_TICKET, saveCompany, shrinkImage, useCompany, type Company, type ThemeMode } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Card, Notice, Segmented, TextInput, Toggle, toast, useAction } from '../ui/kit';
import { saleTicketDoc } from '../lib/print';
import { PrintDialog, TicketView } from '../ui/print';
import { PrintersTab } from './Printers';
import { CloudTab } from './Cloud';
import { InstallButton } from '../ui/installBanner';
import { BackupPage, ResetCard } from './Backup';
import { navigate, useRoute } from '../ui/nav';
import { checkForUpdate } from '../lib/install';
import { countsOf, countsText } from '../lib/backup';
import { frDateTime } from '../lib/format';
import { checkData, type CheckResult } from '../lib/dataCheck';
import { exportAllXlsx } from '../lib/exportAll';
import { downloadBlob } from '../lib/xlsx';

const SAMPLE_SALE = {
  number: 'C1-000001', at: new Date().toISOString(), sellerName: 'Vendeuse', total: 12000, cashGiven: 15000,
  lines: [{ name: 'Henakisoa', qty: 2, unitPrice: 4000, total: 8000 }, { name: 'Nem', qty: 4, unitPrice: 500, total: 2000 }, { name: 'Jus naturel', qty: 1, unitPrice: 2000, total: 2000 }],
};

// Mêmes onglets que TSENA-1 (Société, Apparence, Imprimantes, Cloud et synchronisation, Sauvegardes, Outils, Système),
// sans les réglages propres à TSENA-1 (zones de livraison, horaires, boosts).
type Tab = 'societe' | 'apparence' | 'imprimantes' | 'cloud' | 'sauvegarde' | 'outils' | 'systeme';
const TABS: { key: Tab; label: string; icon: string; perm: string }[] = [
  { key: 'societe', label: 'Société', icon: 'store', perm: perm('company', 'view') },
  { key: 'apparence', label: 'Apparence', icon: 'palette', perm: '' },
  { key: 'imprimantes', label: 'Imprimantes', icon: 'printer', perm: perm('company', 'view') },
  { key: 'cloud', label: 'Cloud et synchronisation', icon: 'cloud', perm: perm('sync', 'view') },
  { key: 'sauvegarde', label: 'Sauvegardes', icon: 'shield', perm: perm('backup', 'view') },
  { key: 'outils', label: 'Outils', icon: 'tools', perm: perm('backup', 'view') },
  { key: 'systeme', label: 'Système', icon: 'settings', perm: perm('company', 'view') },
];
/** Anciens noms d'onglets (liens enregistrés avant la 1.3.3). */
const OLD: Record<string, Tab> = { company: 'societe', look: 'apparence', ticket: 'imprimantes', printers: 'imprimantes', sync: 'cloud', security: 'systeme' };
/** Ouvre Paramètres sur un onglet : #/parametres/<onglet>, comme TSENA-1. */
export const settingsPath = (t: Tab) => '/parametres/' + t;

/** Brouillon local du formulaire : rien n'est enregistré avant « Enregistrer ». */
function useDraft() {
  const saved = useCompany();
  const [draft, setDraft] = useState<Company>(saved);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setDraft(saved); }, [saved, dirty]);
  const set = (patch: Partial<Company>) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true); };
  const setTicket = (patch: Partial<Company['ticket']>) => { setDraft((d) => ({ ...d, ticket: { ...d.ticket, ...patch } })); setDirty(true); };
  const reset = () => { setDraft(saved); setDirty(false); };
  return { saved, draft, dirty, set, setTicket, reset, setDirty };
}

export function SettingsPage() {
  const route = useRoute();
  const can = useCan();
  const tabs = TABS.filter((t) => !t.perm || can(t.perm));
  const asked = route.split('/')[2]?.split('?')[0] ?? '';
  const old = sessionStorage.getItem('settingsTab');
  const key = (OLD[asked] ?? asked) || (old ? OLD[old] ?? old : '');
  const tab = (tabs.find((t) => t.key === key) ?? tabs[0]).key;
  useEffect(() => { if (old) sessionStorage.removeItem('settingsTab'); }, [old]);
  const editable = can(perm('company', 'edit'));
  const d = useDraft();
  const a = useAction();
  const go = (t: Tab) => navigate(settingsPath(t));
  const draftTab = tab === 'societe' || tab === 'imprimantes' || tab === 'systeme';

  const saveAll = () => a.run(async () => {
    if (!d.draft.name.trim()) throw new Error('Le nom du restaurant est obligatoire.');
    const { id, createdAt, updatedAt, _f, _v, _by, _dev, ...rest } = d.draft as any;
    await saveCompany(rest);
    await audit('company.edit', 'Modification des paramètres de l’entreprise', 'medium');
    d.setDirty(false);
    toast('Paramètres enregistrés');
  });

  return (
    <div className="page">
      <header className="page-head">
        <div className="row-between"><h1>Paramètres</h1><InstallButton /></div>
        {!editable && draftTab && <Notice>Consultation seulement : vous n'avez pas le droit de modifier ces paramètres.</Notice>}
      </header>
      <nav className="tabs" role="tablist" data-testid="settings-tabs">
        {tabs.map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => go(t.key)}><Icon name={t.icon} size={18} /> {t.label}</button>)}
      </nav>

      <fieldset disabled={!editable} className="plain">
        {tab === 'societe' && <CompanyTab d={d} />}
        {tab === 'imprimantes' && <TicketTab d={d} />}
        {tab === 'systeme' && <SecurityTab d={d} />}
      </fieldset>
      {tab === 'apparence' && <LookTab />}
      {tab === 'imprimantes' && <div className="mt"><PrintersTab /></div>}
      {tab === 'cloud' && <CloudTab />}
      {tab === 'sauvegarde' && <BackupPage embedded />}
      {tab === 'outils' && <ToolsTab />}
      {tab === 'systeme' && <SystemTab />}

      {editable && draftTab ? (
        <div className={`savebar ${d.dirty ? 'show' : ''}`}>
          {a.error && <span className="field-error">{a.error}</span>}
          <span className="muted">{d.dirty ? 'Modifications non enregistrées' : 'Tout est enregistré'}</span>
          <button className="btn btn-ghost" disabled={!d.dirty} onClick={d.reset}>Annuler</button>
          <button className="btn btn-primary" disabled={!d.dirty || a.busy} onClick={saveAll}>Enregistrer</button>
        </div>
      ) : null}
    </div>
  );
}

type D = ReturnType<typeof useDraft>;

function CompanyTab({ d }: { d: D }) {
  const c = d.draft;
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="grid2">
      <Card title="Identité" icon="store">
        <div className="stack">
          <TextInput label="Nom du restaurant" value={c.name} onChange={(e) => d.set({ name: e.target.value })} required />
          <div className="field">
            <label>Logo</label>
            <div className="logo-pick">
              {c.logo ? <img src={c.logo} alt="Logo" className="logo-thumb" /> : <div className="logo-thumb logo-empty"><Icon name="plate" size={28} /></div>}
              <label className="btn btn-ghost">
                <Icon name="upload" /> {c.logo ? 'Changer' : 'Choisir une image'}
                <input type="file" accept="image/*" hidden onChange={async (e) => {
                  const f = e.target.files?.[0]; e.target.value = '';
                  if (!f) return;
                  try { setErr(null); d.set({ logo: await shrinkImage(f) }); } catch (x: any) { setErr(x.message); }
                }} />
              </label>
              {c.logo && <button type="button" className="btn btn-ghost" onClick={() => d.set({ logo: undefined })}><Icon name="trash" /> Retirer</button>}
            </div>
            {err ? <div className="field-error">{err}</div> : <div className="field-hint">Image réduite automatiquement. Un logo carré ou rond rend mieux.</div>}
          </div>
        </div>
      </Card>
      <Card title="Coordonnées" icon="phone">
        <div className="stack">
          <TextInput label="Adresse" value={c.address ?? ''} onChange={(e) => d.set({ address: e.target.value })} placeholder="Ex. : Lot II A 12, Analakely, Antananarivo" />
          <TextInput label="Téléphone" value={c.phone ?? ''} onChange={(e) => d.set({ phone: e.target.value })} inputMode="tel" placeholder="034 00 000 00" />
          <TextInput label="WhatsApp du patron (rapport du soir)" data-testid="boss-whatsapp" value={c.bossWhatsapp ?? ''} onChange={(e) => d.set({ bossWhatsapp: e.target.value })} inputMode="tel" placeholder="034 12 345 67"
            hint={c.bossWhatsapp ? (waNumber(c.bossWhatsapp) ? `Le rapport du jour sera proposé vers ${fmtWa(waNumber(c.bossWhatsapp)!)} après chaque clôture de caisse.` : 'Numéro incomplet : ex. 034 12 345 67, ou +33 6 12 34 56 78 à l’étranger.') : 'Après chaque clôture de caisse, le rapport du jour est proposé à ce numéro WhatsApp.'} />
          <TextInput label="E-mail (facultatif)" value={c.email ?? ''} onChange={(e) => d.set({ email: e.target.value })} type="email" />
          <div className="grid2 tight">
            <TextInput label="NIF (facultatif)" value={c.nif ?? ''} onChange={(e) => d.set({ nif: e.target.value })} />
            <TextInput label="STAT (facultatif)" value={c.stat ?? ''} onChange={(e) => d.set({ stat: e.target.value })} />
          </div>
          <TextInput label="Devise" value={c.currency} onChange={(e) => d.set({ currency: e.target.value })} maxLength={6} hint="Symbole affiché après les montants. Ariary : Ar." />
        </div>
      </Card>
    </div>
  );
}

function LookTab() {
  const theme = useMeta<ThemeMode>('theme', 'auto');
  return (
    <div className="grid2">
      <Card title="Thème de cet appareil" icon="sun">
        <p className="muted">Chaque appareil garde son propre choix (par exemple : sombre sur la caisse du soir).</p>
        <Segmented label="Thème" value={theme} onChange={(v) => setMeta('theme', v)} options={[
          { value: 'light', label: 'Clair', icon: 'sun' }, { value: 'dark', label: 'Sombre', icon: 'moon' }, { value: 'auto', label: 'Automatique', icon: 'auto' },
        ]} />
        <p className="field-hint">Automatique : suit le réglage clair / sombre du téléphone ou de l'ordinateur.</p>
      </Card>
      <Card title="Couleur de RESTO-1" icon="palette">
        <p className="muted">Le bordeaux de l’écran d’entrée est la couleur de RESTO-1 sur tous les appareils : menu, boutons, en-têtes.</p>
        <div className="preview-brand" data-testid="brand-fixed" style={{ ['--p' as any]: '#8E1B2B' }}>
          <span className="preview-btn">Bordeaux RESTO-1</span>
        </div>
      </Card>
    </div>
  );
}

function TicketTab({ d }: { d: D }) {
  const c = d.draft, t = c.ticket;
  return (
    <div className="grid2">
      <Card title="Ticket de caisse" icon="receipt">
        <div className="stack">
          <Segmented label="Largeur du papier" value={t.paper} onChange={(v) => d.setTicket({ paper: v })} options={[{ value: 58, label: '58 mm' }, { value: 80, label: '80 mm' }]} />
          <Toggle label="Afficher le logo" checked={t.showLogo} onChange={(v) => d.setTicket({ showLogo: v })} hint={c.logo ? undefined : 'Ajoutez d’abord un logo dans « Entreprise ».'} />
          <Toggle label="Afficher le nom du vendeur" checked={t.showSeller} onChange={(v) => d.setTicket({ showSeller: v })} />
          <TextInput label="Ligne sous le nom (facultatif)" value={t.header} onChange={(e) => d.setTicket({ header: e.target.value })} placeholder="Ex. : Cuisine malgache · Ouvert 7j/7" />
          <TextInput label="Message de remerciement" value={t.footer} onChange={(e) => d.setTicket({ footer: e.target.value })} />
          <TextInput label="Nombre d'exemplaires" type="number" min={1} max={5} value={t.copies} onChange={(e) => d.setTicket({ copies: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} />
          <button type="button" className="link" onClick={() => d.setTicket(DEFAULT_TICKET)}>Revenir aux réglages d'origine</button>
        </div>
      </Card>
      <TicketSample c={c} />
    </div>
  );
}

function TicketSample({ c }: { c: Company }) {
  const [open, setOpen] = useState(false);
  const doc = saleTicketDoc(SAMPLE_SALE, c);
  return (
    <Card title="Aperçu" icon="printer" actions={<button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}><Icon name="printer" /> Imprimer un ticket d'essai</button>}>
      <TicketView doc={doc} paper={c.ticket.paper === 58 ? '58' : '80'} />
      <p className="field-hint">Imprimez sur une imprimante à tickets Bluetooth ou USB (onglet « Imprimantes »), ou par la fenêtre d’impression de l’appareil.</p>
      {open && <PrintDialog docs={[{ key: 't', label: 'Ticket', build: () => saleTicketDoc(SAMPLE_SALE, c) }]} onClose={() => setOpen(false)} />}
    </Card>
  );
}

function SecurityTab({ d }: { d: D }) {
  const c = d.draft;
  return (
    <div className="grid2">
      <Card title="Verrouillage automatique" icon="lock">
        <p className="muted">Après ce délai sans utilisation, l'écran se verrouille et demande le mot de passe.</p>
        <Segmented label="Délai d'inactivité" value={c.autoLockMinutes} onChange={(v) => d.set({ autoLockMinutes: v })} options={[
          { value: 5, label: '5 min' }, { value: 15, label: '15 min' }, { value: 30, label: '30 min' }, { value: 60, label: '1 h' }, { value: 0, label: 'Jamais' },
        ]} />
        {c.autoLockMinutes === 0 && <Notice kind="warn">Déconseillé : n'importe qui pourrait utiliser une session restée ouverte.</Notice>}
      </Card>
      <Card title="Mots de passe" icon="key">
        <ul className="bullets">
          <li>8 caractères au moins, avec des lettres et des chiffres.</li>
          <li>Après 5 essais manqués, le compte est bloqué 5 minutes sur l'appareil.</li>
          <li>Chaque connexion, réussie ou non, est notée dans le journal des connexions.</li>
        </ul>
      </Card>
    </div>
  );
}

/** Outils : ce que contient cet appareil et la place utilisée (repris de TSENA-1). */
function ToolsTab() {
  const counts = countsOf();
  const [store, setStore] = useState<{ used: number; quota: number; persisted: boolean } | null>(null);
  const a = useAction();
  const load = async () => {
    const e = await navigator.storage?.estimate?.().catch(() => undefined);
    const persisted = (await navigator.storage?.persisted?.().catch(() => false)) ?? false;
    setStore({ used: e?.usage ?? 0, quota: e?.quota ?? 0, persisted });
  };
  useEffect(() => { void load(); }, []);
  const mb = (n: number) => (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo';
  return (
    <div className="grid2" data-testid="tools-tab">
      <DataCheckCard />
      <ExportCard />
      <Card title="Données sur cet appareil" icon="phone">
        <p className="small">{countsText(counts)}.</p>
        {store && <p className="small muted">Place utilisée : {mb(store.used)}{store.quota ? ` sur ${mb(store.quota)} disponibles` : ''}.</p>}
        {store && (store.persisted
          ? <Notice kind="ok">Stockage protégé : le navigateur ne videra pas ces données de lui-même.</Notice>
          : <div className="stack-s">
              <Notice kind="warn">Stockage non protégé : si l’appareil manque de place, le navigateur pourrait effacer des données. Installez l’application ou demandez la protection.</Notice>
              <div><button className="btn btn-ghost" disabled={a.busy} onClick={() => a.run(async () => {
                const ok = await navigator.storage?.persist?.().catch(() => false);
                await load();
                toast(ok ? 'Stockage protégé' : 'Le navigateur a refusé : installez l’application puis réessayez');
              })}><Icon name="shield" /> Protéger les données de cet appareil</button></div>
            </div>)}
      </Card>
    </div>
  );
}

/** Système : version installée, recherche de mise à jour, remises à zéro (Super Administrateur). */
function SystemTab() {
  const a = useAction();
  return (
    <div className="stack mt" data-testid="system-tab">
      <Card title="Version" icon="info">
        <p className="small">RESTO-1 version <b data-testid="app-version">{__APP_VERSION__}</b>, construite le {frDateTime(__BUILD_DATE__)}.</p>
        <div><button className="btn btn-ghost" disabled={a.busy} onClick={() => a.run(async () => {
          if (!navigator.onLine) throw new Error('Pas d’Internet : la recherche se fera au retour de la connexion.');
          toast(await checkForUpdate() ? 'Nouvelle version trouvée : elle s’installe toute seule' : 'Vous avez la dernière version');
        })}><Icon name="refresh" /> Chercher une mise à jour</button></div>
        {a.error && <Notice kind="warn">{a.error}</Notice>}
      </Card>
      <ResetCard />
    </div>
  );
}

/** Vérifier les données (comme TSENA-1) : cherche les incohérences, rien n'est modifié. */
function DataCheckCard() {
  const [r, setR] = useState<CheckResult | null>(null);
  const a = useAction();
  return (
    <Card title="Vérifier les données" icon="check">
      <p className="small muted">Recalcule chaque vente à partir de ses lignes et cherche les incohérences (numéro en double, montant négatif, dépense sans catégorie…). Rien n’est modifié.</p>
      <div><button className="btn btn-ghost" disabled={a.busy} onClick={() => a.run(async () => setR(await checkData()))}><Icon name="check" /> Vérifier maintenant</button></div>
      {r && (
        <div data-testid="check-result" className="stack-s">
          {r.issues.length === 0
            ? <Notice kind="ok">Tout est cohérent : {r.checked} fiche(s) vérifiée(s).{r.pending ? ` ${r.pending} modification(s) attendent encore l’envoi au cloud.` : ''}</Notice>
            : <>
                <Notice kind="warn">{r.issues.length} point(s) à regarder sur {r.checked} fiche(s) vérifiée(s).</Notice>
                <ul className="small plain stack-sm">{r.issues.slice(0, 30).map((x, i) => <li key={i}><b>{x.what}</b> : {x.detail}</li>)}</ul>
              </>}
        </div>
      )}
    </Card>
  );
}

/** Export Excel complet (comme TSENA-1) : une feuille par type de données. */
function ExportCard() {
  const can = useCan();
  const a = useAction();
  if (!can(perm('reports', 'export')) && !can(perm('backup', 'export'))) return null;
  return (
    <Card title="Exporter toutes les données en Excel" icon="download">
      <p className="small muted">Un classeur avec une feuille par type de données (ventes et leurs lignes, dépenses et recettes, versements, caisse, menus, catégories, utilisateurs), pour vos archives ou votre comptable. Les mots de passe et les photos ne sont pas exportés.</p>
      <div><button className="btn btn-ghost" disabled={a.busy} data-testid="export-all" onClick={() => a.run(async () => {
        const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
        downloadBlob(await exportAllXlsx(), `RESTO-1-donnees-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`);
        await audit('data.export', 'Export Excel complet des données', 'medium');
        toast('Classeur Excel téléchargé');
      })}><Icon name="download" /> Télécharger le classeur Excel</button></div>
      {a.error && <Notice kind="error">{a.error}</Notice>}
    </Card>
  );
}
