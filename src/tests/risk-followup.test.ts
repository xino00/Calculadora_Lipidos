import { describe, expect, it } from 'vitest';
import { assessRisk, pendingReason } from '../clinical/risk';
import { calculateTarget } from '../clinical/targets';
import { treatmentThreshold } from '../clinical/thresholds';
import { EMPTY, type ClinicalInput } from '../clinical/types';

const patient = (p: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 60, ...p });
const dm = (p: Partial<ClinicalInput> = {}): ClinicalInput => patient({ diabetes: 'type2', diabetesDuration: 12, baseline: 155, ...p });

describe('Diabetes: riesgo mínimo provisional y daño renal grave', () => {
  it('D21 conserva un mínimo alto por duración ≥10 sin cerrar la categoría ni el objetivo', () => {
    const risk = assessRisk(dm());
    expect(risk.category).toBeNull();
    expect(risk.original).toBeNull();
    expect(risk.provisionalMinimum).toBe('high');
    expect(risk.pendingCode).toBe('incomplete-diabetes');
    expect(risk.reasons).toContain('Diabetes de ≥10 años: criterio de al menos riesgo alto (tabla 3).');
    expect(pendingReason(risk)).toContain('al menos alto de forma provisional');
    expect(treatmentThreshold(risk.category, 155, false).level).toBe('unknown');
  });

  it('una vez documentados los factores, diferencia alto de muy alto; la ECVA ya define muy alto', () => {
    expect(assessRisk(dm({ diabetesRiskFactors: 0 })).category).toBe('high');
    expect(assessRisk(dm({ diabetesRiskFactors: 3 })).category).toBe('very-high');
    const knownMax = assessRisk(dm({ secondary: true }));
    expect(knownMax.category).toBe('very-high');
    expect(knownMax.provisionalMinimum).toBeUndefined();
    expect(knownMax.notices).not.toContainEqual(expect.stringContaining('alto de forma provisional'));
  });

  it.each(['type1', 'type2'] as const)('ECVA con %s: no pide duración ni factores para fijar el objetivo', diabetes => {
    const d = dm({ secondary: true, diabetes, diabetesDuration: null, diabetesRiskFactors: null });
    const risk = assessRisk(d);
    expect(risk.category).toBe('very-high');
    expect(risk.scoreEligible).toBe(false);
    expect(risk.pendingCode).toBeNull();
    expect(pendingReason(risk)).toBeNull();
    expect(risk.notices.join(' ')).not.toMatch(/Completa duración|Completa la duración|SCORE2-Diabetes/);
    expect(calculateTarget('very-high', d.baseline, d.baseline).absoluteTarget).toBe(55);
    expect(assessRisk({ ...d, secondary: false }).pendingCode).toBe('incomplete-diabetes');
  });

  it('ECVA conserva el aviso renal de DM2/ERC y no solicita datos redundantes', () => {
    const risk = assessRisk(dm({
      secondary: true, ckd: true, egfr: 42, diabetesDuration: null, diabetesRiskFactors: null,
    }));
    expect(risk.category).toBe('very-high');
    expect(risk.notices).toContainEqual(expect.stringContaining('daño grave de órgano'));
    expect(risk.notices.join(' ')).not.toMatch(/Completa duración|SCORE2-Diabetes/);
  });

  it('D23/X06: FGe estable 44 en ERC confirmada y DM2 da riesgo muy alto, objetivo <55 y consideración farmacológica en LDL 68', () => {
    const d = dm({ age: 66, diabetesDuration: 14, ckd: true, egfr: 44, diabetesRiskFactors: 1, baseline: 68 });
    const risk = assessRisk(d);
    expect(risk.category).toBe('very-high');
    expect(risk.reasons.some(reason => reason.includes('ESC Diabetes 2023, figura 3'))).toBe(true);
    expect(calculateTarget('very-high', d.baseline, d.baseline).absoluteTarget).toBe(55);
    expect(treatmentThreshold(risk.category, d.baseline, false).level).toBe('consider');
    expect(risk.scoreEligible).toBe(false);
  });

  it.each([45, 59, 59.9])('FGe %s no cumple por sí solo el criterio <45; no se supone la albuminuria', egfr => {
    expect(assessRisk(dm({ ckd: true, egfr, diabetesRiskFactors: 0 })).category).toBe('high');
  });

  it('no extrapola la regla de DM2 a DM1 o a FGe aislado sin ERC confirmada', () => {
    const ckdWithoutDmt2 = dm({ diabetes: 'type1', ckd: true, egfr: 44, diabetesRiskFactors: 0 });
    const aki = dm({ ckd: false, egfr: 22, diabetesRiskFactors: 0 });
    expect(assessRisk(ckdWithoutDmt2).category).toBe('high');
    expect(assessRisk(aki).category).toBe('high');
  });

  it('un FGe no válido no establece daño renal grave', () => {
    for (const egfr of [0, -1, NaN, Infinity, null]) {
      const r = assessRisk(dm({ ckd: true, egfr }));
      expect(r.category).toBeNull();
      expect(r.reasons.every(reason => !reason.includes('daño grave de órgano'))).toBe(true);
    }
  });
});

describe('Factores aislados documentados y SCORE2 manual', () => {
  it('R31: CT >310 se conserva como suelo al introducir un SCORE2 oficial actual', () => {
    const d = patient({ scoreMode: 'manual', scoreConfirmed: true, score: 1.8, totalChol: 320, baseline: 105 });
    const r = assessRisk(d);
    expect(r.category).toBe('high');
    expect(r.score).toBe(1.8);
    expect(r.scoreExact).toBeNull();
    expect(r.reasons.filter(reason => reason.includes('factor aislado muy elevado'))).toHaveLength(1);
    expect(assessRisk({ ...d, severeRiskFactor: true }).reasons.filter(reason => /factor aislado/i.test(reason))).toHaveLength(1);
    expect(assessRisk({ ...d, score: 22 }).category).toBe('very-high');
  });

  it('CT 310 exacto no cumple >310 y los datos ocultos no se aplican al score histórico', () => {
    expect(assessRisk(patient({ scoreMode: 'manual', scoreConfirmed: true, score: 1.8, totalChol: 310 })).category).toBe('low');
    const risk = assessRisk(patient({ age: 75, scoreMode: 'manual', scoreConfirmed: true, score: 1.8, onTreatment: true,
      scorePretreatment: true, historicalScoreModel: 'SCORE2', totalChol: 320, sbp: 185 }));
    expect(risk.category).toBe('low');
    expect(risk.score).toBe(1.8);
    expect(risk.model).toBe('SCORE2');
  });
});
