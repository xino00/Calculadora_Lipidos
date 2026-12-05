import type { InputProps } from './RiskAssessment';
import type { RiskResult } from '../clinical/types';
import { validLdl, type TargetResult } from '../clinical/targets';
import { treatmentThreshold } from '../clinical/thresholds';
import { treatmentOptions, treatmentPlan } from '../clinical/medications';
import { DRUG_GROUPS, DRUGS_REVIEWED, drugSource, type DrugGroup, type DrugGroupId } from '../clinical/drugs';
import { Check, Chips, Icon, Notice, NumberField, Source } from './ui';
import { BA_OPTION, EZE_OPTION, PCSK9_OPTIONS, STATIN_OPTIONS, type NoteChoices, type RxOption } from '../clinical/note';
import { CRCL_MIN, CRCL_MAX, TAR_REVIEW_STATINS, rxBlockReason } from '../clinical/safety';
import type { ClinicalInput } from '../clinical/types';

export function RosuvastatinClearanceField({ data, update }: InputProps) {
  return <NumberField label="Aclaramiento de creatinina para rosuvastatina" unit="mL/min"
    value={data.creatinineClearance} onChange={creatinineClearance => update({ creatinineClearance })}
    min={CRCL_MIN} max={CRCL_MAX}
    hint="Introduce el aclaramiento verificado, no el FGe en mL/min/1,73 m². Sin ese dato, la dosis de rosuvastatina queda pendiente." />;
}

export function TreatmentInputs({ data: d, update }: InputProps) {
  return <section className="card">
    <div className="section-heading"><div className="icon-box"><Icon name="layers"/></div><div><h2>Tratamiento y tolerancia</h2><p>Datos necesarios antes de valorar opciones.</p></div></div>
    <div className="field-grid treatment-fields">
      <div className="field"><label htmlFor="tolerance">Tolerancia a estatinas</label><select id="tolerance" value={d.tolerance} onChange={e => update({ tolerance: e.target.value as typeof d.tolerance })}><option value="full">Toleradas / sin intolerancia conocida</option><option value="partial">Intolerancia parcial</option><option value="none">Intolerancia completa confirmada</option></select></div>
      {d.onTreatment && <div className="field"><label htmlFor="therapy">Pauta actual</label><select id="therapy" value={d.therapy} onChange={e => update({ therapy: e.target.value as typeof d.therapy })}><option value="unknown">Por revisar</option><option value="statin">Estatina</option><option value="statin-eze">Estatina + ezetimiba</option><option value="statin-eze-pcsk9">Estatina + ezetimiba + alirocumab/evolocumab</option><option value="other">Otra pauta / combinación</option></select><small>Describe los grupos actuales; las dosis concretas se revisan con la medicación del paciente.</small></div>}
    </div>
    <h3 className="subheading">Antecedentes que matizan la pauta</h3>
    <Check label="Gota o hiperuricemia" detail="No bloquea ningún fármaco: añade la precaución de ficha técnica si se elige ácido bempedoico." checked={d.gout} onChange={gout => update({ gout })}/>
    <h3 className="subheading">Situaciones que requieren otra valoración</h3>
    <Check label="Embarazo" checked={d.pregnancy} onChange={pregnancy => update({ pregnancy })}/>
    <Check label="Lactancia" checked={d.lactation} onChange={lactation => update({ lactation })}/>
    <Check label="Hepatopatía activa" checked={d.activeLiver} onChange={activeLiver => update({ activeLiver })}/>
    <Check label="En tratamiento con diálisis" checked={d.dialysis} onChange={dialysis => update({ dialysis })}/>
    {d.tolerance === 'none' && d.onTreatment && ['statin', 'statin-eze', 'statin-eze-pcsk9'].includes(d.therapy) && <Notice tone="warning">La pauta marcada incluye estatina y la tolerancia indica intolerancia completa. Revisa estos datos antes de decidir.</Notice>}
  </section>;
}

type Pick = { choices: NoteChoices; onChange: (patch: Partial<NoteChoices>) => void; data?: ClinicalInput };
/* The concrete prescriptions for one catalogue entry, and how picking one writes into the note choices. */
function rxFor(id: DrugGroupId, name: string, { choices: c, onChange, data }: Pick): { options: readonly RxOption[]; value: string | null; onPick: (v: string | null) => void; blockedReason?: (id: string) => string | null } {
  if (id === 'eze') return { options: [EZE_OPTION], value: c.eze ? EZE_OPTION.id : null, onPick: v => onChange({ eze: !!v }) };
  if (id === 'ba') return { options: [BA_OPTION], value: c.ba ? BA_OPTION.id : null, onPick: v => onChange({ ba: !!v }) };
  if (id === 'pcsk9') return { options: PCSK9_OPTIONS.filter(o => o.drug === name), value: c.pcsk9, onPick: pcsk9 => onChange({ pcsk9 }) };
  return { options: STATIN_OPTIONS.filter(o => o.group === id && o.drug === name), value: c.statin, onPick: statin => onChange({ statin }), blockedReason: data ? (optionId => rxBlockReason(optionId, data, c)) : undefined };
}

/** Explicit, case-local review rather than inferring uncollected interactions or previous doses. */
export function RxVerifications({ choices, onChange, data, showRosuvastatin = true, showSimvastatin = true }: Pick & { showRosuvastatin?: boolean; showSimvastatin?: boolean }) {
  if (!data || data.tolerance === 'none') return null;
  return <>
    {showRosuvastatin && data.hiv && (choices.action !== 'keep' || !data.onTreatment)
      && <label className="field">
        <span>Compatibilidad con TAR comprobada para esta dosis</span>
        <select value={choices.tarVerifiedStatin ?? ''} onChange={e => {
          const id = TAR_REVIEW_STATINS.find(candidate => candidate === e.currentTarget.value);
          onChange({ tarVerifiedStatin: id ?? null });
        }}>
          <option value="">Pendiente de revisar el TAR</option>
          {TAR_REVIEW_STATINS.map(id => {
            const option = STATIN_OPTIONS.find(o => o.id === id);
            return option ? <option value={id} key={id}>{option.drug} {option.dose}</option> : null;
          })}
        </select>
        <small>Selecciona una dosis solo si has comprobado la pauta antirretroviral. La verificación no se aplica a otras dosis.</small>
      </label>}
    {showRosuvastatin && data.onTreatment && <Check label="Verificación para rosuvastatina 40 mg"
      detail="Confirmo hipercolesterolemia grave y alto riesgo, 20 mg insuficientes, ausencia de contraindicaciones (incluidos origen asiático y fibratos) e interacciones (p. ej., ciclosporina), y seguimiento especializado."
      checked={!!choices.rosuvastatin40Verified} onChange={rosuvastatin40Verified => onChange({ rosuvastatin40Verified })}/>}
    {showSimvastatin && data.onTreatment && choices.ba && <Check label="Excepción verificada: simvastatina 40 mg con bempedoico"
      detail="Confirmo hipercolesterolemia grave y riesgo cardiovascular elevado, objetivo no alcanzado con dosis menores y balance beneficio-riesgo favorable."
      checked={!!choices.simvastatin40BempedoicVerified} onChange={simvastatin40BempedoicVerified => onChange({ simvastatin40BempedoicVerified })}/>}
  </>;
}

export function DrugOptions({ groups, pick }: { groups: readonly DrugGroupId[]; pick?: Pick }) {
  return <div className="drug-options">
    {pick && <RxVerifications {...pick} showRosuvastatin={groups.includes('high')} showSimvastatin={groups.includes('moderate')}/>}
    {groups.map(id => {
    const group: DrugGroup = DRUG_GROUPS[id];
    return <section className="drug-option" data-group={id} key={id}>
      <h3>{group.name}</h3>
      <p className="caption">{group.description}</p>
      {group.options.map(option => <div className="drug-dose" key={option.name}>
        <p><strong>{option.name}</strong> · {option.dose}</p>
        <p className="caption">{option.route}{group.options.length > 1 ? ' · Alternativa: no combinar con las demás opciones de este grupo.' : ''}</p>
        {pick && <Chips {...rxFor(id, option.name, pick)}/>}
        {option.caution && <p className="drug-caution">{option.caution}</p>}
        <Source href={drugSource(option.sourceId).url}>{option.name} · ficha técnica, 4.2{option.caution ? '–4.5' : ''}</Source>
      </div>)}
      {group.sourceId && <Source href={drugSource(group.sourceId).url}>Intensidad por dosis · AHA/ACC, tabla 3</Source>}
    </section>;
  })}</div>;
}

/** part='plan': indication and therapeutic route (Resultado). part='catalogue': every drug and dose for reference (Pauta). */
export function TreatmentAlgorithm({ data: d, target, risk, part }: InputProps & { target: TargetResult | null; risk: RiskResult; part: 'plan' | 'catalogue' }) {
  const indication = treatmentThreshold(risk.category, d.baseline, d.secondary, { age: d.age, hiv: d.hiv, cardiotoxicity: d.cardiotoxicity, onTreatment: d.onTreatment });
  const plan = treatmentPlan(d, target, risk.category);
  const options = treatmentOptions(d, target, risk.category);
  if (part === 'catalogue') return plan.blocked ? null : <section className="card compact"><details><summary>Catálogo completo de fármacos y dosis <span>Referencia</span></summary><div className="details-body">
    <Notice>{options.educationalOnly ? 'Opciones de consulta: no se propone iniciar ni intensificar tratamiento a partir de esta lista.' : 'Son opciones orientativas de adultos, no una pauta elegida ni dosis de inicio automáticas. Ajustar a la tolerancia, función renal/hepática e interacciones; revisar la ficha técnica.'}</Notice>
    <DrugOptions groups={options.groups}/>
    <p className="caption">Catálogo farmacológico contrastado el {DRUGS_REVIEWED}. La clasificación de intensidad no cambia los criterios de indicación ESC/EAS.</p>
  </div></details></section>;
  return <>
    <section className="card">
      <div className="section-heading"><div className="icon-box"><Icon name="layers"/></div><div><h2>Ruta terapéutica</h2><p>Indicación según la guía. Combinación, fármaco y dosis se eligen en «Pauta».</p></div></div>
      {!plan.blocked && <div className={`indication ${indication.level}`}><span className="eyebrow">{!d.onTreatment ? '¿Cuándo iniciar?' : validLdl(d.baseline) ? 'Indicación según situación basal' : 'Paciente ya tratado'}</span><h3>{indication.title}</h3><p>{indication.detail}</p><span className="pill">{indication.strength}</span></div>}
      {d.tolerance === 'none' && d.onTreatment && ['statin', 'statin-eze', 'statin-eze-pcsk9'].includes(d.therapy) && <Notice tone="warning">La pauta marcada incluye estatina y la tolerancia indica intolerancia completa. Revisa estos datos antes de decidir.</Notice>}
      <h3 className="spaced">{plan.title}</h3>
      <ol className="plan-list">{plan.steps.map((step, n) => <li key={step}><span>{n + 1}</span><p>{step}</p></li>)}</ol>
      <Source>ESC/EAS 2025 · recomendaciones 1–3 y sección 4</Source>
      {!plan.blocked && !options.educationalOnly && <Notice>Tras iniciar o intensificar, comprobar perfil lipídico en <strong>4–6 semanas</strong> y reevaluar respuesta y tolerancia.</Notice>}
    </section>
  </>;
}
