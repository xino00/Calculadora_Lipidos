import { REGION_LABEL, type ClinicalInput, type PendingCode, type RiskCategory, type RiskResult } from './types';
import { calculateScore2Exact, displayManualScore, displayScore2 } from './score2';
import { validLdl } from './targets';
import { format } from './format';

export const RANK: Record<RiskCategory, number> = { low: 0, moderate: 1, high: 2, 'very-high': 3 };
export function classifyScore(score: number): RiskCategory {
  if (!Number.isFinite(score) || score < 0 || score > 100) throw new RangeError('SCORE2 fuera de rango');
  // ESC/EAS 2025, table 3. These are NOT the age-specific ESC 2021 thresholds.
  return score >= 20 ? 'very-high' : score >= 10 ? 'high' : score >= 2 ? 'moderate' : 'low';
}
export function scoreModel(age: number | null): RiskResult['model'] {
  if (age === null || !Number.isInteger(age) || age < 40 || age > 89) return null;
  return age < 70 ? 'SCORE2' : 'SCORE2-OP';
}
// Prototype input limits, not physiological ranges.
export const SCORE2_LIMITS = { sbp: [70, 250], dbp: [30, 150], totalChol: [50, 500], hdl: [10, 200] } as const;
export function missingScoreInputs(i: ClinicalInput): string[] {
  return [[i.sex, 'sexo'], [i.smoker, 'tabaquismo'], [i.totalChol, 'colesterol total'], [i.hdl, 'HDL-c'], [i.sbp, 'PA sistólica']]
    .filter(([value]) => value === null).map(([, label]) => label as string);
}
const inLimits = (value: number | null, [min, max]: readonly [number, number]) => value !== null && Number.isFinite(value) && value >= min && value <= max;
/** A known stable FGe in confirmed CKD can establish severe organ damage in T2DM (ESC Diabetes 2023, fig. 3). */
export function hasSevereDiabetesKidneyDamage(i: Pick<ClinicalInput, 'diabetes' | 'ckd' | 'egfr'>): boolean {
  return i.diabetes === 'type2' && i.ckd && i.egfr !== null && Number.isFinite(i.egfr) && i.egfr > 0 && i.egfr < 45;
}

function measuredSevereFactors(i: ClinicalInput): string[] {
  const validSbp = inLimits(i.sbp, SCORE2_LIMITS.sbp) && Number.isInteger(i.sbp);
  const validDbp = inLimits(i.dbp, SCORE2_LIMITS.dbp) && Number.isInteger(i.dbp) && (!validSbp || i.dbp! < i.sbp!);
  return [
    ...(validSbp && i.sbp! >= 180 ? ['PA sistólica ≥180 mmHg: factor aislado muy elevado (tabla 3).'] : []),
    ...(validDbp && i.dbp! >= 110 ? ['PA diastólica ≥110 mmHg: factor aislado muy elevado (tabla 3).'] : []),
    ...(inLimits(i.totalChol, SCORE2_LIMITS.totalChol) && i.totalChol! > 310 ? ['Colesterol total >310 mg/dL: factor aislado muy elevado (tabla 3).'] : []),
  ];
}

export function assessRisk(i: ClinicalInput): RiskResult {
  const result: RiskResult = {
    category: null, original: null, reasons: [], notices: [],
    scoreEligible: false, model: scoreModel(i.age), score: null, scoreExact: null,
    error: null, manual: false, pendingCode: null, pendingStep: null, requiresJudgement: false,
  };
  const setPending = (code: PendingCode, step: 'risk' | 'ldl', judgement = false) => {
    if (!result.pendingCode) {
      result.pendingCode = code;
      result.pendingStep = step;
      result.requiresJudgement = judgement;
    }
  };
  if (i.age === null) return { ...result, error: 'Introduce la edad para empezar.', pendingCode: 'missing-age', pendingStep: 'risk' };
  if (!Number.isInteger(i.age) || i.age < 18 || i.age > 110) return { ...result, error: 'Ámbito: adultos de 18 a 110 años. Revisa la edad.', pendingCode: 'invalid-age', pendingStep: 'risk' };
  const candidates: Array<{ category: RiskCategory; reason: string }> = [];
  const add = (category: RiskCategory, reason: string) => candidates.push({ category, reason });
  if (i.secondary) add('very-high', 'Enfermedad cardiovascular aterosclerótica clínica.');
  if (i.imaging) add('very-high', 'Aterosclerosis inequívoca en imagen según tabla 3 (incluye CAC marcadamente elevado).');
  if (i.familial === 'plus') add('very-high', 'Hipercolesterolemia familiar y otro factor mayor de riesgo.');
  if (i.familial === 'isolated') {
    if (i.diabetes !== 'no' || i.severeRiskFactor) {
      add('very-high', 'Hipercolesterolemia familiar con otro factor mayor presente (diabetes o factor aislado muy elevado).');
      result.notices.push('Se marcó HF «sin otros factores mayores», pero coexiste diabetes o un factor aislado muy elevado; según la tabla 3 (HF con otro factor mayor), corresponde riesgo muy alto.');
    } else {
      add('high', 'Hipercolesterolemia familiar sin otros factores mayores.');
      if (i.ckd && i.egfr !== null && Number.isFinite(i.egfr) && i.egfr >= 30 && i.egfr < 60) {
        result.notices.push('Se marcó HF «sin otros factores mayores», pero coexiste ERC confirmada: comprueba si existe otro factor mayor de riesgo (en cuyo caso corresponde riesgo muy alto).');
      }
    }
  }
  // Inclusive boundary chosen from table 4 footnote (table 3 prints >190).
  const baseline190 = validLdl(i.baseline) && i.baseline >= 190;
  const treatedLdl190 = !baseline190 && i.onTreatment && validLdl(i.current) && i.current >= 190;
  if (baseline190) add('high', 'LDL-c basal ≥190 mg/dL: al menos riesgo alto (tabla 4, nota a).');
  if (treatedLdl190) add('high', 'LDL-c actual ≥190 mg/dL bajo tratamiento: implica basal ≥190 mg/dL, al menos riesgo alto (tabla 4, nota a).');
  let incomplete = false;
  let diabetesFloorPending = false;
  if (i.ckd) {
    if (i.egfr === null || !Number.isFinite(i.egfr) || i.egfr <= 0 || i.egfr > 200) {
      result.notices.push('Falta un FG válido en la ERC conocida. La categoría puede estar infraestimada.'); incomplete = true;
      setPending('incomplete-ckd', 'risk');
    } else if (i.egfr < 30) add('very-high', 'ERC confirmada con FG <30 mL/min/1,73 m².');
    else if (i.egfr < 60) {
      add('high', 'ERC confirmada con FG de 30 a <60 mL/min/1,73 m².');
      result.notices.push('En ERC con FG 30–59, valora también la albuminuria (uACR >300 mg/g orienta a riesgo muy alto en guías renales y de prevención).');
    }
    else {
      result.notices.push('ERC con FG ≥60: esta tabla no asigna una categoría por FG. Valora albuminuria y la guía específica de ERC; no uses SCORE2 general.');
      setPending('judgement-ckd60', 'risk', true);
    }
  }
  if (i.diabetes !== 'no' && i.secondary) {
    // Established ASCVD already fixes the category. Keep clinically relevant renal information
    // without requiring diabetes-only inputs that cannot change the LDL goal.
    if (hasSevereDiabetesKidneyDamage(i)) {
      add('very-high', 'DM2 con ERC confirmada y FGe <45 mL/min/1,73 m²: daño grave de órgano según ESC Diabetes 2023, figura 3.');
      result.notices.push('DM2 con FGe <45 mL/min/1,73 m² estable en ERC confirmada: criterio adicional de daño grave de órgano, independientemente de la albuminuria (ESC Diabetes 2023, figura 3).');
    }
  } else if (i.diabetes !== 'no') {
    const durValid = i.diabetesDuration !== null && Number.isFinite(i.diabetesDuration) && i.diabetesDuration >= 0 && i.diabetesDuration <= i.age;
    const rfValid = i.diabetesRiskFactors !== null && Number.isInteger(i.diabetesRiskFactors) && i.diabetesRiskFactors >= 0 && i.diabetesRiskFactors <= 5;
    const severeKidneyDamage = hasSevereDiabetesKidneyDamage(i);
    if (severeKidneyDamage) {
      add('very-high', 'DM2 con ERC confirmada y FGe <45 mL/min/1,73 m²: daño grave de órgano según ESC Diabetes 2023, figura 3.');
      result.notices.push('DM2 con FGe <45 mL/min/1,73 m² estable en ERC confirmada: se aplica riesgo muy alto por daño grave de órgano, independientemente de la albuminuria (ESC Diabetes 2023, figura 3).');
    } else if (i.organDamage || (rfValid && i.diabetesRiskFactors! >= 3) ||
      (i.diabetes === 'type1' && i.earlyType1 && durValid && i.diabetesDuration! > 20)) {
      add('very-high', 'Diabetes con lesión de órgano, ≥3 factores mayores o DM1 precoz de >20 años.');
    } else if (!durValid && rfValid && i.diabetesRiskFactors! >= 1 && !(i.diabetes === 'type1' && i.earlyType1)) {
      add('high', 'Diabetes con al menos otro factor mayor de riesgo.');
      result.notices.push('Duración de la diabetes no introducida: ya existe criterio de riesgo alto por factores mayores. Completa la duración si se conoce.');
    } else if (durValid && i.diabetesDuration! >= 10 && !rfValid) {
      add('high', 'Diabetes de ≥10 años: criterio de al menos riesgo alto (tabla 3).');
      diabetesFloorPending = true;
      incomplete = true;
      setPending('incomplete-diabetes', 'risk');
    } else if (!durValid || !rfValid) {
      result.notices.push('Completa duración y factores de riesgo de la diabetes.'); incomplete = true;
      setPending('incomplete-diabetes', 'risk');
    } else if (i.diabetesDuration! >= 10 || i.diabetesRiskFactors! >= 1) {
      add('high', 'Diabetes de ≥10 años o con al menos otro factor de riesgo.');
    } else if ((i.diabetes === 'type1' && i.age < 35) || (i.diabetes === 'type2' && i.age < 50)) {
      add('moderate', 'Diabetes de <10 años, edad joven y sin otros factores de riesgo.');
    } else {
      result.notices.push('Diabetes fuera de las categorías explícitas de la tabla 3. Requiere valoración específica; en DM2, consultar SCORE2-Diabetes/ESC 2023. La categoría moderada solo incluye DM1 <35 años o DM2 <50 años con <10 años de evolución y sin otros factores; si consideras la edad un factor mayor («Edad avanzada»), la tabla 3 la clasifica como riesgo alto.');
      setPending('judgement-dm', 'risk', true);
    }
    result.notices.push('Marco de diabetes: ESC/EAS 2025, tabla 3. Para DM2 con ERC se incorpora el criterio renal por FGe <45 de ESC Diabetes 2023; no se calcula ni se interpreta SCORE2-Diabetes.');
  }
  // Conditions with their own pathway exclude SCORE2. A markedly elevated single factor or LDL-c ≥190 only sets a
  // floor («at least high», table 3 and table 4 note a): SCORE2 still applies and may raise the category to very high.
  const excludesScore = i.secondary || i.imaging || i.ckd || i.diabetes !== 'no' || i.familial !== 'no';
  const hasCondition = excludesScore || i.severeRiskFactor || baseline190 || treatedLdl190;
  const historicalManual = i.scoreMode === 'manual' && i.onTreatment && i.scorePretreatment && i.historicalScoreModel !== null;
  result.scoreEligible = !excludesScore && (result.model !== null || historicalManual);
  // An objectively documented single factor is a floor, not another SCORE2 estimate.
  // Never reuse hidden contemporary inputs alongside a historical manually entered estimate.
  const usesMeasuredFactors = result.scoreEligible && (i.scoreMode === 'calc' || (i.scoreConfirmed && !i.onTreatment));
  const measuredFactors = usesMeasuredFactors ? measuredSevereFactors(i) : [];
  if (measuredFactors.length) measuredFactors.forEach(reason => add('high', reason));
  else if (i.severeRiskFactor) add('high', 'Factor aislado muy elevado: CT >310 mg/dL o PA ≥180 sistólica o ≥110 diastólica.');

  if (result.scoreEligible && result.model && i.scoreMode === 'calc') {
    const sbpValid = inLimits(i.sbp, SCORE2_LIMITS.sbp), tcValid = inLimits(i.totalChol, SCORE2_LIMITS.totalChol);
    const lipidsValid = tcValid && inLimits(i.hdl, SCORE2_LIMITS.hdl) && i.hdl! < i.totalChol!;
    if (missingScoreInputs(i).length === 0) {
      if (!sbpValid || !lipidsValid) {
        result.notices.push('SCORE2 sin calcular: revisa PA sistólica, colesterol total y HDL-c (el HDL-c debe ser menor que el colesterol total).');
        setPending('invalid-score-inputs', 'risk');
      } else if (i.onTreatment && !i.scorePretreatment) {
        result.notices.push('No calcules SCORE2 con lípidos bajo tratamiento. Usa colesterol total y HDL-c previos al tratamiento y márcalo.');
        setPending('needs-pretreatment-confirm', 'ldl');
      } else {
        const exact = calculateScore2Exact({ model: result.model, region: i.region, sex: i.sex!, age: i.age, smoker: i.smoker!, sbp: i.sbp!, totalChol: i.totalChol!, hdl: i.hdl! });
        result.scoreExact = exact;
        result.score = displayScore2(exact);
        add(classifyScore(exact), `${result.model} calculado: ${format(result.score, 2)} % (región ${REGION_LABEL[i.region]})${i.onTreatment ? ', con lípidos previos al tratamiento' : ''}.`);
        if (i.hdl! > 90) {
          result.notices.push('HDL-c >90 mg/dL: el modelo SCORE2 aplica un efecto protector lineal, pero valores muy altos de HDL-c pueden infraestimar el riesgo real (relación en U).');
        }
        if (i.sbp! < 100 || i.sbp! >= 180 || i.totalChol! < 116 || i.totalChol! > 310 || i.hdl! < 20) {
          result.notices.push('Algún predictor de SCORE2 está fuera del rango habitual de las tablas (PAS 100–179 mmHg, CT 116–310 mg/dL, HDL-c ≥20 mg/dL): interpreta el porcentaje con cautela.');
        }
        if ((exact >= 1.5 && exact < 2) || (exact >= 9.5 && exact < 10) || (exact >= 19.5 && exact < 20)) {
          result.notices.push('SCORE2 en zona limítrofe respecto al redondeo entero de HeartScore: contrasta el valor y valora el contexto global.');
        }
        if (i.onTreatment) {
          result.notices.push('Cálculo con lípidos previos al tratamiento: asegúrate de que edad, PA sistólica y tabaquismo correspondan a esa misma valoración previa; si han pasado años, usa el resultado histórico en entrada manual.');
        }
      }
    } else {
      setPending('missing-score-inputs', 'risk');
    }
  }
  if (result.scoreEligible && i.scoreMode === 'manual') {
    const manualModel = (i.onTreatment && i.scorePretreatment && i.historicalScoreModel) ? i.historicalScoreModel : result.model;
    if (manualModel) result.model = manualModel;
    if (i.score !== null) {
      if (!i.scoreConfirmed) {
        result.notices.push('Confirma que el porcentaje procede de la herramienta oficial y de la región seleccionada.');
        setPending('needs-manual-confirm', 'risk');
      } else if (i.onTreatment && !i.scorePretreatment) {
        result.notices.push('No uses SCORE2 con lípidos bajo tratamiento. Solo se admite un resultado histórico documentado previo al tratamiento.');
        setPending('needs-pretreatment-confirm', 'ldl');
      } else if (!Number.isFinite(i.score) || i.score < 0 || i.score > 100) {
        result.notices.push('SCORE2 debe estar entre 0 y 100 %.');
        setPending('invalid-manual-score', 'risk');
      } else {
        result.score = displayManualScore(i.score);
        add(classifyScore(i.score), `${manualModel ?? 'SCORE2'} oficial introducido: ${format(result.score, 2)} %${i.onTreatment ? ' (histórico previo al tratamiento)' : ''}.`);
      }
    } else {
      setPending('missing-score-inputs', 'risk');
    }
  }
  if (!hasCondition && !result.model && !historicalManual) {
    result.notices.push('SCORE2/SCORE2-OP se aplican de 40 a 89 años. Fuera de ese intervalo, valoración clínica individual.');
    setPending('judgement-age', 'risk', true);
  }
  if (excludesScore && i.scoreMode === 'manual' && i.score !== null) result.notices.push('El SCORE2 introducido se ignora por existir una condición que exige otra vía de clasificación.');
  candidates.sort((a, b) => RANK[b.category] - RANK[a.category]);
  result.category = candidates[0]?.category ?? null;
  result.reasons = candidates.map(c => c.reason);
  if (incomplete && result.category !== 'very-high') {
    if (diabetesFloorPending) {
      result.provisionalMinimum = 'high';
      result.notices.push('Recuento de factores mayores pendiente: el riesgo es al menos alto de forma provisional. Completa los factores antes de fijar el objetivo; ≥3 pueden elevarlo a muy alto.');
    }
    result.category = null;
    result.error = 'Completa los datos de diabetes/ERC antes de fijar el objetivo.';
  }
  result.original = result.category;
  if (i.reclassified && i.reclassificationReason.trim().length >= 8 && !incomplete &&
    (!result.category || RANK[i.reclassified] >= RANK[result.category])) {
    result.category = i.reclassified;
    result.manual = true;
    result.reasons.unshift(`Categoría indicada por el profesional: ${i.reclassificationReason.trim()}`);
  }
  if (result.category) {
    result.pendingCode = null;
    result.pendingStep = null;
    result.requiresJudgement = false;
  } else if (!result.pendingCode) {
    result.pendingCode = 'other';
    result.pendingStep = 'risk';
  }
  if (result.score !== null && (i.age < 50 || i.age >= 70)) {
    result.notices.push('Cortes fijos 2/10/20 % de la tabla 3 (ESC/EAS 2025). La guía ESC 2021 de prevención usaba umbrales por edad (<50 años: 2,5 y 7,5 %; ≥70 años: 7,5 y 15 %): en este grupo de edad la clasificación puede diferir. Valora modificadores y, en personas jóvenes, el riesgo a largo plazo.');
  }
  if (i.age >= 75) result.notices.push('En edad avanzada, individualiza según fragilidad, comorbilidad, interacciones y preferencias.');
  return result;
}

/* Notices that explain why no category could be assigned. */
const BLOCKING = [/^No calcules SCORE2/, /^No uses SCORE2/, /^Completa/, /^SCORE2 sin calcular/, /^Confirma/, /^SCORE2\/SCORE2-OP se aplican/, /^Falta un FG/, /^Diabetes fuera de las categorías/, /^ERC con FG ≥60/];
/** Why the risk is still pending, in one sentence; null when a category exists. Never leave the user without a reason. */
export function pendingReason(r: RiskResult): string | null {
  if (r.category) return null;
  if (r.error && /^(Corrige|Introduce|Ámbito)/.test(r.error)) return r.error;
  const provisional = r.notices.find(text => text.startsWith('Recuento de factores mayores pendiente:'));
  if (provisional) return provisional;
  const notice = r.notices.find(text => BLOCKING.some(rule => rule.test(text)));
  if (notice) return notice;
  if (r.error) return r.error;
  if (r.scoreEligible) return 'Faltan datos para SCORE2: sexo, tabaquismo, colesterol total, HDL-c y PA sistólica, o el resultado oficial confirmado.';
  return 'Completa el contexto clínico para clasificar el riesgo.';
}
