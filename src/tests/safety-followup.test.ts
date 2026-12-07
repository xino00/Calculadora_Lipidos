import { describe, expect, it } from 'vitest';
import { EMPTY, type ClinicalInput } from '../clinical/types';
import { assessRisk } from '../clinical/risk';
import { calculateTarget } from '../clinical/targets';
import { EMPTY_NOTE, buildNote, chosenDrugs, noteCautions, type NoteChoices } from '../clinical/note';
import { rxBlockReason } from '../clinical/safety';

const patient = (p: Partial<ClinicalInput> = {}): ClinicalInput => ({ ...EMPTY, age: 59, secondary: true, baseline: 180, ...p });
const prescribed = (statin: string, c: Partial<NoteChoices> = {}): NoteChoices => ({ ...EMPTY_NOTE, statin, ...c });
const copy = (d: ClinicalInput, c: NoteChoices) => {
  const risk = assessRisk(d);
  const target = risk.category ? calculateTarget(risk.category, d.baseline, d.onTreatment ? d.current : d.baseline, false) : null;
  return buildNote(d, risk, target, c);
};
const has = (d: ClinicalInput, c: NoteChoices) => chosenDrugs(c, d).some(m => m.id === c.statin);

describe('Prescripción: chequeos compartidos entre chips y nota', () => {
  it.each([null, 'start', 'change', 'keep'] as const)('no permite rosuvastatina 40 de inicio ni cambiando la acción a %s', action => {
    const d = patient({ creatinineClearance: 112 });
    const c = prescribed('rosuva-40', { action, rosuvastatin40Verified: true });
    expect(rxBlockReason(c.statin, d, c)).toContain('dosis de inicio');
    expect(has(d, c)).toBe(false);
    expect(copy(d, c)).not.toContain('rosuvastatina 40 mg/24 h');
  });

  it.each([10, 20])('CrCl 45: iniciar con 5, no %s; no confundir con contraindicación renal absoluta', dose => {
    const d = patient({ creatinineClearance: 45, egfr: 86 });
    const c = prescribed('rosuva-' + dose);
    expect(copy(d, c)).toContain('Pendiente:');
    expect(copy(d, c)).toContain('se recomiendan 5 mg');
    expect(has(d, c)).toBe(false);
    expect(has(d, prescribed('rosuva-5'))).toBe(true);
  });

  it('edad >70 requiere inicio de 5 mg aun con CrCl normal; 70 exactos no activan esta regla', () => {
    const c = prescribed('rosuva-10');
    expect(has(patient({ age: 71, creatinineClearance: 74 }), c)).toBe(false);
    expect(has(patient({ age: 70, creatinineClearance: 74 }), c)).toBe(true);
  });

  it('no bloquea el mantenimiento de rosuvastatina 20 mg previamente tolerada con CrCl 45', () => {
    const d = patient({ onTreatment: true, current: 51, creatinineClearance: 45 });
    const c = prescribed('rosuva-20', { action: 'keep' });
    expect(has(d, c)).toBe(true);
    expect(copy(d, c)).toContain('si se inicia, se recomiendan 5 mg');
  });

  it('requiere verificar 40 mg incluso al ajustar o mantener; la confirmación no anula CrCl <60', () => {
    const d = patient({ onTreatment: true, current: 92, creatinineClearance: 60 });
    const c = prescribed('rosuva-40', { action: 'change' });
    expect(has(d, c)).toBe(false);
    expect(copy(d, c)).toContain('Confirma la justificación');
    c.rosuvastatin40Verified = true;
    expect(has(d, c)).toBe(true);
    expect(copy(d, c)).toContain('seguimiento especializado');
    expect(has({ ...d, creatinineClearance: 59.9 }, c)).toBe(false);
  });

  it('usa CrCl para la cautela de simvastatina incluso si el FGe es >30', () => {
    const d = patient({ egfr: 65, creatinineClearance: 26 });
    const c = prescribed('simva-40');
    expect(has(d, c)).toBe(true);
    expect(noteCautions(c, d)[0]).toContain('considerar cuidadosamente');
    expect(copy(d, c)).toContain('Aclaramiento de creatinina <30');
    expect(noteCautions(c, { ...d, egfr: 22, creatinineClearance: 65 })).toEqual([]);
  });

  it('no incluye inicio de pravastatina 40 mg con insuficiencia renal moderada', () => {
    const d = patient({ egfr: 45, ckd: true });
    const c = prescribed('prava-40');
    expect(has(d, c)).toBe(false);
    expect(copy(d, c)).toContain('iniciar con 10 mg');
    expect(copy(d, c)).not.toContain('pravastatina 40 mg/24 h');
  });

  it('simvastatina 40 + bempedoico: confirmar excepción en ya tratados; no admite inicio simultáneo', () => {
    const d = patient({ onTreatment: true, current: 98 });
    const c = prescribed('simva-40', { ba: true, action: 'change' });
    expect(has(d, c)).toBe(false);
    const verified = { ...c, simvastatin40BempedoicVerified: true };
    expect(has(d, verified)).toBe(true);
    expect(copy(d, verified)).toContain('solo bajo la excepción');
    expect(has({ ...d, onTreatment: false }, verified)).toBe(false);
    expect(has({ ...d, onTreatment: false }, { ...c, statin: 'simva-20' })).toBe(true);
  });

  it('traslada a la nota la contraindicación de ciclosporina sin afirmar que el paciente la tome', () => {
    const d = patient({ creatinineClearance: 76 });
    const text = copy(d, prescribed('rosuva-5'));
    expect(text).toContain('revisar medicación concomitante');
    expect(text).toContain('contraindicada con ciclosporina a cualquier dosis');
  });

  it.each(['atorva-80', 'rosuva-20'] as const)('VIH con %s: bloquea inicio o cambio hasta verificar TAR para esa dosis, sin presumir contraindicación', statin => {
    const d = patient({ age: 58, hiv: true, creatinineClearance: 96 });
    const c = prescribed(statin);
    expect(has(d, c)).toBe(false);
    expect(copy(d, c)).toContain('Revisar el TAR');
    expect(copy(d, c)).not.toContain('Plan: inicio de');
    expect(copy(d, c)).not.toContain('rosuvastatina 20 mg/24 h');
    expect(copy(d, c)).not.toContain('atorvastatina 80 mg/24 h');
    expect(noteCautions(c, d).join(' ')).not.toContain('está contraindicada');
    expect(has(d, { ...c, tarVerifiedStatin: 'atorva-40' })).toBe(false);
    expect(has(d, { ...c, tarVerifiedStatin: statin })).toBe(true);
    expect(copy(d, { ...c, tarVerifiedStatin: statin })).toContain('profesional ha comprobado el TAR');
    const onTreatment = { ...d, onTreatment: true, current: 81 };
    expect(has(onTreatment, { ...c, action: 'change' })).toBe(false);
    expect(has(onTreatment, { ...c, action: 'keep' })).toBe(true);
    expect(copy({ ...d, hiv: false }, c)).not.toContain('TAR');
  });
});
