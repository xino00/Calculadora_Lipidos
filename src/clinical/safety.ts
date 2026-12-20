import type { ClinicalInput } from './types';
import { formatForThreshold } from './format';

/* Technical-sheet checks the app can make with the data it has. Wording follows CIMA (AEMPS),
   sections 4.2–4.6, contrasted on 02/12/2026. Not an exhaustive interaction checker. */

export type SafetyData = Pick<ClinicalInput, 'tolerance' | 'age' | 'onTreatment' | 'ckd' | 'egfr' | 'creatinineClearance' | 'hiv' | 'gout'>;
export type AlertLevel = 'contraindicated' | 'unverified' | 'critical' | 'caution';
export interface RxAlert {
  level: AlertLevel;
  /** Full text for the screen. */
  text: string;
  /** Short line for the copied note; included for restrictions and relevant precautions. */
  note?: string;
}

/** eGFR entered in step 1, if valid. Only asked for when CKD is confirmed. */
export function enteredEgfr(d: Partial<Pick<ClinicalInput, 'egfr'>>): number | null {
  const v = d.egfr;
  return v !== null && v !== undefined && Number.isFinite(v) && v > 0 && v <= 200 ? v : null;
}

export const CRCL_MIN = 0.1;
export const CRCL_MAX = 300;
function enteredClearance(d: Partial<SafetyData>): number | null {
  const v = d.creatinineClearance;
  return typeof v === 'number' && Number.isFinite(v) && v >= CRCL_MIN && v <= CRCL_MAX ? v : null;
}

type RxRestriction = Pick<RxAlert, 'text'> & { level: 'contraindicated' | 'unverified' };
export const TAR_REVIEW_STATINS = ['atorva-40', 'atorva-80', 'rosuva-20', 'rosuva-40'] as const;
export type TarReviewedStatin = (typeof TAR_REVIEW_STATINS)[number];

export type RxSafetyChoices = {
  tarVerifiedStatin?: TarReviewedStatin | null;
  action?: 'start' | 'change' | 'keep' | null;
  ba?: boolean;
  rosuvastatin40Verified?: boolean;
  simvastatin40BempedoicVerified?: boolean;
};
type RxContext = RxSafetyChoices;

/** An untreated patient may not bypass initiation checks by changing the note action. */
function rxInitiationRestriction(id: string | null, d: Partial<SafetyData>, c: RxContext): RxRestriction | null {
  if (!id || (c.action !== 'start' && d.onTreatment !== false)) return null;
  const clearance = enteredClearance(d);
  const egfr = enteredEgfr(d);
  const modOrSevRenal = clearance !== null ? clearance < 60 : egfr !== null && egfr < 60;
  const pending = (text: string): RxRestriction => ({ level: 'unverified', text });
  if (id === 'rosuva-40') return pending('No se incluye rosuvastatina 40 mg como dosis de inicio. La ficha técnica la reserva para escalado desde 20 mg en condiciones específicas y con seguimiento.');
  if ((id === 'rosuva-10' || id === 'rosuva-20') && clearance !== null && clearance >= 30 && clearance < 60) {
    return pending('Con aclaramiento de 30 a <60 mL/min, si se inicia rosuvastatina se recomiendan 5 mg según ficha técnica.');
  }
  if ((id === 'rosuva-10' || id === 'rosuva-20') && typeof d.age === 'number' && d.age > 70) {
    return pending('En mayores de 70 años, si se inicia rosuvastatina se recomiendan 5 mg según ficha técnica.');
  }
  if (id === 'prava-40' && modOrSevRenal) {
    return pending('En insuficiencia renal moderada o grave la ficha técnica recomienda iniciar con 10 mg/día; no se incluye pravastatina 40 mg como dosis de inicio.');
  }
  if (id === 'simva-40' && c.ba) {
    return pending('Simvastatina 40 mg con ácido bempedoico: solo bajo la excepción de ficha técnica (habitual ≤20 mg/día), tras dosis menores sin alcanzar objetivo y comprobación del balance beneficio-riesgo.');
  }
  return null;
}

function rxDoseContextRestriction(id: string | null, d: Partial<SafetyData>, c: RxContext): RxRestriction | null {
  const initiation = rxInitiationRestriction(id, d, c);
  if (initiation) return initiation;
  // Actual screens/notes supply a treatment status; isolated drug lookups can omit it.
  if (d.onTreatment === true && id === 'rosuva-40' && !c.rosuvastatin40Verified) {
    return { level: 'unverified', text: 'Confirma la justificación del escalado o mantenimiento de rosuvastatina 40 mg y la ausencia de contraindicaciones de ficha técnica (incluidos origen asiático, fibratos y ciclosporina).' };
  }
  if (d.onTreatment === true && id === 'simva-40' && c.ba && !c.simvastatin40BempedoicVerified) {
    return { level: 'unverified', text: 'Simvastatina 40 mg con ácido bempedoico: confirmar la excepción de ficha técnica (habitual ≤20 mg/día) antes de incluir la dosis.' };
  }
  if (d.hiv && id && TAR_REVIEW_STATINS.some(candidate => candidate === id)
      && (d.onTreatment !== undefined || c.action === 'start' || c.action === 'change')
      && (c.action !== 'keep' || d.onTreatment === false) && c.tarVerifiedStatin !== id) {
    return { level: 'unverified', text: 'VIH: Revisar el TAR y confirmar compatibilidad con esta estatina y dosis antes de iniciarla o ajustarla. No se presupone una contraindicación.' };
  }
  return null;
}

function rxRestriction(id: string | null, d: Partial<SafetyData>, c: RxContext): RxRestriction | null {
  if (!id?.startsWith('rosuva-')) return rxDoseContextRestriction(id, d, c);
  const clearance = enteredClearance(d);
  if (clearance === null) {
    return { level: 'unverified', text: 'Verifica el aclaramiento de creatinina (mL/min) antes de elegir rosuvastatina. El FGe indexado no lo sustituye.' };
  }
  if (clearance < 30) {
    return { level: 'contraindicated', text: 'Rosuvastatina contraindicada a cualquier dosis con aclaramiento de creatinina <30 mL/min (ficha técnica, 4.3).' };
  }
  if (id === 'rosuva-40' && clearance < 60) {
    return { level: 'contraindicated', text: 'Rosuvastatina 40 mg contraindicada con aclaramiento de creatinina <60 mL/min (ficha técnica, 4.3).' };
  }
  return rxDoseContextRestriction(id, d, c);
}

/** Missing data prevents selection without implying a confirmed contraindication. */
export function rxBlockReason(id: string | null, d: Partial<SafetyData>, c: RxContext = {}): string | null {
  return rxRestriction(id, d, c)?.text ?? null;
}

const SHORT_NAME: Record<string, string> = {
  rosuva: 'rosuvastatina', simva: 'simvastatina', atorva: 'atorvastatina', pitava: 'pitavastatina', prava: 'pravastatina',
};
const statinLabel = (id: string) => `${SHORT_NAME[id.split('-')[0]] ?? id} ${id.split('-')[1]} mg`;

/** Alerts for the chosen drugs. `statin` is the clinician's pick, even if it is contraindicated (it is reported, not used). */
export function rxAlerts(c: { statin: string | null; ba: boolean } & RxContext, d: Partial<SafetyData>): RxAlert[] {
  const list: RxAlert[] = [];
  const egfr = enteredEgfr(d);
  const statin = d.tolerance === 'none' ? null : c.statin;
  const clearance = enteredClearance(d);
  const severeRenal = clearance !== null ? clearance < 30 : egfr !== null && egfr < 30;
  const modOrSevRenal = clearance !== null ? clearance < 60 : egfr !== null && egfr < 60;
  const blocked = rxRestriction(statin, d, c);
  if (statin && blocked) {
    const note = blocked.level === 'contraindicated'
      ? `${statinLabel(statin)} no incluida en el plan: contraindicada con el aclaramiento de creatinina introducido (${formatForThreshold(clearance!, [30, 60])} mL/min).`
      : statin.startsWith('rosuva-') && clearance === null
        ? `${statinLabel(statin)} no incluida en el plan: falta verificar el aclaramiento de creatinina (mL/min); el FGe indexado no lo sustituye.`
        : `${statinLabel(statin)} no incluida en el plan. ${blocked.text}`;
    list.push({ ...blocked, note });
  }
  const usable = blocked ? null : statin;
  if (usable?.startsWith('rosuva-') && clearance !== null && clearance < 60) {
    list.push({
      level: 'caution',
      text: 'Rosuvastatina con aclaramiento de creatinina de 30 a <60 mL/min: si se inicia, la ficha técnica recomienda 5 mg (4.2).',
      note: 'Rosuvastatina con aclaramiento de 30 a <60 mL/min: si se inicia, se recomiendan 5 mg según ficha técnica.',
    });
  }
  if (usable?.startsWith('simva-') && (clearance !== null ? clearance < 30 : egfr !== null && egfr < 30)) {
    const lead = clearance === null ? 'FGe bajo: verificar aclaramiento de creatinina, no son equivalentes.' : 'Aclaramiento de creatinina <30 mL/min.';
    const caution = 'Con aclaramiento de creatinina <30 mL/min, considerar cuidadosamente las dosis de simvastatina >10 mg/día y administrarlas con precaución (ficha técnica, 4.2).';
    list.push({ level: 'caution', text: `${lead} ${caution}`, note: `${lead} ${caution}` });
  }
  if (usable === 'pitava-4' && severeRenal) {
    const text = 'Pitavastatina 4 mg no recomendada en insuficiencia renal grave (ficha técnica, 4.2).';
    list.push({ level: 'caution', text, note: text });
  }
  if (usable?.startsWith('prava-') && modOrSevRenal) {
    const text = 'Pravastatina con insuficiencia renal moderada o grave: la ficha técnica recomienda iniciar con 10 mg/día y ajustar según respuesta (4.2).';
    list.push({ level: 'caution', text, note: text });
  }
  if (usable?.startsWith('simva-') && d.hiv) {
    list.push({
      level: 'critical',
      text: 'VIH: simvastatina contraindicada con inhibidores de la proteasa del VIH y con medicamentos que contienen cobicistat (ficha técnica, 4.3). Comprobar el tratamiento antirretroviral; pravastatina o pitavastatina tienen menos interacciones con el TAR.',
      note: 'VIH: comprobar TAR; simvastatina contraindicada con inhibidores de la proteasa del VIH o cobicistat.',
    });
  }
  if ((usable?.startsWith('atorva-') || usable?.startsWith('rosuva-')) && d.hiv) {
    list.push({
      level: 'caution',
      text: 'VIH: con ciertos TAR potenciados, atorvastatina y rosuvastatina pueden requerir limitar dosis o evitar la combinación. Revisar el TAR antes de elegir dosis.',
      note: c.tarVerifiedStatin === usable
        ? 'VIH: el profesional ha comprobado el TAR para esta estatina y dosis. Reevaluar si cambia el TAR.'
        : 'VIH: comprobar el TAR y sus interacciones antes de cualquier inicio o ajuste; la pauta antirretroviral no está registrada.',
    });
  }
  if (usable === 'simva-40' && c.ba) {
    list.push({
      level: 'critical',
      text: 'Simvastatina 40 mg + ácido bempedoico: la ficha técnica de Nilemdo limita simvastatina a 20 mg/día; 40 mg solo en hipercolesterolemia grave y riesgo CV elevado sin objetivo con dosis menores y si el beneficio supera el riesgo; >40 mg contraindicado.',
      note: 'Simvastatina 40 mg con ácido bempedoico: solo bajo la excepción de ficha técnica (habitual ≤20 mg/día).',
    });
  }
  if (c.ba && d.gout) {
    // Nilemdo SmPC 4.4/4.8: not a contraindication; uric acid rises within the first 4 weeks; stop if hyperuricaemia
    // with gout symptoms. Starting urate-lowering therapy is a clinical decision under gout guidelines.
    list.push({
      level: 'caution',
      text: 'Antecedente de gota o hiperuricemia: no contraindica el ácido bempedoico. Puede elevar la uricemia (habitualmente en las primeras 4 semanas) y precipitar gota; valorar tratamiento hipouricemiante si no lo recibe, comprobar ácido úrico en el control y suspenderlo si aparece hiperuricemia con síntomas de gota (ficha técnica, 4.4).',
      note: 'Ácido bempedoico con antecedente de gota/hiperuricemia: vigilar ácido úrico; suspender si hiperuricemia con síntomas de gota.',
    });
  }
  if (c.ba && severeRenal) {
    const text = 'Ácido bempedoico con FGe/aclaramiento <30 o diálisis: datos limitados; puede justificarse vigilancia adicional de reacciones adversas (ficha técnica, 4.2).';
    list.push({ level: 'caution', text, note: 'Ácido bempedoico en insuficiencia renal grave (<30): datos limitados; valorar vigilancia adicional (ficha técnica, 4.2).' });
  }
  if (usable && d.tolerance === 'partial' && ['atorva-40', 'atorva-80', 'rosuva-20', 'rosuva-40'].includes(usable)) {
    list.push({ level: 'caution', text: 'Intolerancia parcial: confirmar que esta dosis de alta intensidad es la tolerada; si no, mantener la dosis tolerada y completar el descenso con terapia no estatínica.' });
  }
  return list;
}
