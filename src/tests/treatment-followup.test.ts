import { describe, expect, it } from 'vitest';
import { EMPTY, type ClinicalInput, type RiskCategory } from '../clinical/types';
import { assessRisk } from '../clinical/risk';
import { calculateTarget, validLdl } from '../clinical/targets';
import { treatmentThreshold } from '../clinical/thresholds';
import { treatmentOptions, treatmentPlan } from '../clinical/medications';
import { buildNote, defaultAction, defaultControl, EMPTY_NOTE } from '../clinical/note';

const evaluate = (input: Partial<ClinicalInput>, assumedCategory?: RiskCategory) => {
  const d = { ...EMPTY, ...input };
  const risk = assessRisk(d);
  const category = assumedCategory ?? risk.category;
  const target = category ? calculateTarget(category, d.baseline, d.onTreatment ? d.current : d.baseline) : null;
  const plan = treatmentPlan(d, target, category);
  return { d, risk, target, plan };
};

describe('Seguimiento de la auditoría sintética: ruta terapéutica y nota', () => {
  it('T33: SCA tratado con LDL en objetivo conserva I C y no pone mantenimiento automático', () => {
    const { d, risk, target, plan } = evaluate({ age: 77, secondary: true, acuteCoronary: true, onTreatment: true, therapy: 'statin-eze', baseline: 130, current: 45 });
    expect(target?.overall).toBe('met');
    expect(plan.steps[0]).toContain('intensificar durante el ingreso');
    expect(plan.steps[0]).toContain('(I C)');
    expect(plan.steps.join(' ')).not.toContain('Mantener el tratamiento eficaz');
    expect(treatmentOptions(d, target, risk.category).educationalOnly).toBe(false);
    expect(defaultAction(d, target)).toBeNull();
    expect(defaultControl(d, risk, target, EMPTY_NOTE)).toBe(false);
    const note = buildNote(d, risk, target, EMPTY_NOTE);
    expect(note).toContain('SCA: intensificar durante el ingreso');
    expect(note).toContain('pauta del ingreso pendiente de decisión clínica');
    expect(note).not.toContain('se mantiene el tratamiento actual');
    expect(note).not.toContain('Control:');
  });

  it('la decisión explícita de mantener no elimina la indicación hospitalaria del SCA', () => {
    const { d, risk, target } = evaluate({ age: 76, secondary: true, acuteCoronary: true, onTreatment: true, therapy: 'statin-eze', baseline: 136, current: 49 });
    const output = buildNote(d, risk, target, { ...EMPTY_NOTE, action: 'keep' });
    expect(output).toContain('SCA: intensificar durante el ingreso');
    expect(output).toContain('Plan: se mantiene el tratamiento actual.');
    expect(output.indexOf('SCA:')).toBeLessThan(output.indexOf('Plan:'));
  });

  it('si el SCA tratado está en meta absoluta sin basal, buscar el basal no retrasa la revisión del ingreso', () => {
    const { d, risk, target, plan } = evaluate({ age: 72, secondary: true, acuteCoronary: true, onTreatment: true, therapy: 'statin-eze', baseline: null, current: 43 });
    expect(plan.steps[0]).toContain('intensificar durante el ingreso');
    expect(plan.steps.join(' ')).toContain('sin supeditar a ese dato el plan hipolipemiante del ingreso');
    expect(buildNote(d, risk, target, EMPTY_NOTE)).toContain('sin supeditar a ese dato');
  });

  it('X08: SCA no tratado e intolerancia completa no recibe instrucciones de estatina ni en ruta ni en nota', () => {
    const { d, risk, target, plan } = evaluate({ age: 63, secondary: true, acuteCoronary: true, baseline: 171, tolerance: 'none' });
    const note = buildNote(d, risk, target, { ...EMPTY_NOTE, statin: 'atorva-80', eze: true });
    expect(plan.steps[0]).toMatch(/SCA.*intolerancia completa.*no estatínicas/);
    expect(plan.steps.join(' ')).not.toMatch(/estatina de alta intensidad|introducir estatina/);
    expect(note).toContain('SCA con intolerancia completa a estatinas');
    expect(note).not.toMatch(/estatina de alta intensidad|atorvastatina 80 mg/);
  });

  it('intolerancia parcial y SCA no extrapolan un descenso del 50 % a la dosis tolerada', () => {
    const { plan } = evaluate({ age: 64, secondary: true, acuteCoronary: true, baseline: 172, tolerance: 'partial' });
    expect(plan.steps[0]).toContain('dosis máxima tolerada');
    expect(plan.steps[0]).toContain('No se puede asumir un descenso del 50 %');
    expect(plan.steps[0]).not.toContain('estatina de alta intensidad');
  });

  it('T39: alto riesgo por LDL y cardio-oncología mantienen indicaciones I A y IIa B separadas', () => {
    const { d, risk, target, plan } = evaluate({ age: 65, scoreMode: 'manual', score: 16, scoreConfirmed: true, baseline: 130, cardiotoxicity: true });
    expect(treatmentThreshold(risk.category, d.baseline, d.secondary, d).strength).toBe('Clase I · evidencia A');
    expect(plan.steps.some(s => s.includes('cardiotoxicidad') && s.includes('(IIa B)'))).toBe(true);
    expect(buildNote(d, risk, target, EMPTY_NOTE)).toMatch(/cardiotoxicidad.*\(IIa B\)/);
    expect(target?.absoluteTarget).toBe(70);
  });

  it.each([
    { age: 66, secondary: true, onTreatment: true, therapy: 'statin', baseline: null, current: 46 } as const,
    { age: 62, ckd: true, egfr: 42, onTreatment: true, therapy: 'statin', baseline: null, current: 63 } as const,
  ])('T08/D42/X05: meta absoluta sin basal no preselecciona ajuste ni monitorización', input => {
    const { d, risk, target, plan } = evaluate(input);
    expect(target?.absoluteMet).toBe(true);
    expect(target?.overall).toBe('unknown');
    expect(plan.steps.join(' ')).toContain('Revisar el histórico');
    expect(defaultAction(d, target)).toBeNull();
    expect(defaultControl(d, risk, target, EMPTY_NOTE)).toBe(false);
    const note = buildNote(d, risk, target, EMPTY_NOTE);
    expect(note).toContain('objetivo absoluto alcanzado; reducción ≥50 % no evaluable sin LDL basal');
    expect(note).toContain('Revisar el histórico analítico');
    expect(note).not.toContain('ajuste del tratamiento pendiente de concretar');
    expect(note).not.toContain('Control:');
    const selected = buildNote(d, risk, target, { ...EMPTY_NOTE, eze: true });
    expect(selected).toContain('falta indicar la acción clínica');
    expect(selected).not.toContain('se mantiene');
    const explicit = buildNote(d, risk, target, { ...EMPTY_NOTE, eze: true, action: 'change' });
    expect(explicit).toContain('Plan: se ajusta a ezetimiba');
    expect(explicit).toContain('Control: perfil lipídico en 4–6 semanas.');
  });

  it('D21: un riesgo mínimo provisional no genera una dosis ni seguimiento en la nota', () => {
    const { d, risk } = evaluate({
      age: 59, diabetes: 'type2', ckd: true, egfr: 42, baseline: 143, hiv: true,
    });
    const provisional = { ...risk, category: null, provisionalMinimum: 'high' as const };
    const selected = { ...EMPTY_NOTE, action: 'start' as const, statin: 'atorva-40', control: true };
    expect(defaultAction(d, null, provisional)).toBeNull();
    expect(defaultControl(d, provisional, null, selected)).toBe(false);
    const note = buildNote(d, provisional, null, selected);
    expect(note).toContain('al menos alto (estimación provisional');
    expect(note).toContain('No se asigna una dosis definitiva');
    expect(note).toMatch(/VIH.*\(I B\)/);
    expect(note).not.toContain('atorvastatina 40 mg/24 h');
    expect(note).not.toContain('Control:');
  });

  it('una estatina bloqueada no convierte un fármaco añadido en una pauta definitiva', () => {
    const { d, risk, target } = evaluate({ age: 67, secondary: true, baseline: 165, creatinineClearance: null });
    const choices = { ...EMPTY_NOTE, statin: 'rosuva-20', eze: true };
    const note = buildNote(d, risk, target, choices);
    expect(note).toContain('Plan (borrador incompleto): verificar la estatina');
    expect(note).toContain('otros fármacos seleccionados: ezetimiba');
    expect(note).not.toContain('Plan: inicio de ezetimiba');
    expect(note).not.toContain('Control:');
  });

  it('con LDL por encima del objetivo absoluto, no verificar el basal no bloquea la valoración de ajuste', () => {
    const { d, target } = evaluate({ age: 68, secondary: true, onTreatment: true, therapy: 'statin', baseline: null, current: 68 });
    expect(validLdl(d.current)).toBe(true);
    expect(target?.overall).toBe('not-met');
    expect(defaultAction(d, target)).toBe('change');
  });
});
