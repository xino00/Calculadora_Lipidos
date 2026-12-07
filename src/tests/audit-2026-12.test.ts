import { describe, expect, it, vi } from 'vitest';
import { EMPTY, type ClinicalInput } from '../clinical/types';
import { assessRisk } from '../clinical/risk';
import { MG_PER_MMOL, displayManualScore } from '../clinical/score2';
import { REDUCTION_CUT, calculateTarget, ldlCuts } from '../clinical/targets';
import { treatmentThreshold } from '../clinical/thresholds';
import { interpretLpa } from '../clinical/lpa';
import { MIN_EXPECTED_STATIN_RESPONSE, REGIMENS, acsNaiveStep, availableRegimens, dialysisGuidance, observedResponse, simulateRegimen, treatmentPlan } from '../clinical/medications';
import { DRUG_GROUPS } from '../clinical/drugs';
import { EMPTY_NOTE, STATIN_OPTIONS, buildNote, chooseAction, chosenDrugs, defaultControl, missingRegimenComponents, noteAlertLines, noteCautions, type NoteChoices } from '../clinical/note';
import { rxAlerts, rxBlockReason } from '../clinical/safety';
import { formatForThreshold, isAmbiguousThousands, parseNumber } from '../clinical/format';
import { copyText } from '../clipboard';

/* Synthetic cases for the clinical and technical audit of 02/12/2026 (P0 → P2). No patient data. */

const evaluate = (d: ClinicalInput) => {
  const risk = assessRisk(d);
  const target = risk.category ? calculateTarget(risk.category, d.baseline, d.onTreatment ? d.current : d.baseline, d.secondary && d.recurrentOrPolyvascular && d.consider40) : null;
  return { risk, target };
};
const note = (d: ClinicalInput, c: Partial<NoteChoices> = {}, regimen: Parameters<typeof buildNote>[5] = null) => {
  const { risk, target } = evaluate(d);
  return buildNote(d, risk, target, { ...EMPTY_NOTE, ...c }, false, regimen);
};
const secondary = (o: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 62, secondary: true, baseline: 160, ...o });
const calc = (o: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 65, scoreMode: 'calc', sex: 'male', smoker: true, sbp: 150, totalChol: 7 * MG_PER_MMOL, hdl: 1.0 * MG_PER_MMOL, region: 'high', ...o });

describe('P0.1 Rosuvastatina y aclaramiento de creatinina (ficha técnica 4.2–4.3)', () => {
  it.each([
    ['rosuva-5', 29.9, true], ['rosuva-5', 30, false], ['rosuva-20', 29, true], ['rosuva-10', 45, false],
    ['rosuva-40', 59.9, true], ['rosuva-40', 60, false], ['rosuva-40', 25, true], ['atorva-80', 10, false], ['simva-40', 10, false],
  ] as const)('%s con aclaramiento %s → bloqueada: %s', (id, creatinineClearance, blocked) => {
    expect(rxBlockReason(id, { creatinineClearance }) !== null).toBe(blocked);
  });
  it.each([null, undefined, -1, 0, NaN, Infinity, 301])('sin aclaramiento válido (%s), la dosis queda pendiente', creatinineClearance => {
    const d = secondary({ ckd: true, egfr: 89, creatinineClearance });
    const c = { ...EMPTY_NOTE, statin: 'rosuva-40', eze: true };
    expect(rxBlockReason(c.statin, d)).toMatch(/Verifica el aclaramiento/);
    expect(rxAlerts(c, d)[0].level).toBe('unverified');
    expect(chosenDrugs(c, d).map(o => o.id)).toEqual(['eze-10']);
    expect(note(d, c, 'high-eze')).toContain('Pendiente: rosuvastatina 40 mg no incluida en el plan');
    expect(note(d, c, 'high-eze')).not.toContain('rosuvastatina 40 mg/24 h');
  });
  it('usa el aclaramiento con o sin ERC y nunca usa el FGe como sustituto', () => {
    expect(rxBlockReason('rosuva-5', { ckd: false, egfr: 90, creatinineClearance: 29 })).toMatch(/contraindicada/);
    expect(rxBlockReason('rosuva-40', { ckd: true, egfr: 25, creatinineClearance: 70 })).toBeNull();
    expect(rxBlockReason('rosuva-5', { ckd: true, egfr: 25 })).toMatch(/Verifica/);
    expect(rxBlockReason('atorva-40', { egfr: 90 })).toBeNull();
  });
  it('la opción contraindicada no llega al plan ni a la combinación y queda explicada en la nota', () => {
    const d = secondary({ ckd: true, egfr: 60, creatinineClearance: 25 });
    const c = { ...EMPTY_NOTE, statin: 'rosuva-40', eze: true };
    expect(chosenDrugs(c, d).map(o => o.id)).toEqual(['eze-10']);
    expect(missingRegimenComponents(c, 'high-eze', d)).toEqual(['high']);
    const text = note(d, c, 'high-eze');
    expect(text).not.toContain('rosuvastatina 40 mg/24 h');
    expect(text).toContain('Alerta: rosuvastatina 40 mg no incluida en el plan: contraindicada con el aclaramiento de creatinina introducido (25 mL/min).');
    expect(text).toContain('Plan (borrador incompleto): falta concretar estatina de alta intensidad');
  });
  it('Aclaramiento 30–<60: puede mantener 20 mg ya tolerados y recuerda que la dosis inicial sería 5 mg', () => {
    const d = secondary({ creatinineClearance: 45, onTreatment: true, current: 70, therapy: 'statin' });
    expect(chosenDrugs({ ...EMPTY_NOTE, statin: 'rosuva-20' }, d).map(o => o.id)).toEqual(['rosuva-20']);
    expect(noteCautions({ ...EMPTY_NOTE, statin: 'rosuva-20' }, d).some(t => t.includes('recomienda 5 mg'))).toBe(true);
    expect(note(d, { ...EMPTY_NOTE, statin: 'rosuva-20' })).toContain('si se inicia, se recomiendan 5 mg');
  });
  it('FGe <30: simvastatina >10 mg con precaución; pitavastatina 4 mg no recomendada (ficha técnica 4.2)', () => {
    const d = { tolerance: 'full' as const, ckd: true, egfr: 25 };
    expect(rxAlerts({ statin: 'simva-20', ba: false }, d).some(a => a.text.includes('>10 mg/día'))).toBe(true);
    expect(rxAlerts({ statin: 'pitava-4', ba: false }, d).some(a => a.text.includes('no recomendada'))).toBe(true);
    expect(rxAlerts({ statin: 'pitava-2', ba: false }, d)).toEqual([]);
  });
  it('la contraindicación aparece la primera en pantalla', () => {
    expect(noteCautions({ ...EMPTY_NOTE, statin: 'rosuva-10' }, { tolerance: 'full', ckd: true, egfr: 75, creatinineClearance: 20 })[0]).toMatch(/^Rosuvastatina contraindicada a cualquier dosis/);
  });
});

describe('P0.2 Ácido bempedoico (CIMA Nilemdo 4.2–4.6)', () => {
  it('simvastatina 40 mg + bempedoico: aviso crítico en pantalla y en la nota copiada (40 mg solo por excepción; >40 contraindicado)', () => {
    const c = { ...EMPTY_NOTE, statin: 'simva-40', ba: true, simvastatin40BempedoicVerified: true };
    const d = secondary({ onTreatment: true, current: 84, therapy: 'statin' });
    expect(noteCautions(c, d)[0]).toMatch(/^Simvastatina 40 mg \+ ácido bempedoico/);
    expect(note(d, c)).toContain('Precaución: Simvastatina 40 mg con ácido bempedoico: solo bajo la excepción de ficha técnica (habitual ≤20 mg/día).');
  });
  it('simvastatina 20 mg + bempedoico no genera alerta de interacción', () => {
    expect(noteAlertLines({ ...EMPTY_NOTE, statin: 'simva-20', ba: true }, 'full')).toEqual([]);
  });
  it('la precaución del catálogo cubre gota y embarazo; la lactancia ya no figura como contraindicación en la ficha vigente', () => {
    const caution = DRUG_GROUPS.ba.options[0].caution;
    expect(caution).toMatch(/gota/);
    expect(caution).toMatch(/embarazo/);
    expect(caution).not.toMatch(/lactancia/);
  });
  it('FGe <30: aviso de datos limitados', () => {
    expect(noteCautions({ ...EMPTY_NOTE, ba: true }, { tolerance: 'full', ckd: true, egfr: 20 }).some(t => t.includes('datos limitados'))).toBe(true);
  });
  it('embarazo y lactancia siguen bloqueando la selección de fármacos', () => {
    for (const key of ['pregnancy', 'lactation'] as const) expect(chosenDrugs({ ...EMPTY_NOTE, ba: true }, secondary({ [key]: true }))).toEqual([]);
  });
});

describe('P0.3 VIH: indicación (ESC/EAS 2025) e interacciones del TAR', () => {
  it.each([[40, 'recommended'], [39, 'lifestyle']] as const)('prevención primaria, %s años, riesgo bajo y LDL 80 → %s', (age, level) => {
    expect(treatmentThreshold('low', 80, false, { age, hiv: true }).level).toBe(level);
  });
  it('sin categoría de riesgo, la ruta lo recuerda en lugar de quedarse muda', () => {
    const plan = treatmentPlan({ ...EMPTY, age: 45, hiv: true }, null, null);
    expect(plan.blocked).toBe(true);
    expect(plan.steps.some(s => s.startsWith('VIH ≥40 años en prevención primaria'))).toBe(true);
  });
  it('simvastatina: aviso crítico en pantalla y en la nota, también en prevención secundaria', () => {
    const d = secondary({ hiv: true });
    expect(noteCautions({ ...EMPTY_NOTE, statin: 'simva-20' }, d)[0]).toContain('contraindicada con inhibidores de la proteasa del VIH');
    expect(note(d, { statin: 'simva-20' })).toContain('Precaución: VIH: comprobar TAR; simvastatina contraindicada con inhibidores de la proteasa del VIH o cobicistat.');
  });
  it('atorvastatina/rosuvastatina: aviso de ajuste con inhibidores de la proteasa potenciados', () => {
    expect(rxAlerts({ statin: 'atorva-40', ba: false }, { hiv: true }).map(a => a.level)).toEqual(['caution']);
  });
  it('pitavastatina y pravastatina no generan aviso VIH', () => {
    for (const statin of ['pitava-2', 'pitava-4', 'prava-40']) expect(rxAlerts({ statin, ba: false }, { hiv: true })).toEqual([]);
  });
  it('pitavastatina y pravastatina están en el catálogo de intensidad moderada (AHA/ACC 2018, tabla 3) y se excluyen con intolerancia completa', () => {
    const names = DRUG_GROUPS.moderate.options.map(o => o.name);
    expect(names).toEqual(expect.arrayContaining(['Pitavastatina', 'Pravastatina']));
    expect(STATIN_OPTIONS.filter(o => ['Pitavastatina', 'Pravastatina'].includes(o.drug)).every(o => o.group === 'moderate')).toBe(true);
    expect(availableRegimens('none').every(r => !r.components.some(c => c === 'moderate' || c === 'high'))).toBe(true);
    expect(chosenDrugs({ ...EMPTY_NOTE, statin: 'pitava-4' }, 'none')).toEqual([]);
  });
});

describe('P0.4 Diálisis: iniciar frente a continuar (ESC/EAS 2019)', () => {
  it('sin ECVA ni tratamiento previo: no iniciar estatina (III A)', () => {
    const d: ClinicalInput = { ...EMPTY, age: 60, dialysis: true, scoreMode: 'manual', score: 5, scoreConfirmed: true, baseline: 150 };
    expect(dialysisGuidance(d)?.title).toBe('Diálisis sin ECVA: no iniciar estatina');
    const plan = treatmentPlan(d, calculateTarget('moderate', 150, 150));
    expect(plan.blocked).toBe(true);
    expect(plan.steps[0]).toContain('III A');
    const text = note(d, { statin: 'atorva-20' });
    expect(text).toContain('Plan: no se inicia estatina (diálisis sin ECVA; ESC/EAS 2019, III A).');
    expect(text).not.toContain('atorvastatina');
    expect(text).not.toContain('Control:');
  });
  it('con tratamiento previo: considerar mantener (IIa C)', () => {
    const d = secondary({ dialysis: true, onTreatment: true, current: 90, therapy: 'statin' });
    expect(treatmentPlan(d, calculateTarget('very-high', 160, 90)).steps[0]).toContain('IIa C');
  });
  it('con ECVA sin tratamiento previo: decisión individual', () => {
    expect(dialysisGuidance(secondary({ dialysis: true }))?.plan).toContain('valoración individual');
  });
  it('si además hay embarazo, lactancia o hepatopatía activa, prevalece el bloqueo genérico', () => {
    expect(dialysisGuidance(secondary({ dialysis: true, pregnancy: true }))).toBeNull();
  });
});

describe('P1.1 PA ≥180/110 y factores aislados como suelo («al menos alto»)', () => {
  it.each([[109, false], [110, true]] as const)('PA diastólica %s mmHg en el cálculo → criterio aislado: %s', (dbp, raised) => {
    const r = assessRisk(calc({ age: 45, smoker: false, sbp: 150, totalChol: 5 * MG_PER_MMOL, hdl: 1.4 * MG_PER_MMOL, region: 'low', dbp }));
    expect(r.reasons.some(x => x.startsWith('PA diastólica ≥110'))).toBe(raised);
    if (raised) expect(r.category).toBe('high');
  });
  it('PA diastólica ≥ sistólica o no entera se ignora', () => {
    expect(assessRisk(calc({ sbp: 120, dbp: 125 })).reasons.some(x => x.startsWith('PA diastólica'))).toBe(false);
    expect(assessRisk(calc({ dbp: 112.5 })).reasons.some(x => x.startsWith('PA diastólica'))).toBe(false);
  });
  it('mismo paciente, misma categoría tanto si la PA ≥180 se calcula como si se marca la casilla', () => {
    const viaCalc = assessRisk(calc({ sbp: 185 }));
    const viaCheckbox = assessRisk(calc({ sbp: 185, severeRiskFactor: true }));
    expect(viaCalc.category).toBe('very-high');
    expect(viaCheckbox.category).toBe('very-high');
    expect(viaCheckbox.scoreEligible).toBe(true);
  });
  it('LDL basal ≥190 con SCORE2 ≥20 % → muy alto; con SCORE2 bajo → alto', () => {
    expect(assessRisk(calc({ baseline: 200 })).category).toBe('very-high');
    expect(assessRisk({ ...EMPTY, age: 45, scoreMode: 'manual', score: 1, scoreConfirmed: true, baseline: 200 }).category).toBe('high');
  });
  it('factor aislado sin SCORE2 introducido mantiene al menos alto sin quedar pendiente', () => {
    const r = assessRisk({ ...EMPTY, age: 50, scoreMode: 'manual', severeRiskFactor: true });
    expect(r.category).toBe('high'); expect(r.pendingCode).toBeNull();
  });
  it('con diabetes, ERC, HF, imagen o ECVA el SCORE2 sigue excluido', () => {
    expect(assessRisk(calc({ severeRiskFactor: true, diabetes: 'type2', diabetesDuration: 3, diabetesRiskFactors: 0, age: 45 })).scoreEligible).toBe(false);
  });
});

describe('P1.2 Objetivo dual: min(umbral, basal × 0,5) y desigualdades exactas', () => {
  it('riesgo alto con basal 110: umbral conjunto ≤55, no <70', () => {
    const t = calculateTarget('high', 110, 60);
    expect(t.effectiveTarget).toBe(55); expect(t.operator).toBe('≤'); expect(t.overall).toBe('not-met');
    expect(calculateTarget('high', 110, 55).overall).toBe('met');
    expect(calculateTarget('high', 110, 55.1).overall).toBe('not-met');
    expect(ldlCuts(t)).toEqual([70, 55]);
    expect(note({ ...EMPTY, age: 60, familial: 'isolated', onTreatment: true, baseline: 110, current: 60, therapy: 'statin' })).toContain('(umbral conjunto ≤55 mg/dL)');
  });
  it.each([['high', 70], ['very-high', 55]] as const)('%s: %s no cumple el objetivo estricto', (cat, v) => expect(calculateTarget(cat, 400, v).absoluteMet).toBe(false));
  it('reducción exacta del 50,0 % cumple, también con decimales', () => {
    expect(calculateTarget('high', 140, 70).reductionMet).toBe(true);
    expect(calculateTarget('high', 140, 70).overall).toBe('not-met');
    expect(calculateTarget('high', 110.2, 55.1).reductionMet).toBe(true);
    expect(calculateTarget('very-high', 101, 50.5).overall).toBe('met');
    expect(calculateTarget('very-high', 101, 50.51).reductionMet).toBe(false);
  });
  it('el redondeo en pantalla no cruza ningún umbral (absoluto, conjunto ni 50 %)', () => {
    expect(formatForThreshold(69.96, ldlCuts(calculateTarget('high', 110, 69.96)))).toBe('69,96');
    expect(formatForThreshold(55.04, ldlCuts(calculateTarget('high', 110, 55.04)))).toBe('55,04');
    expect(formatForThreshold((1 - 50.04 / 100) * 100, REDUCTION_CUT)).toBe('49,96');
  });
});

describe('P1.3 Tratados sin basal e hiporrespuesta', () => {
  const treated = (o: Partial<ClinicalInput>) => secondary({ onTreatment: true, therapy: 'statin', ...o });
  it('sin basal: no hay simulación ni se reconstruye el basal; el objetivo absoluto sí se evalúa', () => {
    expect(simulateRegimen(null, 'high-eze')).toBeNull();
    const t = calculateTarget('very-high', null, 80);
    expect(t.baselineUnknown).toBe(true); expect(t.overall).toBe('not-met');
  });
  it('descenso observado menor que el de una estatina moderada → aviso en la ruta', () => {
    const d = treated({ current: 150 });
    expect(observedResponse(d)?.warning).toContain('Descenso observado con la pauta actual: 6,3 %');
    expect(treatmentPlan(d, calculateTarget('very-high', 160, 150), 'very-high').steps[0]).toMatch(/^Descenso observado/);
  });
  it(`descenso exacto del ${MIN_EXPECTED_STATIN_RESPONSE} % o mayor no avisa`, () => {
    expect(observedResponse(treated({ current: 112 }))?.warning).toBeNull();
    expect(observedResponse(treated({ current: 90 }))?.warning).toBeNull();
  });
  it('LDL actual mayor que el basal → aviso de datos inconsistentes, también sin pauta identificada', () => {
    expect(observedResponse(treated({ current: 180, therapy: 'unknown' }))?.warning).toMatch(/supera el basal/);
  });
  it('sin pauta estatínica identificada o sin tratamiento no se juzga la respuesta', () => {
    expect(observedResponse(treated({ current: 150, therapy: 'unknown' }))?.warning).toBeNull();
    expect(observedResponse(secondary())).toBeNull();
  });
});

describe('P1.4 SCA: tratado frente a naive', () => {
  const t = calculateTarget('very-high', 110, 110);
  it('naive con basal 100: la estatina sola llegaría a ≈50 (<55)', () => expect(acsNaiveStep(100, calculateTarget('very-high', 100, 100))).toContain('por debajo de <55 mg/dL'));
  it('naive con basal 110: ≈55 no cumple <55 → combinación desde el ingreso (IIa B)', () => {
    const step = acsNaiveStep(110, t);
    expect(step).toContain('≈55 mg/dL, sin alcanzar <55 mg/dL'); expect(step).toContain('+ ezetimiba desde el ingreso (IIa B)');
  });
  it('naive sin basal: no estima', () => expect(acsNaiveStep(null, t)).toContain('Sin LDL basal no puede estimarse'));
  it('tratado fuera de objetivo: intensificar durante el ingreso (I C)', () => {
    const d = secondary({ acuteCoronary: true, onTreatment: true, current: 90, therapy: 'statin' });
    expect(treatmentPlan(d, calculateTarget('very-high', 160, 90), 'very-high').steps[0]).toBe('SCA: intensificar durante el ingreso si ya recibía tratamiento hipolipemiante (I C); seguir el protocolo hospitalario.');
  });
  it('la ruta del SCA naive aparece primero', () => {
    expect(treatmentPlan(secondary({ acuteCoronary: true, baseline: 150 }), calculateTarget('very-high', 150, 150), 'very-high').steps[0]).toMatch(/^SCA sin tratamiento previo/);
  });
});

describe('P1.5 Diabetes: hueco de la tabla 3', () => {
  const dm = (o: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 55, diabetes: 'type2', diabetesDuration: 5, diabetesFactors: [], diabetesRiskFactors: 0, ...o });
  it('DM2 ≥50 años, <10 años, sin LOD y «Ninguno» → pendiente de juicio clínico, nunca «moderado»', () => {
    const r = assessRisk(dm());
    expect(r.category).toBeNull(); expect(r.pendingCode).toBe('judgement-dm'); expect(r.requiresJudgement).toBe(true);
    expect(r.notices.some(n => n.includes('«Edad avanzada»'))).toBe(true);
  });
  it('DM1 ≥35 años en la misma situación → pendiente', () => expect(assessRisk(dm({ diabetes: 'type1', age: 35 })).pendingCode).toBe('judgement-dm'));
  it('si se marca la edad como factor mayor → alto', () => expect(assessRisk(dm({ diabetesFactors: ['age'], diabetesRiskFactors: 1 })).category).toBe('high'));
  it.each([[{ age: 49 }, 'moderate'], [{ diabetes: 'type1', age: 34 }, 'moderate'], [{ organDamage: true }, 'very-high']] as const)('%j → %s', (o, cat) => expect(assessRisk(dm(o)).category).toBe(cat));
  it('el profesional puede fijar la categoría con motivo', () => {
    expect(assessRisk(dm({ reclassified: 'high', reclassificationReason: 'Edad como factor mayor' })).category).toBe('high');
  });
});

describe('P1.6 Lp(a): simetría de umbrales y valores muy elevados', () => {
  it.each([[50, 'mg/dL'], [105, 'nmol/L']] as const)('%s %s exacto → «en el umbral» en ambas unidades', (v, u) => expect(interpretLpa(v, u).level).toBe('boundary'));
  it.each([[180, 'mg/dL', 'high'], [180.1, 'mg/dL', 'very-high'], [430, 'nmol/L', 'high'], [430.1, 'nmol/L', 'very-high']] as const)('%s %s → %s', (v, u, level) => expect(interpretLpa(v, u).level).toBe(level));
  it('Lp(a) muy elevada se refleja en la nota sin reclasificar', () => {
    const d: ClinicalInput = { ...EMPTY, age: 50, scoreMode: 'manual', score: 1, scoreConfirmed: true, baseline: 100, lpa: 200 };
    expect(assessRisk(d).category).toBe('low');
    expect(note(d)).toContain('Lp(a): 200 mg/dL, muy elevada');
  });
});

describe('P1.7 Cardiotoxicidad: estatina IIa sin forzar el objetivo', () => {
  it('riesgo bajo: considerar estatina (IIa B) pero objetivo <116', () => {
    const d: ClinicalInput = { ...EMPTY, age: 50, cardiotoxicity: true, scoreMode: 'manual', score: 1, scoreConfirmed: true, baseline: 100 };
    const { risk, target } = evaluate(d);
    expect(risk.category).toBe('low'); expect(target?.absoluteTarget).toBe(116);
    expect(treatmentThreshold('low', 100, false, { age: 50, cardiotoxicity: true }).strength).toBe('Clase IIa · evidencia B');
  });
});

describe('P1.8 Objetivo opcional <40 mg/dL (IIb)', () => {
  it('solo con prevención secundaria + recurrencia/polivascular + activación explícita', () => {
    const base = secondary({ onTreatment: true, current: 45, therapy: 'statin' });
    expect(evaluate({ ...base, recurrentOrPolyvascular: true }).target?.absoluteTarget).toBe(55);
    expect(evaluate({ ...base, consider40: true }).target?.absoluteTarget).toBe(55);
    const on = { ...base, recurrentOrPolyvascular: true, consider40: true };
    expect(evaluate(on).target?.absoluteTarget).toBe(40);
    expect(note(on)).toContain('Objetivo: <40 mg/dL y reducción ≥50 % desde el basal (opcional, IIb); no alcanzado');
  });
});

describe('P1.9 Catálogo y escenarios', () => {
  it('porcentajes documentados de la figura 2 (bloqueados frente a cambios accidentales)', () => {
    expect(Object.fromEntries(REGIMENS.map(r => [r.id, r.reduction]))).toEqual({
      moderate: 30, high: 50, eze: 20, ba: 23, 'eze-ba': 38, 'high-eze': 60, 'high-ba': 58, 'high-eze-ba': 68,
      pcsk9: 60, 'pcsk9-eze': 70, 'pcsk9-eze-ba': 75, 'high-pcsk9': 75, 'high-eze-pcsk9': 80, all: 86,
    });
  });
  it('inclisirán queda fuera del catálogo de forma deliberada', () => {
    const all = Object.values(DRUG_GROUPS).flatMap(g => g.options.map(o => o.name.toLowerCase()));
    expect(all.some(n => n.includes('inclisir'))).toBe(false);
  });
});

describe('Paciente ya tratado sin LDL basal (caso clínico 2)', () => {
  it('no muestra «Faltan datos para valorar el inicio» si ya recibe tratamiento y hay categoría', () => {
    const t = treatmentThreshold('very-high', null, false, { age: 50, onTreatment: true });
    expect(t.title).toBe('Ya recibe tratamiento: ajustar según el objetivo');
    expect(t.level).toBe('individualize');
  });
  it('sin tratamiento o sin categoría sigue pidiendo los datos de inicio', () => {
    expect(treatmentThreshold('very-high', null, false, { age: 50 }).level).toBe('unknown');
    expect(treatmentThreshold(null, null, false, { age: 50, onTreatment: true }).level).toBe('unknown');
  });
  it('con LDL basal conocido se aplica la tabla de inicio aunque esté tratado', () => {
    expect(treatmentThreshold('very-high', 160, false, { age: 50, onTreatment: true }).level).toBe('recommended');
  });
  it('la ruta del caso (DM2 + ≥3 factores, ERC G3a, simvastatina 20, LDL 136, sin basal) no queda bloqueada', () => {
    const d: ClinicalInput = { ...EMPTY, age: 50, diabetes: 'type2', diabetesDuration: 7, diabetesFactors: ['hypertension', 'dyslipidemia', 'smoking', 'obesity'], diabetesRiskFactors: 4, ckd: true, egfr: 52, onTreatment: true, current: 136, therapy: 'statin' };
    const { risk, target } = evaluate(d);
    expect(risk.category).toBe('very-high');
    expect(target?.requiredAbsolute).toBe(81);
    expect(treatmentPlan(d, target, risk.category).blocked).toBe(false);
  });
});

describe('Gota o hiperuricemia y ácido bempedoico (caso clínico 3)', () => {
  const luisa = secondary({ age: 58, diabetes: 'type2', onTreatment: true, therapy: 'statin-eze', tolerance: 'partial', current: 81, gout: true });
  it('es precaución, no contraindicación: el bempedoico sigue en el plan', () => {
    const c = { ...EMPTY_NOTE, statin: 'simva-20', eze: true, ba: true };
    expect(chosenDrugs(c, luisa).map(o => o.id)).toEqual(['simva-20', 'eze-10', 'ba-180']);
    expect(rxAlerts(c, luisa).find(a => a.text.startsWith('Antecedente de gota'))?.level).toBe('caution');
    expect(noteCautions(c, luisa).some(t => t.includes('no contraindica el ácido bempedoico'))).toBe(true);
    const text = note(luisa, c);
    expect(text).toContain('Plan: se ajusta a simvastatina 20 mg/24 h v.o. (noche) + ezetimiba 10 mg/24 h v.o. + ácido bempedoico 180 mg/24 h v.o.');
    expect(text).toContain('Precaución: Ácido bempedoico con antecedente de gota/hiperuricemia: vigilar ácido úrico; suspender si hiperuricemia con síntomas de gota.');
  });
  it('sin bempedoico o sin antecedente no hay aviso de gota', () => {
    expect(noteAlertLines({ ...EMPTY_NOTE, statin: 'simva-20', eze: true, pcsk9: 'evolo-140' }, luisa)).toEqual([]);
    expect(noteAlertLines({ ...EMPTY_NOTE, ba: true }, { ...luisa, gout: false })).toEqual([]);
  });
  it('el caso sale fuera de objetivo por 26 mg/dL (32,1 %; ≈33 % para quedar por debajo de 55)', () => {
    const { target } = evaluate(luisa);
    expect(target?.requiredAbsolute).toBe(26);
    expect(target?.requiredPercent).toBeCloseTo(32.1, 1);
  });
});

describe('P2.2 Entrada numérica: separador de miles ambiguo', () => {
  it.each([['1.200', true], ['1,200', true], ['105,5', false], ['0,125', false], ['1000', false], ['12.5', false]] as const)('%s ambiguo: %s', (raw, amb) => expect(isAmbiguousThousands(raw)).toBe(amb));
  it.each([['1.200', NaN], ['1,25', 1.25], ['0,125', 0.125], ['1200', 1200], ['1,5', 1.5]] as const)('%s → %s', (raw, value) => {
    const parsed = parseNumber(raw);
    if (Number.isNaN(value)) expect(Number.isNaN(parsed)).toBe(true); else expect(parsed).toBe(value);
  });
});

describe('P2.3 SCORE2 manual: el texto nunca cruza un corte', () => {
  it.each([[1.996, 1.99, 'low'], [9.996, 9.99, 'moderate'], [19.996, 19.99, 'high'], [2, 2, 'moderate'], [12.4, 12.4, 'high']] as const)('%s %% → muestra %s y clasifica %s', (score, shown, cat) => {
    expect(displayManualScore(score)).toBe(shown);
    const r = assessRisk({ ...EMPTY, age: 55, scoreMode: 'manual', score, scoreConfirmed: true });
    expect(r.category).toBe(cat); expect(r.score).toBe(shown);
    expect(r.reasons[0]).toContain(`${String(shown).replace('.', ',')} %`);
  });
});

describe('P2.4 Nota: acción, control y tolerancia', () => {
  const d = secondary({ onTreatment: true, current: 82, therapy: 'statin' });
  it('cambiar a «mantener» desmarca el control aunque se hubiera marcado a mano', () => {
    const c = chooseAction({ ...EMPTY_NOTE, control: true }, 'keep');
    expect(c.control).toBeNull();
    const { risk, target } = evaluate(d);
    expect(defaultControl(d, risk, target, c)).toBe(false);
    expect(buildNote(d, risk, target, c)).not.toContain('Control:');
    expect(buildNote(d, risk, target, chooseAction(c, 'change'))).toContain('Control: perfil lipídico en 4–6 semanas.');
  });
  it('intolerancia parcial con alta intensidad: aviso de dosis tolerada; completa: sin estatinas', () => {
    expect(noteCautions({ ...EMPTY_NOTE, statin: 'atorva-80' }, { ...d, tolerance: 'partial' }).some(t => t.startsWith('Intolerancia parcial'))).toBe(true);
    expect(noteCautions({ ...EMPTY_NOTE, statin: 'atorva-20' }, { ...d, tolerance: 'partial' })).toEqual([]);
    expect(chosenDrugs({ ...EMPTY_NOTE, statin: 'atorva-80' }, { ...d, tolerance: 'none' })).toEqual([]);
  });
});

describe('P2.5 Aviso de cortes fijos por edad y portapapeles', () => {
  const cut = (age: number) => assessRisk({ ...EMPTY, age, scoreMode: 'manual', score: 5, scoreConfirmed: true }).notices.some(n => n.startsWith('Cortes fijos 2/10/20 %'));
  it.each([[45, true], [49, true], [50, false], [69, false], [70, true], [85, true]] as const)('%s años con SCORE2 → aviso: %s', (age, shown) => expect(cut(age)).toBe(shown));
  it('sin SCORE2 (prevención secundaria) no hay aviso', () => expect(assessRisk(secondary({ age: 45 })).notices.some(n => n.startsWith('Cortes fijos'))).toBe(false));
  it('Clipboard API disponible → copiado', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyText('nota', { clipboard: { writeText } })).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('nota');
  });
  it('sin Clipboard API (http://) → selecciona y usa la copia clásica', async () => {
    const select = vi.fn();
    expect(await copyText('nota', { clipboard: null, select, execCopy: () => true })).toBe('copied');
    expect(select).toHaveBeenCalled();
  });
  it('si todo falla, deja el texto seleccionado para copiar a mano', async () => {
    const select = vi.fn();
    expect(await copyText('nota', { clipboard: { writeText: () => Promise.reject(new Error('denegado')) }, select, execCopy: () => { throw new Error('no'); } })).toBe('selected');
    expect(select).toHaveBeenCalled();
  });
});
