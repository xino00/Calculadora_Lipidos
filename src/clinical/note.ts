import { RISK_LABEL, type ClinicalInput, type RiskResult } from './types';
import { ldlCuts, type TargetResult } from './targets';
import { DRUG_GROUPS, type DrugGroupId, type DrugOption } from './drugs';
import { format, formatForThreshold } from './format';
import { interpretLpa } from './lpa';
import { acsHospitalStep, cardiotoxicityGuidance, dialysisGuidance, hasSpecialBlock, isActiveAcs, selectedRegimen, specialBlockLabels, type RegimenId } from './medications';
import { rxAlerts, rxBlockReason, type RxSafetyChoices, type SafetyData } from './safety';

/* Concrete prescriptions the clinician can pick for the note. Every drug and dose
   here must exist in DRUG_GROUPS (checked in tests); nothing is chosen automatically. */
export interface RxOption { id: string; drug: string; group: DrugGroupId; dose: string; text: string }

export const STATIN_OPTIONS: readonly RxOption[] = [
  { id: 'atorva-10', drug: 'Atorvastatina', group: 'moderate', dose: '10 mg', text: 'atorvastatina 10 mg/24 h v.o.' },
  { id: 'atorva-20', drug: 'Atorvastatina', group: 'moderate', dose: '20 mg', text: 'atorvastatina 20 mg/24 h v.o.' },
  { id: 'atorva-40', drug: 'Atorvastatina', group: 'high', dose: '40 mg', text: 'atorvastatina 40 mg/24 h v.o.' },
  { id: 'atorva-80', drug: 'Atorvastatina', group: 'high', dose: '80 mg', text: 'atorvastatina 80 mg/24 h v.o.' },
  { id: 'rosuva-5', drug: 'Rosuvastatina', group: 'moderate', dose: '5 mg', text: 'rosuvastatina 5 mg/24 h v.o.' },
  { id: 'rosuva-10', drug: 'Rosuvastatina', group: 'moderate', dose: '10 mg', text: 'rosuvastatina 10 mg/24 h v.o.' },
  { id: 'rosuva-20', drug: 'Rosuvastatina', group: 'high', dose: '20 mg', text: 'rosuvastatina 20 mg/24 h v.o.' },
  { id: 'rosuva-40', drug: 'Rosuvastatina', group: 'high', dose: '40 mg', text: 'rosuvastatina 40 mg/24 h v.o.' },
  { id: 'simva-20', drug: 'Simvastatina', group: 'moderate', dose: '20 mg', text: 'simvastatina 20 mg/24 h v.o. (noche)' },
  { id: 'simva-40', drug: 'Simvastatina', group: 'moderate', dose: '40 mg', text: 'simvastatina 40 mg/24 h v.o. (noche)' },
  { id: 'pitava-1', drug: 'Pitavastatina', group: 'moderate', dose: '1 mg', text: 'pitavastatina 1 mg/24 h v.o.' },
  { id: 'pitava-2', drug: 'Pitavastatina', group: 'moderate', dose: '2 mg', text: 'pitavastatina 2 mg/24 h v.o.' },
  { id: 'pitava-4', drug: 'Pitavastatina', group: 'moderate', dose: '4 mg', text: 'pitavastatina 4 mg/24 h v.o.' },
  { id: 'prava-40', drug: 'Pravastatina', group: 'moderate', dose: '40 mg', text: 'pravastatina 40 mg/24 h v.o. (noche)' },
];
export const STATIN_DRUGS = ['Atorvastatina', 'Rosuvastatina', 'Simvastatina', 'Pitavastatina', 'Pravastatina'] as const;
export const EZE_OPTION: RxOption = { id: 'eze-10', drug: 'Ezetimiba', group: 'eze', dose: '10 mg', text: 'ezetimiba 10 mg/24 h v.o.' };
export const BA_OPTION: RxOption = { id: 'ba-180', drug: 'Ácido bempedoico', group: 'ba', dose: '180 mg', text: 'ácido bempedoico 180 mg/24 h v.o.' };
export const PCSK9_OPTIONS: readonly RxOption[] = [
  { id: 'aliro-75', drug: 'Alirocumab', group: 'pcsk9', dose: '75 mg cada 2 semanas', text: 'alirocumab 75 mg s.c. cada 2 semanas' },
  { id: 'aliro-150', drug: 'Alirocumab', group: 'pcsk9', dose: '150 mg cada 2 semanas', text: 'alirocumab 150 mg s.c. cada 2 semanas' },
  { id: 'aliro-300', drug: 'Alirocumab', group: 'pcsk9', dose: '300 mg cada 4 semanas', text: 'alirocumab 300 mg s.c. cada 4 semanas' },
  { id: 'evolo-140', drug: 'Evolocumab', group: 'pcsk9', dose: '140 mg cada 2 semanas', text: 'evolocumab 140 mg s.c. cada 2 semanas' },
  { id: 'evolo-420', drug: 'Evolocumab', group: 'pcsk9', dose: '420 mg una vez al mes', text: 'evolocumab 420 mg s.c. una vez al mes' },
];

export type NoteAction = 'start' | 'change' | 'keep';
export const ACTION_LABEL: Record<NoteAction, string> = { start: 'Iniciar', change: 'Ajustar', keep: 'Mantener' };
export interface NoteChoices extends RxSafetyChoices { action: NoteAction | null; statin: string | null; eze: boolean; ba: boolean; pcsk9: string | null; control: boolean | null; comment: string }
export const EMPTY_NOTE: NoteChoices = { action: null, statin: null, eze: false, ba: false, pcsk9: null, control: null, comment: '' };

const THERAPY_TEXT: Record<ClinicalInput['therapy'], string> = {
  unknown: 'pauta por revisar', statin: 'estatina', 'statin-eze': 'estatina + ezetimiba',
  'statin-eze-pcsk9': 'estatina + ezetimiba + alirocumab/evolocumab', other: 'otra pauta o combinación',
};
const LPA_TEXT: Record<string, string> = { 'very-high': ', muy elevada (>180 mg/dL o >430 nmol/L; riesgo de por vida comparable a HF heterocigota)', high: ', elevada (modificador de riesgo)', boundary: ', en el umbral de referencia', intermediate: ', zona de aumento progresivo del riesgo' };
const MISSING_LABEL: Partial<Record<DrugGroupId, string>> = {
  high: 'estatina de alta intensidad',
  moderate: 'estatina de intensidad moderada',
  pcsk9: 'alirocumab o evolocumab',
};

const absoluteOnly = (target: TargetResult | null): boolean => target?.absoluteMet === true && target.baselineUnknown;
const provisionalFloor = (risk?: RiskResult) => risk && !risk.category ? risk.provisionalMinimum : undefined;
const requiresStatinReview = (c: NoteChoices, d: ClinicalInput): boolean =>
  !!c.statin && d.tolerance !== 'none' && usableStatin(c, d) === null;

export function defaultAction(d: ClinicalInput, target: TargetResult | null, risk?: RiskResult): NoteAction | null {
  if (provisionalFloor(risk)) return null;
  if (!d.onTreatment) return 'start';
  // A verified inpatient or stable response plan must not be inferred in these situations.
  if (isActiveAcs(d) || absoluteOnly(target)) return null;
  return target?.overall === 'met' ? 'keep' : 'change';
}

/** Changing the action resets the 4–6-week control to its default for the new action (on for start/change, off for keep). */
export function chooseAction(c: NoteChoices, action: NoteAction): NoteChoices {
  return { ...c, action, control: null, ...(c.tarVerifiedStatin != null ? { tarVerifiedStatin: null } : {}) };
}

export function defaultControl(d: ClinicalInput, risk: RiskResult, target: TargetResult | null, c: NoteChoices): boolean {
  if (hasSpecialBlock(d) || provisionalFloor(risk) || requiresStatinReview(c, d)) return false;
  const drugs = chosenDrugs(c, d);
  if (d.age === null && !risk.category && drugs.length === 0) return false;
  const action = c.action ?? defaultAction(d, target, risk);
  return action === 'start' || action === 'change';
}

/** Fit the choices to a combination picked in the nomogram: add-ons follow the combination; a statin or
    anti-PCSK9 dose already chosen is kept only if it still belongs to it. Doses are never picked here. */
export function applyRegimen(c: NoteChoices, components: readonly DrugGroupId[]): NoteChoices {
  const statinGroup = components.find(g => g === 'high' || g === 'moderate');
  const keepStatin = !!statinGroup && STATIN_OPTIONS.find(o => o.id === c.statin)?.group === statinGroup;
  return { ...c, statin: keepStatin ? c.statin : null, eze: components.includes('eze'), ba: components.includes('ba'), pcsk9: components.includes('pcsk9') ? c.pcsk9 : null };
}

type ChoiceData = ClinicalInput['tolerance'] | (Pick<ClinicalInput, 'tolerance'> & Partial<SafetyData> & Partial<Pick<ClinicalInput, 'pregnancy' | 'lactation' | 'activeLiver' | 'dialysis'>>);
const asData = (x: ChoiceData): Pick<ClinicalInput, 'tolerance'> & Partial<SafetyData> => typeof x === 'string' ? { tolerance: x } : x;
/** The statin that can reach the note: none with complete intolerance or a dose blocked by the safety checks. */
export function usableStatin(c: Pick<NoteChoices, 'statin'> & RxSafetyChoices, x: ChoiceData): string | null {
  const d = asData(x);
  if (d.tolerance === 'none' || !c.statin) return null;
  return rxBlockReason(c.statin, d, c) ? null : c.statin;
}
export function missingRegimenComponents(c: NoteChoices, regimen: RegimenId | null, x: ChoiceData): DrugGroupId[] {
  const d = asData(x);
  const active = selectedRegimen(d.tolerance, regimen);
  if (!active) return [];
  const components: readonly DrugGroupId[] = active.components;
  const missing: DrugGroupId[] = [];
  const statinGroup = STATIN_OPTIONS.find(o => o.id === usableStatin(c, d))?.group;
  if (components.includes('high') && statinGroup !== 'high') missing.push('high');
  if (components.includes('moderate') && statinGroup !== 'moderate') missing.push('moderate');
  if (components.includes('pcsk9') && !PCSK9_OPTIONS.some(o => o.id === c.pcsk9)) missing.push('pcsk9');
  return missing;
}

export function chosenDrugs(c: NoteChoices, toleranceOrData: ChoiceData): RxOption[] {
  if (typeof toleranceOrData !== 'string' && hasSpecialBlock({ pregnancy: false, lactation: false, activeLiver: false, dialysis: false, ...toleranceOrData })) return [];
  const statin = STATIN_OPTIONS.find(o => o.id === usableStatin(c, toleranceOrData));
  const pcsk9 = PCSK9_OPTIONS.find(o => o.id === c.pcsk9);
  return [statin, c.eze ? EZE_OPTION : undefined, c.ba ? BA_OPTION : undefined, pcsk9].filter((o): o is RxOption => !!o);
}

/** Technical-sheet alerts for the current choice: contraindications and critical interactions first, then catalogue cautions. */
export function noteCautions(c: NoteChoices, toleranceOrData: ChoiceData): string[] {
  const d = asData(toleranceOrData);
  const caution = (group: DrugGroupId, name: string) => (DRUG_GROUPS[group].options as readonly DrugOption[]).find(o => o.name === name)?.caution;
  const alerts = rxAlerts(c, d);
  const order = { contraindicated: 0, unverified: 0, critical: 1, caution: 2 } as const;
  const list = [...alerts].sort((a, b) => order[a.level] - order[b.level]).map(a => a.text);
  if (usableStatin(c, d) === 'rosuva-40') list.splice(alerts.filter(a => a.level !== 'caution').length, 0, caution('high', 'Rosuvastatina')!);
  if (c.ba) list.push(caution('ba', 'Ácido bempedoico')!);
  return list.filter(Boolean);
}
/** Lines for the copied note: what was left out and why, and interactions that must travel with the prescription. */
export function noteAlertLines(c: NoteChoices, toleranceOrData: ChoiceData): string[] {
  const d = asData(toleranceOrData);
  const lines = rxAlerts(c, d).filter(a => a.note).map(a => `${a.level === 'contraindicated' ? 'Alerta' : a.level === 'unverified' ? 'Pendiente' : 'Precaución'}: ${a.note}`);
  const statin = usableStatin(c, d);
  if (statin === 'rosuva-40') {
    lines.push('Precaución: rosuvastatina 40 mg no es una dosis inicial; verificar restricciones de ficha técnica y seguimiento especializado.');
  }
  if (statin?.startsWith('rosuva-')) {
    lines.push('Precaución: revisar medicación concomitante; rosuvastatina está contraindicada con ciclosporina a cualquier dosis (ficha técnica).');
  }
  return lines;
}

export function buildNote(
  d: ClinicalInput,
  risk: RiskResult,
  target: TargetResult | null,
  c: NoteChoices,
  example = false,
  regimen: RegimenId | null = null,
): string {
  const lines: string[] = [];
  if (example) lines.push('[Caso ficticio]');
  const prevention = d.secondary ? 'prevención secundaria' : 'prevención primaria';
  const floor = provisionalFloor(risk);
  lines.push(risk.category
    ? `Riesgo CV: ${RISK_LABEL[risk.category].toLowerCase()} (${prevention}${risk.manual ? ', por criterio clínico' : ''})${risk.score !== null ? `; ${risk.model} ${format(risk.score, 2)} %` : ''}.`
    : floor ? `Riesgo CV: al menos ${RISK_LABEL[floor].toLowerCase()} (estimación provisional; clasificación definitiva pendiente).`
      : `Riesgo CV: no determinado (${prevention}).`);

  const special = specialBlockLabels(d);
  if (special.length) lines.push(`Situación especial: ${special.join(', ')}.`);

  const current = d.onTreatment ? d.current : d.baseline;
  const currentFmt = formatForThreshold(current, ldlCuts(target));
  lines.push(`LDL-c: ${current !== null ? `${currentFmt} mg/dL` : 'no introducido'}${d.onTreatment && d.baseline !== null ? ` (basal ${format(d.baseline)} mg/dL)` : !d.onTreatment && current !== null ? ' (sin tratamiento)' : ''}.`);

  if (target && !floor) {
    const joint = target.operator === '≤' ? ` (umbral conjunto ≤${format(target.effectiveTarget)} mg/dL)` : '';
    const goal = `<${target.absoluteTarget} mg/dL${target.needs50 ? ' y reducción ≥50 % desde el basal' : ''}${target.absoluteTarget === 40 ? ' (opcional, IIb)' : ''}${joint}`;
    const status = target.overall === 'met' ? 'alcanzado'
      : target.overall === 'not-met'
        ? target.atStrictBoundary
          ? 'no alcanzado (en el umbral exacto; debe quedar por debajo)'
          : `no alcanzado${target.requiredAbsolute ? ` (faltan ${format(target.requiredAbsolute)} mg/dL)` : ''}`
        : absoluteOnly(target) ? 'objetivo absoluto alcanzado; reducción ≥50 % no evaluable sin LDL basal'
          : target.baselineUnknown ? 'sin verificar (falta LDL basal)' : 'sin verificar';
    lines.push(`Objetivo: ${goal}; ${status}.`);
  }

  if (d.lpa !== null) {
    const lpaCuts = d.lpaUnit === 'mg/dL' ? [30, 50, 180] : [62, 105, 430];
    lines.push(`Lp(a): ${formatForThreshold(d.lpa, lpaCuts)} ${d.lpaUnit}${LPA_TEXT[interpretLpa(d.lpa, d.lpaUnit).level] ?? ''}.`);
  }

  const tolerance = d.tolerance === 'partial' ? 'intolerancia parcial a estatinas' : d.tolerance === 'none' ? 'intolerancia completa a estatinas' : '';
  if (d.onTreatment || tolerance) lines.push(`Tratamiento previo: ${[d.onTreatment ? THERAPY_TEXT[d.therapy] : 'ninguno', tolerance].filter(Boolean).join('; ')}.`);

  const action = c.action ?? defaultAction(d, target, risk);
  const drugsList = chosenDrugs(c, d);
  const drugs = drugsList.map(o => o.text).join(' + ');
  const missing = missingRegimenComponents(c, regimen, d).map(g => MISSING_LABEL[g]).filter(Boolean);
  const dialysis = dialysisGuidance(d);
  const specialBlocked = hasSpecialBlock(d);
  const acs = !specialBlocked ? acsHospitalStep(d, target) : null;
  const cardio = !specialBlocked ? cardiotoxicityGuidance(d) : null;
  const independentHiv = !specialBlocked && floor && d.hiv && !d.secondary
    && d.age !== null && Number.isInteger(d.age) && d.age >= 40 && d.age <= 110;
  if (acs) lines.push(acs);
  if (cardio) lines.push(cardio);
  if (independentHiv) lines.push(d.tolerance === 'none'
    ? 'VIH ≥40 años en prevención primaria: la recomendación de estatina (I B) es independiente del riesgo CV y del LDL-c. Intolerancia completa confirmada: individualizar opciones y revisar el TAR.'
    : 'VIH ≥40 años en prevención primaria: la indicación de estatina (I B) es independiente del riesgo CV y del LDL-c; comprobar interacciones con el TAR.');
  if (!specialBlocked && d.onTreatment && absoluteOnly(target)) {
    lines.push(acs
      ? 'Revisar el histórico analítico en paralelo, sin supeditar a ese dato el plan hipolipemiante del ingreso.'
      : 'Revisar el histórico analítico para identificar el LDL basal antes de decidir cambios.');
  }

  if (dialysis) {
    lines.push(`Plan: ${dialysis.plan}`);
  } else if (specialBlocked) {
    lines.push('Plan: requiere valoración individual y revisión de fichas técnicas antes de pautar hipolipemiantes.');
  } else if (floor) {
    lines.push('Plan: completar la estratificación antes de fijar el objetivo y la pauta dependientes del riesgo. No se asigna una dosis definitiva.');
  } else if (d.age === null && !risk.category && !drugs) {
    lines.push('Plan: pendiente de completar la valoración.');
  } else if (missing.length > 0) {
    lines.push(`Plan (borrador incompleto): falta concretar ${missing.join(' y ')}${drugs ? `; seleccionado: ${drugs}` : ''}.`);
  } else if (requiresStatinReview(c, d)) {
    lines.push(`Plan (borrador incompleto): verificar la estatina seleccionada antes de fijar una pauta${drugs ? `; otros fármacos seleccionados: ${drugs}` : ''}.`);
  } else if (!action) {
    if (drugs) lines.push(`Plan (borrador incompleto): pauta seleccionada ${drugs}; falta indicar la acción clínica.`);
    else lines.push(acs
      ? 'Plan: pauta del ingreso pendiente de decisión clínica.'
      : 'Plan: decisión pendiente de revisar el histórico y valorar la respuesta.');
  } else if (drugs) {
    lines.push(`Plan: ${action === 'start' ? 'inicio de' : action === 'change' ? 'se ajusta a' : 'se mantiene'} ${drugs}${drugs.endsWith('.') ? '' : '.'}`);
  } else if (action === 'keep') {
    lines.push('Plan: se mantiene el tratamiento actual.');
  } else if (d.onTreatment && action === 'change') {
    lines.push('Plan: ajuste del tratamiento pendiente de concretar.');
  } else {
    lines.push('Plan: sin fármaco hipolipemiante pautado.');
  }

  if (!specialBlocked) lines.push(...noteAlertLines(c, d));

  const includeControl = !floor && (c.control ?? defaultControl(d, risk, target, c));
  if (includeControl) lines.push('Control: perfil lipídico en 4–6 semanas.');
  const comment = c.comment.trim();
  if (comment) lines.push(`Comentario: ${comment}`);
  lines.push('Ref.: ESC/EAS 2025.');
  return lines.join('\n');
}
