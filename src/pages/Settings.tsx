// Paramètres de l'entreprise : identité, apparence, ticket et impression, sécurité.
import { useEffect, useState } from 'react';
import { audit, useCan } from '../lib/auth';
import { setMeta, useMeta } from '../lib/db';
import { perm } from '../lib/permissions';
import { BRAND_SWATCHES, DEFAULT_TICKET, isHex, saveCompany, shrinkImage, useCompany, type Company, type ThemeMode } from '../lib/settings';
import { Icon } from '../ui/icons';
import { Card, Notice, Segmented, TextInput, Toggle, toast, useAction } from '../ui/kit';
import { saleTicketDoc } from '../lib/print';
import { PrintDialog, TicketView } from '../ui/print';
import { PrintersTab } from './Printers';
import { CloudTab } from './Cloud';
import { InstallButton } from '../ui/installBanner';

const SAMPLE_SALE = {
  number: 'C1-000001', at: new Date().toISOString(), sellerName: 'Vendeuse', total: 12000, cashGiven: 15000,
  lines: [{ name: 'Henakisoa', qty: 2, unitPrice: 4000, total: 8000 }, { name: 'Nem', qty: 4, unitPrice: 500, total: 2000 }, { name: 'Jus naturel', qty: 1, unitPrice: 2000, total: 2000 }],
};

type Tab = 'company' | 'look' | 'ticket' | 'printers' | 'sync' | 'security';
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'company', label: 'Entreprise', icon: 'store' },
  { key: 'sync', label: 'Synchronisation', icon: 'cloud' },
  { key: 'look', label: 'Apparence', icon: 'palette' },
  { key: 'ticket', label: 'Ticket et impression', icon: 'receipt' },
  { key: 'printers', label: 'Imprimantes', icon: 'printer' },
  { key: 'security', label: 'Sécurité', icon: 'shield' },
];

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
  const [tab, setTab] = useState<Tab>((sessionStorage.getItem('settingsTab') as Tab) || 'company');
  const can = useCan();
  const editable = can(perm('company', 'edit'));
  const d = useDraft();
  const a = useAction();
  const go = (t: Tab) => { setTab(t); sessionStorage.setItem('settingsTab', t); };

  const saveAll = () => a.run(async () => {
    if (!d.draft.name.trim()) throw new Error('Le nom du restaurant est obligatoire.');
    if (!isHex(d.draft.brandColor)) throw new Error('Couleur invalide.');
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
        {!editable && <Notice>Consultation seulement : vous n'avez pas le droit de modifier ces paramètres.</Notice>}
      </header>
      <nav className="tabs" role="tablist">
        {TABS.map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''} onClick={() => go(t.key)}><Icon name={t.icon} size={18} /> {t.label}</button>)}
      </nav>

      <fieldset disabled={!editable} className="plain">
        {tab === 'company' && <CompanyTab d={d} />}
        {tab === 'look' && <LookTab d={d} />}
        {tab === 'ticket' && <TicketTab d={d} />}
        {tab === 'security' && <SecurityTab d={d} />}
      </fieldset>
      {tab === 'printers' && <PrintersTab />}
      {tab === 'sync' && <CloudTab />}

      {editable && tab !== 'printers' && tab !== 'sync' ? (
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

function LookTab({ d }: { d: D }) {
  const theme = useMeta<ThemeMode>('theme', 'auto');
  const c = d.draft;
  return (
    <div className="grid2">
      <Card title="Thème de cet appareil" icon="sun">
        <p className="muted">Chaque appareil garde son propre choix (par exemple : sombre sur la caisse du soir).</p>
        <Segmented label="Thème" value={theme} onChange={(v) => setMeta('theme', v)} options={[
          { value: 'light', label: 'Clair', icon: 'sun' }, { value: 'dark', label: 'Sombre', icon: 'moon' }, { value: 'auto', label: 'Automatique', icon: 'auto' },
        ]} />
        <p className="field-hint">Automatique : suit le réglage clair / sombre du téléphone ou de l'ordinateur.</p>
      </Card>
      <Card title="Couleur principale" icon="palette">
        <p className="muted">Commune à tous les appareils : boutons, menus, en-têtes.</p>
        <div className="swatches" role="radiogroup" aria-label="Couleur principale">
          {BRAND_SWATCHES.map((s) => (
            <button key={s.hex} type="button" role="radio" aria-checked={c.brandColor.toLowerCase() === s.hex.toLowerCase()} className="swatch" style={{ background: s.hex }} title={s.name} aria-label={s.name} onClick={() => d.set({ brandColor: s.hex })}>
              {c.brandColor.toLowerCase() === s.hex.toLowerCase() && <Icon name="check" />}
            </button>
          ))}
          <label className="swatch swatch-custom" title="Autre couleur">
            <input type="color" value={isHex(c.brandColor) ? c.brandColor : '#B5402A'} onChange={(e) => d.set({ brandColor: e.target.value })} aria-label="Autre couleur" />
          </label>
        </div>
        <div className="preview-brand" style={{ ['--p' as any]: c.brandColor }}>
          <span className="preview-btn">Bouton</span> <span className="muted">Aperçu avant d'enregistrer</span>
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
