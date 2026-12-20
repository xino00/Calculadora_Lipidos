import { describe, expect, it } from 'vitest';
import { assessRisk } from '../clinical/risk';
import { MG_PER_MMOL, calculateScore2Exact } from '../clinical/score2';
import { calculateTarget } from '../clinical/targets';
import { EMPTY_NOTE, buildNote, noteAlertLines } from '../clinical/note';
import { rxAlerts, rxBlockReason } from '../clinical/safety';
import { EMPTY, type ClinicalInput } from '../clinical/types';

const patient = (overrides: Partial<ClinicalInput> = {}): ClinicalInput => ({
  ...EMPTY,
  age: 55,
  scoreMode: 'manual',
  ...overrides,
});

const calc = (overrides: Partial<ClinicalInput> = {}): ClinicalInput => ({
  ...EMPTY,
  age: 50,
  scoreMode: 'calc',
  sex: 'male',
  smoker: false,
  sbp: 130,
  totalChol: 200,
  hdl: 50,
  ...overrides,
});

describe('Revisión clínica 20/12/2026 · estratificación del riesgo', () => {
  it('LDL actual ≥190 mg/dL bajo tratamiento con basal desconocido clasifica al menos riesgo alto y mantiene SCORE2 elegible', () => {
    const lowScore = assessRisk(patient({ onTreatment: true, baseline: null, current: 190, score: 1, scoreConfirmed: true, scorePretreatment: true }));
    expect(lowScore.category).toBe('high');
    expect(lowScore.scoreEligible).toBe(true);
    expect(lowScore.reasons.some(r => r.includes('LDL-c actual ≥190 mg/dL bajo tratamiento'))).toBe(true);

    const highScore = assessRisk(patient({ onTreatment: true, baseline: null, current: 210, score: 22, scoreConfirmed: true, scorePretreatment: true }));
    expect(highScore.category).toBe('very-high');

    // Treated LDL <190 does not trigger the ≥190 floor.
    expect(assessRisk(patient({ onTreatment: true, baseline: null, current: 189.9, score: 1, scoreConfirmed: true, scorePretreatment: true })).category).toBe('low');
  });

  it('HF marcada como «sin otros factores mayores» se eleva a muy alto si coexiste diabetes o factor aislado grave', () => {
    const dm = assessRisk(patient({ age: 40, familial: 'isolated', diabetes: 'type2', diabetesDuration: 4, diabetesRiskFactors: 0 }));
    expect(dm.category).toBe('very-high');
    expect(dm.notices.some(n => n.includes('HF «sin otros factores mayores»'))).toBe(true);

    const severe = assessRisk(patient({ familial: 'isolated', severeRiskFactor: true }));
    expect(severe.category).toBe('very-high');
    expect(severe.notices.some(n => n.includes('HF «sin otros factores mayores»'))).toBe(true);
  });

  it('HF «sin otros factores mayores» con ERC FG 30–59 avisa para verificar otros factores mayores, y con FG ausente permanece incompleta', () => {
    const ckdMod = assessRisk(patient({ familial: 'isolated', ckd: true, egfr: 45 }));
    expect(ckdMod.category).toBe('high');
    expect(ckdMod.notices.some(n => n.includes('HF «sin otros factores mayores»'))).toBe(true);

    const ckdMissing = assessRisk(patient({ familial: 'isolated', ckd: true, egfr: null }));
    expect(ckdMissing.category).toBeNull();
  });

  it('ERC con FG 30–59 añade recordatorio sobre albuminuria (uACR >300 mg/g)', () => {
    const r = assessRisk(patient({ ckd: true, egfr: 45 }));
    expect(r.category).toBe('high');
    expect(r.notices.some(n => n.includes('albuminuria'))).toBe(true);
  });
});

describe('Revisión clínica 20/12/2026 · avisos de extrapolación y redondeo en SCORE2', () => {
  it('avisa cuando HDL-c >90 mg/dL (relación en U)', () => {
    const r = assessRisk(calc({ totalChol: 240, hdl: 110 }));
    expect(r.score).not.toBeNull();
    expect(r.notices.some(n => n.includes('HDL-c >90 mg/dL'))).toBe(true);
  });

  it('avisa cuando algún predictor está fuera del rango habitual de las tablas', () => {
    expect(assessRisk(calc({ sbp: 90 })).notices.some(n => n.includes('fuera del rango habitual'))).toBe(true);
    expect(assessRisk(calc({ totalChol: 100, hdl: 40 })).notices.some(n => n.includes('fuera del rango habitual'))).toBe(true);
    expect(assessRisk(calc({ hdl: 18 })).notices.some(n => n.includes('fuera del rango habitual'))).toBe(true);
  });

  it('avisa en zona limítrofe respecto al redondeo entero de HeartScore (9,5–<10 %)', () => {
    const input = { model: 'SCORE2' as const, region: 'low' as const, sex: 'female' as const, age: 62, smoker: true, sbp: 155, totalChol: 7 * MG_PER_MMOL, hdl: 1.2 * MG_PER_MMOL };
    const exact = calculateScore2Exact(input);
    expect(exact).toBeGreaterThanOrEqual(9.5);
    expect(exact).toBeLessThan(10);

    const r = assessRisk(calc({ sex: 'female', age: 62, smoker: true, sbp: 155, totalChol: 7 * MG_PER_MMOL, hdl: 1.2 * MG_PER_MMOL }));
    expect(r.category).toBe('moderate');
    expect(r.notices.some(n => n.includes('HeartScore'))).toBe(true);
  });
});

describe('Revisión clínica 20/12/2026 · coherencia renal en safety.ts y traslado a la nota', () => {
  it('pitavastatina 4 mg con aclaramiento de creatinina <30 (sin FGe) emite precaución en pantalla y en la nota', () => {
    const d: ClinicalInput = { ...EMPTY, age: 64, secondary: true, baseline: 170, creatinineClearance: 25 };
    const c = { ...EMPTY_NOTE, statin: 'pitava-4' };
    expect(rxAlerts({ statin: 'pitava-4', ba: false }, d).some(a => a.text.includes('Pitavastatina 4 mg'))).toBe(true);
    expect(noteAlertLines(c, d).some(l => l.includes('Pitavastatina 4 mg'))).toBe(true);
    const risk = assessRisk(d);
    const target = calculateTarget(risk.category!, d.baseline, d.baseline);
    expect(buildNote(d, risk, target, c)).toContain('Pitavastatina 4 mg no recomendada en insuficiencia renal grave');
  });

  it('ácido bempedoico con aclaramiento de creatinina <30 (sin FGe) emite precaución en pantalla y en la nota', () => {
    const d: ClinicalInput = { ...EMPTY, age: 64, secondary: true, baseline: 170, tolerance: 'none', creatinineClearance: 25 };
    const c = { ...EMPTY_NOTE, ba: true };
    expect(rxAlerts({ statin: null, ba: true }, d).some(a => a.text.includes('datos limitados'))).toBe(true);
    expect(noteAlertLines(c, d).some(l => l.includes('Ácido bempedoico en insuficiencia renal grave (<30)'))).toBe(true);
    const risk = assessRisk(d);
    const target = calculateTarget(risk.category!, d.baseline, d.baseline);
    expect(buildNote(d, risk, target, c)).toContain('Ácido bempedoico en insuficiencia renal grave (<30)');
  });

  it('pravastatina 40 mg como inicio con aclaramiento <60 (sin FGe) queda pendiente de verificación', () => {
    const d = { age: 60, onTreatment: false, creatinineClearance: 45 };
    expect(rxBlockReason('prava-40', d, { action: 'start' })).toContain('iniciar con 10 mg/día');
  });
});
