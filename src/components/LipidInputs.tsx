import { format } from '../clinical/format';
import { REDUCTION_CUT, validLdl, type TargetResult } from '../clinical/targets';
import { formatForThreshold } from '../clinical/format';
import { observedResponse } from '../clinical/medications';
import type { InputProps } from './RiskAssessment';
import type { RiskResult } from '../clinical/types';
import { Check, Icon, Notice, NumberField, Source } from './ui';
export function LipidInputs({ data: d, update, risk }: InputProps & { risk: RiskResult }) {
  const scoreCalcActive = risk.scoreEligible && d.scoreMode === 'calc' && (!d.onTreatment || d.scorePretreatment);
  const nonHdl = scoreCalcActive && d.totalChol !== null && d.hdl !== null && Number.isFinite(d.totalChol) && Number.isFinite(d.hdl) && d.hdl < d.totalChol ? d.totalChol - d.hdl : null;
  const discordantLdl = validLdl(d.baseline) && nonHdl !== null && d.baseline > nonHdl;
  return <><section className="card"><div className="section-heading"><div className="icon-box"><Icon name="drop"/></div><div><h2>Perfil de LDL-c</h2><p>El basal y el actual responden a preguntas distintas.</p></div></div>
    <Check checked={d.onTreatment} onChange={onTreatment => update({ onTreatment, current: null, scorePretreatment: false, therapy: 'unknown' })} label="Actualmente recibe tratamiento hipolipemiante"/>
    <div className="field-grid spaced"><NumberField label="LDL-c basal sin tratamiento" value={d.baseline} onChange={baseline => update({ baseline })} unit="mg/dL" min={0.1} hint={d.onTreatment ? 'Dejar vacío si se desconoce; no se reconstruye.' : 'Se utiliza también como LDL actual.'}/>{d.onTreatment ? <NumberField label="LDL-c actual con tratamiento" value={d.current} onChange={current => update({ current })} unit="mg/dL" min={0.1} hint="Medido con la pauta actual."/> : <div className="linked-value"><span>LDL actual</span><strong>{format(d.baseline)} <small>mg/dL</small></strong><p>Coincide con el basal al no recibir tratamiento.</p></div>}</div>
    {d.onTreatment && risk.scoreEligible && <div className="inset"><Check checked={d.scorePretreatment} onChange={scorePretreatment => update({ scorePretreatment })}
      label={d.scoreMode === 'calc' ? 'Colesterol total y HDL-c del paso 1 previos al tratamiento' : 'SCORE2 del paso 1: resultado histórico previo al tratamiento'}
      detail="Necesario para calcular el riesgo con SCORE2: no se calcula con lípidos bajo tratamiento."/></div>}
    {validLdl(d.baseline) && d.baseline >= 190 && <Notice tone="warning">LDL basal ≥190 mg/dL implica al menos riesgo alto. Valorar hipercolesterolemia familiar y causas secundarias.</Notice>}
    {!(validLdl(d.baseline) && d.baseline >= 190) && d.onTreatment && validLdl(d.current) && d.current >= 190 && <Notice tone="warning">LDL actual ≥190 mg/dL bajo tratamiento implica basal ≥190 mg/dL (al menos riesgo alto). Revisar adherencia, hipercolesterolemia familiar y causas secundarias.</Notice>}
    {discordantLdl && <Notice tone="warning">Discordancia lipídica: el LDL-c basal ({format(d.baseline)} mg/dL) supera el colesterol no-HDL ({format(nonHdl)} mg/dL) calculado del paso 1. Si proceden de la misma extracción, revisa unidades, método analítico o interferencias; si son de fechas distintas, interprétalos por separado.</Notice>}
    {(() => { const warning = observedResponse(d)?.warning; return warning ? <Notice tone="warning">{warning}</Notice> : null; })()}
    {d.secondary && d.recurrentOrPolyvascular && <Check checked={d.consider40} onChange={consider40 => update({ consider40 })} label="Valorar objetivo <40 mg/dL" detail="Opción clase IIb para recurrencia con estatina máxima o enfermedad polivascular. No es el objetivo obligatorio de toda prevención secundaria."/>}
    <Source>ESC/EAS 2025 · figura 1 y tabla 4</Source>
  </section></>;
}

export function TargetDetails({ target }: { target: TargetResult | null }) {
  return <section className="card compact"><details><summary>Detalle del objetivo y referencias</summary><div className="details-body"><div className="section-heading"><div className="icon-box"><Icon name="target"/></div><div><h2>Distancia al objetivo</h2><p>Dos criterios cuando el riesgo es alto o muy alto.</p></div></div>
  {target ? <><div className="target-criteria"><div><span className="eyebrow">Objetivo absoluto</span><strong>&lt;{target.absoluteTarget}<small>mg/dL</small></strong><span className={`status ${target.absoluteMet === true ? 'yes' : ''}`}>{target.absoluteMet === null ? 'Pendiente de LDL actual' : target.absoluteMet ? '✓ Cumplido' : 'Por alcanzar'}</span></div><div><span className="eyebrow">Reducción del basal</span><strong>{target.needs50 ? '≥50' : '—'}<small>{target.needs50 ? '%' : ''}</small></strong><span className={`status ${target.reductionMet === true ? 'yes' : ''}`}>{!target.needs50 ? 'Sin requisito adicional del 50 %' : target.reductionMet === null ? 'Falta LDL basal o actual' : target.reductionMet ? '✓ Cumplida' : 'Por alcanzar'}</span></div></div>
  <div className="metrics-row"><div><span>Reducción adicional hasta el umbral</span><strong>{format(target.requiredAbsolute)} <small>mg/dL</small></strong></div><div><span>Sobre el LDL actual</span><strong>{format(target.requiredPercent)} <small>%</small></strong></div></div>
  <Notice>{target.baselineUnknown ? 'Sin LDL basal no puede verificarse el descenso ≥50 %. Aunque se cumpla el objetivo absoluto, el objetivo completo queda sin verificar.' : target.atStrictBoundary ? <>El LDL-c actual está exactamente en <strong>{format(target.effectiveTarget)} mg/dL</strong>. Como el objetivo es estricto (<strong>&lt;{format(target.effectiveTarget)} mg/dL</strong>), debe quedar por debajo del umbral para cumplirse.</> : <>Para cumplir ambos criterios: LDL-c <strong>{target.operator}{format(target.effectiveTarget)} mg/dL</strong>. Las reducciones calculadas llegan al umbral; cuando aparece «&lt;», debe quedar por debajo.</>}</Notice>
  {target.achievedReduction !== null && <p className="caption">Reducción observada desde el basal: <strong>{formatForThreshold(target.achievedReduction, REDUCTION_CUT)} %</strong>. Un resultado negativo indica que el LDL actual supera el basal.</p>}
  </> : <Notice>Completa la estratificación del riesgo para obtener un objetivo individual.</Notice>}
  <h3 className="spaced">Objetivos de referencia</h3><div className="table-wrap"><table><caption className="sr-only">Objetivos de LDL-c por categoría de riesgo</caption><thead><tr><th scope="col">Riesgo</th><th scope="col">LDL-c</th><th scope="col">Desde basal</th></tr></thead><tbody><tr><td>Bajo</td><td>&lt;116 mg/dL</td><td>—</td></tr><tr><td>Moderado</td><td>&lt;100 mg/dL</td><td>—</td></tr><tr><td>Alto</td><td>&lt;70 mg/dL</td><td>≥50 %</td></tr><tr><td>Muy alto</td><td>&lt;55 mg/dL</td><td>≥50 %</td></tr></tbody></table></div></div></details></section>;
}
