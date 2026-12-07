import type { ClinicalInput, RiskCategory } from './types';
import type { TargetResult } from './targets';
import { validLdl } from './targets';
import { treatmentThreshold } from './thresholds';
import { DRUG_GROUPS, type DrugGroupId } from './drugs';
import { formatForThreshold } from './format';
// Approximate combination averages directly from ESC/EAS 2025 Figure 2.
// Do not add component percentages or apply these total reductions to treated LDL.
const SCENARIOS = [
  { id: 'moderate', components: ['moderate'], reduction: 30, statin: true },
  { id: 'high', components: ['high'], reduction: 50, statin: true },
  { id: 'eze', components: ['eze'], reduction: 20, statin: false },
  { id: 'ba', components: ['ba'], reduction: 23, statin: false },
  { id: 'eze-ba', components: ['eze', 'ba'], reduction: 38, statin: false },
  { id: 'high-eze', components: ['high', 'eze'], reduction: 60, statin: true },
  { id: 'high-ba', components: ['high', 'ba'], reduction: 58, statin: true },
  { id: 'high-eze-ba', components: ['high', 'eze', 'ba'], reduction: 68, statin: true },
  { id: 'pcsk9', components: ['pcsk9'], reduction: 60, statin: false },
  { id: 'pcsk9-eze', components: ['pcsk9', 'eze'], reduction: 70, statin: false },
  { id: 'pcsk9-eze-ba', components: ['pcsk9', 'eze', 'ba'], reduction: 75, statin: false },
  { id: 'high-pcsk9', components: ['high', 'pcsk9'], reduction: 75, statin: true },
  { id: 'high-eze-pcsk9', components: ['high', 'eze', 'pcsk9'], reduction: 80, statin: true },
  { id: 'all', components: ['high', 'eze', 'ba', 'pcsk9'], reduction: 86, statin: true },
] as const;
export const REGIMENS = SCENARIOS.map(scenario => ({
  ...scenario,
  name: scenario.components.map(id => DRUG_GROUPS[id].name).join(' + '),
}));
export type RegimenId = typeof REGIMENS[number]['id'];
export function hasSpecialBlock(i: Pick<ClinicalInput, 'pregnancy' | 'lactation' | 'activeLiver' | 'dialysis'>): boolean {
  return i.pregnancy || i.lactation || i.activeLiver || i.dialysis;
}
export function specialBlockLabels(i: Pick<ClinicalInput, 'pregnancy' | 'lactation' | 'activeLiver' | 'dialysis'>): string[] {
  const labels: string[] = [];
  if (i.pregnancy) labels.push('embarazo');
  if (i.lactation) labels.push('lactancia');
  if (i.activeLiver) labels.push('hepatopatía activa');
  if (i.dialysis) labels.push('diálisis');
  return labels;
}
type SpecialData = Pick<ClinicalInput, 'pregnancy' | 'lactation' | 'activeLiver' | 'dialysis' | 'onTreatment' | 'secondary'>;
/** Dialysis without other special situations: ESC/EAS 2019 distinguishes starting from continuing. Null when not applicable. */
export function dialysisGuidance(i: SpecialData): { title: string; step: string; plan: string } | null {
  if (!i.dialysis || i.pregnancy || i.lactation || i.activeLiver) return null;
  if (i.onTreatment) return {
    title: 'Diálisis con tratamiento hipolipemiante previo',
    step: 'Si ya recibía estatina, ezetimiba o su combinación al iniciar la diálisis, debe considerarse mantenerlos, especialmente con ECVA (ESC/EAS 2019, IIa C). Esta herramienta no propone fármacos nuevos en diálisis.',
    plan: 'considerar mantener el tratamiento hipolipemiante previo (diálisis; ESC/EAS 2019, IIa C).',
  };
  if (!i.secondary) return {
    title: 'Diálisis sin ECVA: no iniciar estatina',
    step: 'En ERC en diálisis sin enfermedad cardiovascular aterosclerótica no se recomienda iniciar estatinas (ESC/EAS 2019, III A).',
    plan: 'no se inicia estatina (diálisis sin ECVA; ESC/EAS 2019, III A).',
  };
  return {
    title: 'Diálisis con ECVA sin tratamiento previo',
    step: 'La guía no formula una recomendación específica de inicio en diálisis con ECVA, y los ensayos específicos en hemodiálisis (4D, AURORA) fueron neutros. Decisión individual con nefrología y revisión de fichas técnicas.',
    plan: 'requiere valoración individual (diálisis con ECVA sin tratamiento previo).',
  };
}
/* Implementation heuristic, not a guideline threshold: the smallest mean reduction of any statin regimen in figure 2 (moderate intensity, ≈30 %). */
export const MIN_EXPECTED_STATIN_RESPONSE = 30;
const STATIN_THERAPIES: ReadonlyArray<ClinicalInput['therapy']> = ['statin', 'statin-eze', 'statin-eze-pcsk9'];
/** Compares the observed response with what the current regimen should achieve on average. Null when not assessable. */
export function observedResponse(i: Pick<ClinicalInput, 'onTreatment' | 'baseline' | 'current' | 'therapy' | 'tolerance'>): { reduction: number; warning: string | null } | null {
  if (!i.onTreatment || !validLdl(i.baseline) || !validLdl(i.current)) return null;
  const reduction = (1 - i.current / i.baseline) * 100;
  if (i.current > i.baseline) return { reduction, warning: 'El LDL-c actual supera el basal sin tratamiento: revisar adherencia, si el basal es realmente previo al tratamiento y causas secundarias. Las estimaciones del nomograma desde el basal no son fiables en este caso.' };
  if (STATIN_THERAPIES.includes(i.therapy) && i.tolerance !== 'none' && reduction < MIN_EXPECTED_STATIN_RESPONSE) {
    return { reduction, warning: `Descenso observado con la pauta actual: ${formatForThreshold(reduction, MIN_EXPECTED_STATIN_RESPONSE)} %, menor que el ≈${MIN_EXPECTED_STATIN_RESPONSE} % medio de una estatina de intensidad moderada (figura 2). Revisar adherencia, dosis real y el basal; con una respuesta menor que la media, las combinaciones estimadas desde el basal sobrestiman el descenso alcanzable.` };
  }
  return { reduction, warning: null };
}
function resolveCategory(target: TargetResult | null, category?: RiskCategory | null): RiskCategory | null {
  if (category) return category;
  if (!target) return null;
  return target.absoluteTarget <= 55 ? 'very-high' : target.absoluteTarget === 70 ? 'high' : target.absoluteTarget === 100 ? 'moderate' : 'low';
}
export function availableRegimens(tolerance: ClinicalInput['tolerance']) {
  return REGIMENS.filter(regimen => tolerance !== 'none' || !regimen.statin);
}
export function selectedRegimen(tolerance: ClinicalInput['tolerance'], id: RegimenId | null) {
  return availableRegimens(tolerance).find(regimen => regimen.id === id) ?? null;
}
/** Presentation only: groups describe alternatives, never a selected regimen or dose. */
export function treatmentOptions(i: ClinicalInput, target: TargetResult | null, category?: RiskCategory | null) {
  const plan = treatmentPlan(i, target, category);
  const groups: DrugGroupId[] = i.tolerance === 'none' ? ['eze', 'ba', 'pcsk9'] : ['high', 'moderate', 'eze', 'ba', 'pcsk9'];
  const cat = resolveCategory(target, category);
  const indication = treatmentThreshold(cat, i.baseline, i.secondary, { age: i.age, hiv: i.hiv, cardiotoxicity: i.cardiotoxicity, onTreatment: i.onTreatment });
  const educationalOnly = !isActiveAcs(i) && ((i.onTreatment && target?.overall === 'met') || (!i.onTreatment && !['recommended', 'consider'].includes(indication.level)));
  return { groups: plan.blocked ? [] : groups, educationalOnly };
}
export function simulateRegimen(baseline: number | null, id: RegimenId) {
  if (!validLdl(baseline)) return null;
  const regimen = REGIMENS.find(r => r.id === id)!;
  return { ...regimen, ldl: baseline * (100 - regimen.reduction) / 100 };
}
/** ACS without previous therapy: estimates high-intensity statin alone from the baseline with the figure 2 average (≈50 %). */
export function acsNaiveStep(baseline: number | null, target: TargetResult): string {
  const head = 'SCA sin tratamiento previo: estatina de alta intensidad desde el ingreso;';
  if (!validLdl(baseline)) return `${head} considerar añadir ezetimiba desde el inicio si no se prevé alcanzar el objetivo con la estatina sola (IIa B). Sin LDL basal no puede estimarse.`;
  const estimate = baseline * 0.5;
  const reaches = estimate < target.absoluteTarget;
  const shown = formatForThreshold(estimate, target.absoluteTarget);
  return reaches
    ? `${head} con LDL basal ${formatForThreshold(baseline, null)} mg/dL, el descenso medio de una estatina de alta intensidad (≈50 %) llevaría a ≈${shown} mg/dL, por debajo de <${target.absoluteTarget} mg/dL. Reevaluar a las 4–6 semanas y añadir ezetimiba si no se alcanza.`
    : `${head} con LDL basal ${formatForThreshold(baseline, null)} mg/dL, la estatina sola (≈50 %) dejaría el LDL-c en ≈${shown} mg/dL, sin alcanzar <${target.absoluteTarget} mg/dL: considerar estatina de alta intensidad + ezetimiba desde el ingreso (IIa B).`;
}
export function isActiveAcs(i: Pick<ClinicalInput, 'secondary' | 'acuteCoronary'>): boolean {
  return i.secondary && i.acuteCoronary;
}

/** ESC/EAS 2025, recommendation tables 2–3: acute guidance takes priority over stable goal status. */
export function acsHospitalStep(i: ClinicalInput, target: TargetResult | null): string | null {
  if (!isActiveAcs(i) || i.age === null || !Number.isInteger(i.age) || i.age < 18 || i.age > 110) return null;
  if (i.tolerance === 'none') {
    return i.onTreatment
      ? 'SCA con tratamiento previo e intolerancia completa a estatinas: intensificar durante el ingreso cuando sea viable (I C), con opciones no estatínicas de beneficio cardiovascular y según el protocolo hospitalario (I A).'
      : 'SCA con intolerancia completa a estatinas: durante el ingreso, valorar opciones no estatínicas con beneficio cardiovascular según la reducción necesaria y el protocolo hospitalario (I A).';
  }
  if (i.onTreatment) {
    if (!validLdl(i.current)) return 'SCA con tratamiento previo y LDL actual pendiente: solicitar perfil lipídico y valorar la intensificación durante el ingreso (I C) según la pauta previa, tolerancia y protocolo hospitalario.';
    if (target?.overall === 'met') return 'SCA: intensificar durante el ingreso si ya recibía tratamiento hipolipemiante (I C), cuando sea viable. Un LDL-c en objetivo no sustituye la revisión hospitalaria de la pauta previa, dosis máximas toleradas, contraindicaciones y protocolo.';
    return 'SCA: intensificar durante el ingreso si ya recibía tratamiento hipolipemiante (I C); seguir el protocolo hospitalario.';
  }
  if (i.tolerance === 'partial') {
    return 'SCA sin tratamiento previo e intolerancia parcial: valorar la estatina a la dosis máxima tolerada desde el ingreso y añadir tratamiento no estatínico si es necesario. No se puede asumir un descenso del 50 % con la dosis tolerada.';
  }
  return target ? acsNaiveStep(i.baseline, target) : 'SCA sin tratamiento previo: valorar la estatina de alta intensidad desde el ingreso y considerar ezetimiba si no se prevé alcanzar la meta con la estatina sola (IIa B).';
}

/** Separate indication from LDL-based prevention (ESC/EAS 2025, recommendation table 7). */
export function cardiotoxicityGuidance(i: Pick<ClinicalInput, 'cardiotoxicity' | 'age' | 'tolerance'>): string | null {
  if (!i.cardiotoxicity || i.age === null || !Number.isInteger(i.age) || i.age < 18 || i.age > 110) return null;
  return i.tolerance === 'none'
    ? 'Riesgo alto o muy alto de cardiotoxicidad por antraciclinas e intolerancia completa a estatinas: revisar alternativas con cardio-oncología. La recomendación IIa B se refiere a estatinas, no a terapias no estatínicas.'
    : 'Riesgo alto o muy alto de cardiotoxicidad por antraciclinas: considerar estatina para reducir el riesgo de disfunción cardiaca (IIa B) junto con valoración cardio-oncológica. Es una indicación distinta de la prevención por LDL-c.';
}

export function treatmentPlan(i: ClinicalInput, target: TargetResult | null, category?: RiskCategory | null) {
  if (hasSpecialBlock(i)) {
    const dialysis = dialysisGuidance(i);
    if (dialysis) return { blocked: true, title: dialysis.title, steps: [dialysis.step] };
    return {
      blocked: true, title: 'Valoración específica antes de proponer fármacos',
      steps: [`Situación clínica (${specialBlockLabels(i).join(', ')}) que requiere una decisión individual y revisión de fichas técnicas. Este algoritmo no propone una pauta en estas situaciones.`],
    };
  }
  const cardio = cardiotoxicityGuidance(i);
  const cardioSteps = cardio ? [cardio] : [];
  if (i.age === null || !Number.isInteger(i.age) || i.age < 18 || i.age > 110 || !target) return {
    blocked: true, title: 'Completa primero la estratificación',
    steps: [
      'La elección depende del riesgo, el objetivo y el LDL basal/actual.',
      ...cardioSteps,
      ...(i.hiv && !i.secondary && i.age !== null && Number.isInteger(i.age) && i.age >= 40 && i.age <= 110
        ? ['VIH ≥40 años en prevención primaria: la estatina está recomendada con independencia del riesgo estimado y del LDL-c (I B). Completa el riesgo para fijar el objetivo de LDL-c.'] : []),
    ],
  };
  const cat = resolveCategory(target, category);
  const indication = treatmentThreshold(cat, i.baseline, i.secondary, { age: i.age, hiv: i.hiv, cardiotoxicity: i.cardiotoxicity, onTreatment: i.onTreatment });
  const acsStep = acsHospitalStep(i, target);
  if (!i.onTreatment && !['recommended', 'consider'].includes(indication.level)) return { blocked: indication.level === 'unknown', title: indication.title, steps: [indication.detail, ...cardioSteps, 'Los escenarios farmacológicos son comparaciones educativas; no implican iniciar tratamiento.'] };
  if (i.onTreatment && target.overall === 'met') return acsStep ? {
    blocked: false,
    title: 'SCA: revisar e intensificar durante el ingreso',
    steps: [acsStep, ...cardioSteps],
  } : {
    blocked: false,
    title: 'Objetivo alcanzado con los datos introducidos',
    steps: [...cardioSteps, 'Mantener el tratamiento eficaz y tolerado, reforzar adherencia y seguimiento. El simulador permite comparar escenarios, pero no sugiere intensificar si ya se cumple el objetivo.'],
  };
  if (i.onTreatment && !validLdl(i.current)) return {
    blocked: true,
    title: 'Falta el LDL actual',
    steps: [...(acsStep ? [acsStep] : []), ...cardioSteps, 'Introduce el LDL medido con la pauta actual para valorar la respuesta.'],
  };
  if (i.onTreatment && target.overall === 'unknown' && target.absoluteMet === true) return {
    blocked: false,
    title: 'Objetivo absoluto cumplido; reducción ≥50 % sin verificar',
    steps: [
      ...(acsStep ? [acsStep] : []),
      ...cardioSteps,
      'El LDL-c actual está por debajo del umbral absoluto, pero sin LDL basal conocido no puede comprobarse el descenso ≥50 %.',
      acsStep
        ? 'Revisar el histórico analítico en paralelo, sin supeditar a ese dato el plan hipolipemiante del ingreso.'
        : 'Revisar el histórico analítico para confirmar el basal y valorar la respuesta junto con la tolerancia antes de intensificar.',
    ],
  };
  const response = observedResponse(i)?.warning;
  if (i.tolerance === 'none') return {
    blocked: false, title: 'Vía sin estatinas por intolerancia confirmada',
    steps: [
      ...(acsStep ? [acsStep] : []),
      ...cardioSteps,
      ...(response ? [response] : []),
      'Revisar la intolerancia y las causas reversibles. Si no puede tomar estatinas, elegir terapias con beneficio cardiovascular según la reducción necesaria (I A).',
      'Ezetimiba, ácido bempedoico (I B en intolerancia) o alirocumab/evolocumab (anticuerpos monoclonales anti-PCSK9), solos o combinados. La secuencia depende de la magnitud del descenso, las preferencias y la disponibilidad.',
    ],
  };
  const steps = [...cardioSteps, ...(response ? [response] : []), 'Revisar adherencia, causas secundarias e interacciones; utilizar la dosis de estatina máxima tolerada. Si se precisa ≥50 % de descenso, las opciones de alta intensidad son atorvastatina o rosuvastatina en las dosis de referencia indicadas debajo.'];
  if (i.onTreatment && i.therapy === 'statin-eze-pcsk9') steps.push('Ya usa estatina + ezetimiba + alirocumab/evolocumab: revisar respuesta y derivar a unidad de lípidos; valorar bempedoico según el déficit restante. No duplicar tratamientos.');
  else if (i.onTreatment && i.therapy === 'statin-eze') {
    steps.push(i.secondary
      ? 'En prevención secundaria fuera de objetivo pese a estatina máxima tolerada y ezetimiba (con adherencia comprobada), se recomienda añadir alirocumab o evolocumab (Clase I A). El ácido bempedoico es una opción adicional si precisa más descenso o no se dispone de anti-PCSK9 (IIa C).'
      : 'Si sigue fuera de objetivo con estatina máxima tolerada y ezetimiba, valorar alirocumab o evolocumab según riesgo y descenso necesario. Bempedoico es una opción adicional en riesgo alto/muy alto (IIa C).');
  } else if (i.onTreatment && (i.therapy === 'unknown' || i.therapy === 'other')) steps.push('Identificar la pauta actual antes de añadir fármacos. Evitar duplicidades y comparar el descenso adicional necesario con la respuesta real.');
  else steps.push('Si la estatina máxima tolerada no alcanza el objetivo, añadir ezetimiba. Si persiste el déficit, valorar alirocumab/evolocumab y/o ácido bempedoico según riesgo y reducción necesaria. No existe una secuencia obligatoria que exija bempedoico antes de alirocumab/evolocumab.');
  if (i.tolerance === 'partial') steps.push('Intolerancia parcial: conservar la dosis de estatina tolerada y completar el descenso con terapia no estatínica.');
  if (acsStep) steps.unshift(acsStep);
  return { blocked: false, title: 'Ruta terapéutica orientativa', steps };
}
