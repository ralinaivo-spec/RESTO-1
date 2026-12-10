// Grille des droits : une ligne par module, une colonne par action (consulter, ajouter, modifier, supprimer,
// valider, imprimer, exporter), plus quelques droits particuliers. Les cases que l'on ne peut pas changer sont grisées.
import { ACTIONS, MODULES, SPECIAL, perm } from '../lib/permissions';

export function PermGrid({ value, onChange, canToggle, baseline }: {
  value: Set<string>;
  onChange?: (next: Set<string>) => void;
  canToggle: (p: string) => boolean;
  /** Droits du rôle : les cases différentes sont surlignées (droits propres à la personne). */
  baseline?: Set<string>;
}) {
  const toggle = (p: string, on: boolean) => {
    if (!onChange) return;
    const n = new Set(value);
    if (on) n.add(p); else n.delete(p);
    onChange(n);
  };
  const toggleRow = (m: string) => {
    const keys = ACTIONS.map((a) => `${m}.${a.key}`).filter(canToggle);
    const allOn = keys.every((k) => value.has(k));
    const n = new Set(value);
    keys.forEach((k) => (allOn ? n.delete(k) : n.add(k)));
    onChange?.(n);
  };
  return (
    <div className="stack">
      <div className="table-wrap">
        <table className="t perm-grid">
          <thead>
            <tr><th>Module</th>{ACTIONS.map((a) => <th key={a.key} className="c">{a.label}</th>)}</tr>
          </thead>
          <tbody>
            {MODULES.map((m) => (
              <tr key={m.key}>
                <td className="mod">{onChange ? <button type="button" className="link inline" onClick={() => toggleRow(m.key)} title="Tout cocher ou tout décocher">{m.label}</button> : m.label}</td>
                {ACTIONS.map((a) => {
                  const p = perm(m.key, a.key);
                  const diff = baseline && baseline.has(p) !== value.has(p);
                  return (
                    <td key={a.key} className={`c ${diff ? 'diff' : ''}`}>
                      <input type="checkbox" aria-label={`${m.label} : ${a.label}`} checked={value.has(p)} disabled={!onChange || !canToggle(p)} onChange={(e) => toggle(p, e.target.checked)} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {SPECIAL.map((s) => (
          <label key={s.key} className={`check ${baseline && baseline.has(s.key) !== value.has(s.key) ? 'diff' : ''}`}>
            <input type="checkbox" checked={value.has(s.key)} disabled={!onChange || !canToggle(s.key)} onChange={(e) => toggle(s.key, e.target.checked)} /> {s.label}
          </label>
        ))}
      </div>
    </div>
  );
}
