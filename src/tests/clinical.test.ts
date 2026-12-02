import { describe, expect, it } from 'vitest';
import { RANK, assessRisk, classifyScore, missingScoreInputs, pendingReason, scoreModel } from '../clinical/risk';
import { MG_PER_MMOL, calculateScore2, calculateScore2Exact, displayScore2, uncalibratedScore2 } from '../clinical/score2';
import { EMPTY, type ClinicalInput, type RiskCategory } from '../clinical/types';
import { calculateTarget } from '../clinical/targets';
import { treatmentThreshold } from '../clinical/thresholds';
import { interpretLpa } from '../clinical/lpa';
import { REGIMENS, simulateRegimen, treatmentPlan } from '../clinical/medications';
import { formatForThreshold, parseNumber } from '../clinical/format';
const patient = (overrides: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 55, scoreMode: 'manual', ...overrides });
const calc = (overrides: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 50, scoreMode: 'calc', sex: 'male', smoker: true, sbp: 140, totalChol: 5.5 * MG_PER_MMOL, hdl: 1.3 * MG_PER_MMOL, ...overrides });

describe('SCORE2: límites ESC/EAS 2025, tabla 3', () => {
  it.each([[0, 'low'], [1.999, 'low'], [2, 'moderate'], [9.999, 'moderate'], [10, 'high'], [19.999, 'high'], [20, 'very-high'], [100, 'very-high']] as const)('%s %% → %s', (score, expected) => expect(classifyScore(score)).toBe(expected));
  it.each([-1, 100.1, NaN, Infinity])('rechaza %s', value => expect(() => classifyScore(value)).toThrow());
  it.each([[39, null], [40, 'SCORE2'], [69, 'SCORE2'], [70, 'SCORE2-OP'], [89, 'SCORE2-OP'], [90, null], [null, null], [40.5, null]] as const)('modelo a los %s años', (age, expected) => expect(scoreModel(age)).toBe(expected));
  it('no cambia el corte 10 % según edad ni región', () => {
    for (const age of [45, 60, 75]) for (const region of ['low', 'moderate', 'high', 'very-high'] as const) expect(assessRisk(patient({ age, region, score: 10, scoreConfirmed: true })).category).toBe('high');
  });
  it('no interpreta un SCORE sin confirmación de origen', () => expect(assessRisk(patient({ score: 20 })).category).toBeNull());
  it('bloquea SCORE bajo tratamiento, acepta solo resultado previo documentado', () => {
    const p = patient({ onTreatment: true, score: 10, scoreConfirmed: true });
    expect(assessRisk(p).category).toBeNull();
    expect(assessRisk({ ...p, scorePretreatment: true }).category).toBe('high');
  });
  it.each([null, 17, 111, 35.5, NaN])('no clasifica con edad no válida %s', age => expect(assessRisk(patient({ age, secondary: true })).category).toBeNull());
});

describe('SCORE2/SCORE2-OP calculados en la aplicación', () => {
  // Worked examples of the original supplements: ehab309 methods table 4 and ehab312 methods table 3.
  it.each([
    ['male', 'low', 6.3], ['male', 'moderate', 8.1], ['male', 'high', 8.8], ['male', 'very-high', 15.1],
    ['female', 'low', 4.3], ['female', 'moderate', 5.2], ['female', 'high', 7.1], ['female', 'very-high', 14.1],
  ] as const)('ejemplo SCORE2 del suplemento (50 años, fumador, PAS 140, CT 6,3, HDL 1,4): %s, región %s → %s %%', (sex, region, expected) =>
    expect(calculateScore2({ model: 'SCORE2', region, sex, age: 50, smoker: true, sbp: 140, totalChol: 6.3 * MG_PER_MMOL, hdl: 1.4 * MG_PER_MMOL })).toBe(expected));
  it('riesgo sin calibrar de los ejemplos del suplemento', () => {
    const score2 = { model: 'SCORE2', age: 50, smoker: true, sbp: 140, totalChol: 6.3 * MG_PER_MMOL, hdl: 1.4 * MG_PER_MMOL } as const;
    expect(uncalibratedScore2({ ...score2, sex: 'male' })).toBeCloseTo(0.0541, 4); expect(uncalibratedScore2({ ...score2, sex: 'female' })).toBeCloseTo(0.0332, 4);
    const op = { model: 'SCORE2-OP', age: 75, smoker: true, sbp: 140, totalChol: 5.5 * MG_PER_MMOL, hdl: 1.3 * MG_PER_MMOL } as const;
    expect(uncalibratedScore2({ ...op, sex: 'female' })).toBeCloseTo(0.2442, 4); expect(uncalibratedScore2({ ...op, sex: 'male' })).toBeCloseTo(0.2966, 4);
  });
  // Reference: MDCalc SCORE2 (calc 10499) and SCORE2-OP (calc 10503), consulted 21/10/2026 with lipids in mmol/L.
  it.each([
    ['male', 50, true, 140, 5.5, 1.3, 'low', 5.9], ['female', 45, false, 120, 6.0, 1.6, 'low', 1.0], ['male', 65, false, 160, 6.5, 1.0, 'low', 10.8],
    ['female', 62, true, 150, 7.0, 1.2, 'low', 9.2], ['male', 40, true, 130, 5.0, 1.1, 'very-high', 8.0], ['female', 55, false, 135, 6.2, 1.4, 'moderate', 3.2],
    ['male', 58, false, 125, 4.8, 1.5, 'high', 4.7], ['female', 69, true, 170, 5.8, 1.0, 'high', 31.8], ['male', 69, false, 110, 4.0, 2.0, 'moderate', 6.8],
    ['female', 40, true, 178, 7.5, 0.9, 'very-high', 27.0],
    ['male', 75, false, 150, 5.5, 1.3, 'low', 14.6], ['female', 80, true, 140, 6.0, 1.5, 'low', 19.4], ['male', 72, true, 165, 6.5, 1.1, 'moderate', 32.2],
    ['female', 85, false, 130, 4.5, 1.8, 'very-high', 50.5], ['male', 89, false, 120, 5.0, 1.2, 'high', 43.3], ['female', 70, false, 160, 7.0, 1.0, 'high', 20.6],
    ['male', 70, true, 178, 6.0, 0.9, 'very-high', 48.9], ['female', 78, true, 125, 5.2, 1.6, 'moderate', 19.2],
  ] as const)('%s, %s años, fumador %s, PAS %s, CT %s, HDL %s mmol/L, región %s → %s %%', (sex, age, smoker, sbp, tc, hdl, region, expected) =>
    expect(calculateScore2({ model: age < 70 ? 'SCORE2' : 'SCORE2-OP', region, sex, age, smoker, sbp, totalChol: tc * MG_PER_MMOL, hdl: hdl * MG_PER_MMOL })).toBe(expected));
  it('reproduce el ejemplo publicado por U-Prevent (mujer, 55 años, región baja: 3 %)', () =>
    expect(calculateScore2({ model: 'SCORE2', region: 'low', sex: 'female', age: 55, smoker: false, sbp: 140, totalChol: 7 * MG_PER_MMOL, hdl: 1.5 * MG_PER_MMOL })).toBe(3));
  it('clasifica el porcentaje calculado con los cortes de tabla 3', () => { const r = assessRisk(calc()); expect(r.score).toBe(5.9); expect(r.category).toBe('moderate'); });
  it('cambia de SCORE2 a SCORE2-OP entre 69 y 70 años', () => {
    expect(assessRisk(calc({ age: 69 })).reasons[0]).toMatch(/^SCORE2 calculado/); expect(assessRisk(calc({ age: 70 })).reasons[0]).toMatch(/^SCORE2-OP calculado/);
  });
  it.each([39, 90])('no calcula a los %s años', age => expect(assessRisk(calc({ age })).score).toBeNull());
  it.each(['sex', 'smoker', 'sbp', 'totalChol', 'hdl'] as const)('sin %s no calcula ni clasifica', key => {
    const r = assessRisk(calc({ [key]: null })); expect(r.score).toBeNull(); expect(r.category).toBeNull(); expect(missingScoreInputs(calc({ [key]: null }))).toHaveLength(1);
  });
  it('rechaza HDL-c ≥ colesterol total y valores fuera de rango', () => {
    expect(assessRisk(calc({ totalChol: 150, hdl: 150 })).score).toBeNull(); expect(assessRisk(calc({ sbp: 260 })).score).toBeNull();
    expect(() => calculateScore2({ model: 'SCORE2', region: 'low', sex: 'male', age: 50, smoker: false, sbp: 140, totalChol: 150, hdl: 160 })).toThrow();
  });
  it('bajo tratamiento solo calcula con lípidos previos', () => {
    const p = calc({ onTreatment: true }); expect(assessRisk(p).score).toBeNull(); expect(assessRisk(p).category).toBeNull();
    expect(assessRisk({ ...p, scorePretreatment: true }).score).toBe(5.9);
  });
  it('la región recalibra el resultado', () => {
    const scores = (['low', 'moderate', 'high', 'very-high'] as const).map(region => assessRisk(calc({ region })).score!);
    expect(scores).toEqual([...scores].sort((a, b) => a - b)); expect(scores[0]).toBeLessThan(scores[3]);
  });
  it('PAS ≥180 o colesterol total >310 mg/dL elevan al menos a riesgo alto', () => {
    const base = { age: 40, smoker: false };
    expect(RANK[assessRisk(calc({ ...base, sbp: 179 })).category!]).toBeLessThan(RANK.high); expect(assessRisk(calc({ ...base, sbp: 180 })).category).toBe('high');
    expect(RANK[assessRisk(calc({ ...base, totalChol: 310, hdl: 50 })).category!]).toBeLessThan(RANK.high); expect(assessRisk(calc({ ...base, totalChol: 310.1, hdl: 50 })).category).toBe('high');
    expect(assessRisk(calc({ sex: null, sbp: 185 })).category).toBe('high');
  });
  it('en diabetes no usa el cálculo ni los datos ocultos', () => {
    const r = assessRisk(calc({ age: 45, sbp: 185, diabetes: 'type2', diabetesDuration: 5, diabetesRiskFactors: 0 }));
    expect(r.scoreEligible).toBe(false); expect(r.score).toBeNull(); expect(r.category).toBe('moderate');
  });
  it('en modo cálculo ignora un porcentaje manual', () => expect(assessRisk(calc({ sex: null, score: 25, scoreConfirmed: true })).category).toBeNull());
});

describe('Condiciones clínicas y exclusión de SCORE2', () => {
  it.each([
    [{ secondary: true }, 'very-high'], [{ imaging: true }, 'very-high'],
    [{ familial: 'isolated' }, 'high'], [{ familial: 'plus' }, 'very-high'],
    [{ severeRiskFactor: true }, 'high'], [{ baseline: 190 }, 'high'],
    [{ baseline: 189.9 }, 'low'],
  ] as Array<[Partial<ClinicalInput>, RiskCategory]>)('%j → %s', (overrides, expected) => {
    const p = assessRisk(patient({ score: 1, scoreConfirmed: true, ...overrides }));
    expect(p.category).toBe(expected);
    // A markedly elevated single factor or LDL ≥190 is a floor («at least high»): SCORE2 stays eligible (audit P1.1).
    const floorOnly = 'severeRiskFactor' in overrides || 'baseline' in overrides;
    if (expected !== 'low') expect(p.scoreEligible).toBe(floorOnly);
  });
  it.each([[29.9, 'very-high'], [30, 'high'], [59, 'high'], [59.9, 'high'], [60, null], [90, null]] as const)('ERC FG %s', (egfr, expected) => {
    const p = assessRisk(patient({ ckd: true, egfr, score: 1, scoreConfirmed: true }));
    expect(p.category).toBe(expected); expect(p.scoreEligible).toBe(false);
  });
  it('un FG aislado no activa ERC', () => expect(assessRisk(patient({ egfr: 20, score: 1, scoreConfirmed: true })).category).toBe('low'));
  it('ERC incompleta no permite asumir riesgo menor', () => expect(assessRisk(patient({ ckd: true, egfr: null, familial: 'isolated' })).category).toBeNull());
  it('ASCVD clínica tiene prioridad sobre datos renales incompletos', () => expect(assessRisk(patient({ ckd: true, secondary: true })).category).toBe('very-high'));
  it('DM no usa SCORE2 aunque sea de 25 %', () => expect(assessRisk(patient({ age: 45, diabetes: 'type2', diabetesDuration: 5, diabetesRiskFactors: 0, score: 25, scoreConfirmed: true })).category).toBe('moderate'));
  it.each([
    [{ organDamage: true }, 'very-high'], [{ diabetesRiskFactors: 3 }, 'very-high'],
    [{ diabetesRiskFactors: 2 }, 'high'], [{ diabetesRiskFactors: 1 }, 'high'],
    [{ diabetesDuration: 10 }, 'high'], [{ diabetesDuration: 9.9 }, 'moderate'],
    [{ age: 50 }, null], [{ age: 49 }, 'moderate'],
    [{ diabetes: 'type1', age: 34 }, 'moderate'], [{ diabetes: 'type1', age: 35 }, null],
  ] as Array<[Partial<ClinicalInput>, RiskCategory | null]>)('diabetes %j → %s', (overrides, expected) => {
    expect(assessRisk(patient({ age: 45, diabetes: 'type2', diabetesDuration: 5, diabetesRiskFactors: 0, ...overrides })).category).toBe(expected);
  });
  it('DM1 precoz precisa >20 años, no ≥20', () => {
    const p = patient({ diabetes: 'type1', earlyType1: true, diabetesDuration: 20, diabetesRiskFactors: 0 });
    expect(assessRisk(p).category).toBe('high'); expect(assessRisk({ ...p, diabetesDuration: 21 }).category).toBe('very-high');
  });
  it('DM incompleta no impone categoría falsa', () => expect(assessRisk(patient({ diabetes: 'type2' })).category).toBeNull());
  it('los modificadores no reclasifican automáticamente', () => expect(assessRisk(patient({ lpa: 200, modifier: true, score: 1, scoreConfirmed: true })).category).toBe('low'));
  it('reclasificación exige motivo y nunca rebaja la categoría', () => {
    expect(assessRisk(patient({ score: 1, scoreConfirmed: true, reclassified: 'high' })).category).toBe('low');
    expect(assessRisk(patient({ score: 1, scoreConfirmed: true, reclassified: 'high', reclassificationReason: 'Valoración de modificadores' })).category).toBe('high');
    expect(assessRisk(patient({ secondary: true, reclassified: 'low', reclassificationReason: 'No debe rebajarse' })).category).toBe('very-high');
  });
});

describe('Objetivo LDL: basal, actual y desigualdades', () => {
  it.each([['low', 116], ['moderate', 100], ['high', 70], ['very-high', 55]] as const)('el valor exacto %s %s no cumple <', (category, boundary) => expect(calculateTarget(category, 250, boundary).absoluteMet).toBe(false));
  it('no basta con <70 si no se ha reducido ≥50 %', () => {
    const t = calculateTarget('high', 100, 60); expect(t.absoluteMet).toBe(true); expect(t.reductionMet).toBe(false); expect(t.overall).toBe('not-met'); expect(t.effectiveTarget).toBe(50); expect(t.operator).toBe('≤'); expect(t.requiredAbsolute).toBe(10); expect(t.requiredPercent).toBeCloseTo(16.6666667);
  });
  it('el descenso exacto del 50 % sí cumple si está por debajo del objetivo absoluto', () => expect(calculateTarget('high', 100, 50).overall).toBe('met'));
  it('si ambos límites coinciden prevalece <', () => { const t = calculateTarget('high', 140, 70); expect(t.operator).toBe('<'); expect(t.overall).toBe('not-met'); });
  it('sin basal no verifica el objetivo completo de alto riesgo', () => { const t = calculateTarget('high', null, 50); expect(t.absoluteMet).toBe(true); expect(t.overall).toBe('unknown'); expect(t.reductionMet).toBeNull(); });
  it('sin basal y por encima del absoluto sí identifica incumplimiento', () => expect(calculateTarget('high', null, 80).overall).toBe('not-met'));
  it('riesgo moderado no necesita el criterio de 50 %', () => expect(calculateTarget('moderate', null, 90).overall).toBe('met'));
  it('no impone <40 por defecto ni fuera de muy alto', () => { expect(calculateTarget('very-high', 100, 50).absoluteTarget).toBe(55); expect(calculateTarget('very-high', 100, 50, true).absoluteTarget).toBe(40); expect(calculateTarget('high', 100, 50, true).absoluteTarget).toBe(70); });
  it('no divide por cero ni considera válidos LDL imposibles', () => { for (const value of [0, NaN, -1, Infinity, 1001]) { const t = calculateTarget('high', value, value); expect(t.achievedReduction).toBeNull(); expect(t.overall).toBe('unknown'); } });
  it('distingue reducción total y adicional', () => { const t = calculateTarget('very-high', 160, 82); expect(t.requiredAbsolute).toBe(27); expect(t.requiredPercent).toBeCloseTo(32.926829); expect(t.requiredFromBaseline).toBeCloseTo(65.625); expect(t.achievedReduction).toBeCloseTo(48.75); });
  it('no propone una reducción negativa al estar en objetivo', () => expect(calculateTarget('high', 200, 50).requiredAbsolute).toBe(0));
});

describe('Inicio en primaria: recomendación 1 ESC/EAS 2025', () => {
  it.each([
    ['very-high', 54.9, 'individualize'], ['very-high', 55, 'consider'], ['very-high', 69.9, 'consider'], ['very-high', 70, 'recommended'],
    ['high', 69.9, 'lifestyle'], ['high', 70, 'consider'], ['high', 99.9, 'consider'], ['high', 100, 'recommended'],
    ['moderate', 99.9, 'lifestyle'], ['moderate', 100, 'consider'], ['moderate', 189.9, 'consider'], ['moderate', 190, 'recommended'],
    ['low', 115.9, 'lifestyle'], ['low', 116, 'consider'], ['low', 190, 'recommended'],
  ] as const)('%s con LDL %s', (risk, ldl, expected) => expect(treatmentThreshold(risk, ldl, false).level).toBe(expected));
  it('secundaria mantiene indicación con LDL bajo o basal desconocido', () => { for (const ldl of [null, 30, 100]) expect(treatmentThreshold('very-high', ldl, true).level).toBe('recommended'); });
  it('primaria con basal desconocido no usa el LDL actual', () => expect(treatmentThreshold('high', null, false).level).toBe('unknown'));
});

describe('Lp(a): unidades independientes y límite explícito', () => {
  it.each([[29.9,'low'], [30,'intermediate'], [49.9,'intermediate'], [50,'boundary'], [50.1,'high']] as const)('mg/dL %s', (value, level) => expect(interpretLpa(value, 'mg/dL').level).toBe(level));
  it.each([[61.9,'low'], [62,'intermediate'], [104.9,'intermediate'], [105,'boundary'], [105.1,'high']] as const)('nmol/L %s', (value, level) => expect(interpretLpa(value, 'nmol/L').level).toBe(level));
  it('el mismo número en distinta unidad no equivale', () => { expect(interpretLpa(60, 'mg/dL').elevated).toBe(true); expect(interpretLpa(60, 'nmol/L').elevated).toBe(false); });
  it('sin dato no supone valor bajo', () => expect(interpretLpa(null, 'mg/dL').level).toBe('missing'));
  it.each([NaN, -1, Infinity, 501])('rechaza valor mg/dL %s', value => expect(interpretLpa(value, 'mg/dL').level).toBe('invalid'));
});

describe('Escenarios farmacológicos y barreras clínicas', () => {
  it.each([['high', 80], ['high-eze', 64], ['high-eze-ba', 51.2], ['high-eze-pcsk9', 32], ['eze-ba', 99.2], ['all', 22.4]] as const)('basal 160 → %s = %s', (id, ldl) => expect(simulateRegimen(160, id)?.ldl).toBeCloseTo(ldl));
  it('no suma porcentajes ni aplica la combinación al LDL ya tratado', () => { expect(simulateRegimen(160, 'high-eze')?.reduction).toBe(60); expect(simulateRegimen(160, 'high-eze')?.ldl).toBe(64); });
  it('controla el error binario al proyectar exactamente 55', () => { const projected = simulateRegimen(275, 'high-eze-pcsk9')!.ldl; expect(projected).toBe(55); expect(calculateTarget('very-high', 275, projected).overall).toBe('not-met'); });
  it.each([null, 0, -10, NaN])('no simula con basal %s', ldl => expect(simulateRegimen(ldl, 'high')).toBeNull());
  it('las combinaciones mantienen LDL positivo y menor que basal', () => { for (const r of REGIMENS) { expect(simulateRegimen(200, r.id)!.ldl).toBeGreaterThan(0); expect(simulateRegimen(200, r.id)!.ldl).toBeLessThan(200); } });
  it.each(['pregnancy', 'activeLiver', 'dialysis'] as const)('suspende sugerencia en %s', key => expect(treatmentPlan(patient({ [key]: true }), calculateTarget('high', 190, 120)).blocked).toBe(true));
  it('no intensifica por defecto si está en objetivo', () => expect(treatmentPlan(patient({ onTreatment: true, baseline: 200, current: 50 }), calculateTarget('high', 200, 50)).title).toContain('alcanzado'));
  it('no propone ruta de estatina si la matriz solo indica hábitos', () => expect(treatmentPlan(patient({ baseline: 90 }), calculateTarget('low', 90, 90)).title).toContain('hábitos'));
  it('intolerancia completa usa vía sin estatinas', () => expect(treatmentPlan(patient({ secondary: true, tolerance: 'none', baseline: 160 }), calculateTarget('very-high', 160, 160)).title).toContain('sin estatinas'));
  it('tratado sin LDL actual no se intensifica a ciegas', () => expect(treatmentPlan(patient({ onTreatment: true, baseline: 160 }), calculateTarget('high', 160, null)).blocked).toBe(true));
  it('SCA activa intensificación durante el ingreso', () => expect(treatmentPlan(patient({ secondary: true, acuteCoronary: true, baseline: 160 }), calculateTarget('very-high', 160, 160)).steps[0]).toContain('desde el ingreso'));
});

describe('Entrada numérica española', () => {
  it.each([['10,5',10.5], ['10.5',10.5], ['0',0], ['',null], [' 55 ',55]] as const)('%s → %s', (raw, number) => expect(parseNumber(raw)).toBe(number));
  it.each(['1e3', '55 mg/dL', '1,000.0', '-1', 'NaN', 'Infinity'])('rechaza ambigüedad %s', raw => expect(Number.isNaN(parseNumber(raw))).toBe(true));
});

describe('Riesgo pendiente: siempre con motivo visible', () => {
  it('sin edad', () => expect(pendingReason(assessRisk({ ...EMPTY }))).toBe('Introduce la edad para empezar.'));
  it('SCORE2 con lípidos bajo tratamiento sin confirmar que son previos', () => {
    expect(pendingReason(assessRisk(calc({ onTreatment: true })))).toMatch(/^No calcules SCORE2 con lípidos bajo tratamiento/);
    expect(pendingReason(assessRisk(calc({ onTreatment: true, scorePretreatment: true })))).toBeNull();
  });
  it('SCORE2 con datos incompletos', () => expect(pendingReason(assessRisk(calc({ sbp: null })))).toMatch(/^Faltan datos para SCORE2/));
  it('diabetes sin duración ni factores', () => expect(pendingReason(assessRisk(patient({ diabetes: 'type2' })))).toBe('Completa duración y factores de riesgo de la diabetes.'));
  it('fuera del rango de edad de SCORE2', () => expect(pendingReason(assessRisk(patient({ age: 35 })))).toMatch(/^SCORE2\/SCORE2-OP se aplican de 40 a 89/));
  it('con categoría no hay motivo pendiente', () => expect(pendingReason(assessRisk(patient({ secondary: true })))).toBeNull());
});

describe('Regresiones de auditoría clínica y validaciones límite', () => {
  it('LDL basal fuera de rango (>1000 o Infinity) no clasifica como riesgo alto ni oculta SCORE2', () => {
    for (const bad of [1500, Infinity, -5, 0]) {
      const r = assessRisk(patient({ baseline: bad, score: 1, scoreConfirmed: true }));
      expect(r.scoreEligible).toBe(true);
      expect(r.category).toBe('low');
    }
  });
  it('NaN en duración o factores de diabetes se considera dato incompleto', () => {
    const r = assessRisk(patient({ diabetes: 'type2', diabetesDuration: NaN, diabetesRiskFactors: 0 }));
    expect(r.category).toBeNull();
    expect(r.pendingCode).toBe('incomplete-diabetes');
  });
  it('E11: DM2 con ≥1 factor mayor y duración desconocida clasifica al menos riesgo alto', () => {
    const r = assessRisk(patient({ diabetes: 'type2', diabetesDuration: null, diabetesRiskFactors: 1 }));
    expect(r.category).toBe('high');
    expect(r.error).toBeNull();
    expect(r.notices.some(n => n.includes('Duración de la diabetes no introducida'))).toBe(true);
  });
  it('E13: DM + ERC con FGe <45 añade aviso de daño grave de órgano (ESC Diabetes 2023)', () => {
    const r = assessRisk(patient({ diabetes: 'type2', diabetesDuration: 12, diabetesRiskFactors: 0, ckd: true, egfr: 38 }));
    expect(r.notices.some(n => n.includes('FGe <45'))).toBe(true);
  });
  it('E12: clasifica SCORE2 continuo antes de redondear y muestra 2 decimales si cruza umbral', () => {
    expect(displayScore2(9.9808)).toBe(9.98);
    expect(classifyScore(9.9808)).toBe('moderate');
    expect(displayScore2(1.97)).toBe(1.97);
    expect(displayScore2(5.91)).toBe(5.9);
    const exact = calculateScore2Exact({ model: 'SCORE2', region: 'low', sex: 'male', age: 50, smoker: true, sbp: 140, totalChol: 5.5 * MG_PER_MMOL, hdl: 1.3 * MG_PER_MMOL });
    expect(displayScore2(exact)).toBe(5.9);
  });
  it('E09: entrada manual histórica admite seleccionar modelo original SCORE2 en edad avanzada', () => {
    const r = assessRisk(patient({ age: 74, onTreatment: true, scorePretreatment: true, scoreConfirmed: true, score: 12.1, historicalScoreModel: 'SCORE2' }));
    expect(r.model).toBe('SCORE2');
    expect(r.category).toBe('high');
    expect(r.reasons[0]).toContain('SCORE2 oficial introducido: 12,1 %');
  });
  it('E08: cálculo con lípidos previos advierte sobre coherencia temporal de edad y PAS', () => {
    const r = assessRisk(calc({ onTreatment: true, scorePretreatment: true }));
    expect(r.notices.some(n => n.includes('misma valoración previa'))).toBe(true);
  });
  it('E04: SCA mantiene la orientación hospitalaria con intolerancia completa, LDL pendiente o en objetivo', () => {
    const tMet = calculateTarget('very-high', 160, 50);
    const pMet = treatmentPlan(patient({ secondary: true, acuteCoronary: true, onTreatment: true, baseline: 160, current: 50 }), tMet, 'very-high');
    expect(pMet.steps[0]).toContain('SCA');
    const pMissing = treatmentPlan(patient({ secondary: true, acuteCoronary: true, onTreatment: true, baseline: 160, current: null }), calculateTarget('very-high', 160, null), 'very-high');
    expect(pMissing.blocked).toBe(true);
    expect(pMissing.steps[0]).toContain('SCA');
    const pIntol = treatmentPlan(patient({ secondary: true, acuteCoronary: true, tolerance: 'none', baseline: 160 }), calculateTarget('very-high', 160, 160), 'very-high');
    expect(pIntol.steps[0]).toContain('SCA');
  });
  it('B11: paciente tratado sin basal con objetivo absoluto cumplido no propone escalado ciego', () => {
    const t = calculateTarget('very-high', null, 50);
    const p = treatmentPlan(patient({ onTreatment: true, baseline: null, current: 50 }), t, 'very-high');
    expect(p.blocked).toBe(false);
    expect(p.title).toContain('Objetivo absoluto cumplido');
  });
  it('E06 y E07: VIH ≥40 años y alto riesgo de cardiotoxicidad en prevención primaria', () => {
    expect(treatmentThreshold('low', 80, false, { age: 42, hiv: true }).level).toBe('recommended');
    expect(treatmentThreshold('low', 80, false, { age: 35, hiv: true }).level).toBe('lifestyle');
    expect(treatmentThreshold('low', 80, false, { age: 50, cardiotoxicity: true }).level).toBe('consider');
  });
  it('E18: prevención secundaria con estatina + ezetimiba fuera de objetivo recomienda anti-PCSK9 (Clase I A)', () => {
    const p = treatmentPlan(patient({ secondary: true, onTreatment: true, therapy: 'statin-eze', baseline: 160, current: 90 }), calculateTarget('very-high', 160, 90), 'very-high');
    expect(p.steps.some(s => s.includes('Clase I A'))).toBe(true);
  });
  it('B12 y E23: detecta frontera estricta y preserva el lado del umbral al formatear', () => {
    const tExact = calculateTarget('very-high', 200, 55);
    expect(tExact.overall).toBe('not-met');
    expect(tExact.atStrictBoundary).toBe(true);
    expect(formatForThreshold(54.99, 55)).toBe('54,99');
    expect(formatForThreshold(50.04, [30, 50])).toBe('50,04');
    expect(formatForThreshold(105.04, [62, 105])).toBe('105,04');
    expect(formatForThreshold(54.8, 55, 0, 1)).toBe('54,8');
    expect(formatForThreshold(55.2, 55, 0, 1)).toBe('55,2');
  });
});
