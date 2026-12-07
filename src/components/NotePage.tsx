import { useLayoutEffect, useRef } from 'react';
import type { ClinicalInput, RiskResult } from '../clinical/types';
import type { TargetResult } from '../clinical/targets';
import { hasSpecialBlock, selectedRegimen, specialBlockLabels, type RegimenId } from '../clinical/medications';
import { ACTION_LABEL, PCSK9_OPTIONS, STATIN_DRUGS, STATIN_OPTIONS, chooseAction, defaultAction, defaultControl, missingRegimenComponents, noteCautions, type NoteAction, type NoteChoices } from '../clinical/note';
import { dialysisGuidance } from '../clinical/medications';
import { rxBlockReason } from '../clinical/safety';
import { Check, Chips, Icon, Notice } from './ui';
import { RosuvastatinClearanceField, RxVerifications } from './TreatmentAlgorithm';

const MISSING_TEXT: Record<string, string> = {
  high: 'estatina de alta intensidad',
  moderate: 'estatina de intensidad moderada',
  pcsk9: 'alirocumab o evolocumab',
};

export function NotePage({ data: d, risk, target, choices: c, onChange, update, regimen, noteText, onCopy, status }: {
  data: ClinicalInput; risk: RiskResult; target: TargetResult | null; choices: NoteChoices;
  update: (patch: Partial<ClinicalInput>) => void;
  onChange: (patch: Partial<NoteChoices>) => void; regimen: RegimenId | null; noteText: string; onCopy: () => void; status: string;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const action = c.action ?? defaultAction(d, target, risk);
  const control = c.control ?? defaultControl(d, risk, target, c);
  const specialBlocked = hasSpecialBlock(d);
  const specialList = specialBlockLabels(d);
  const cautions = noteCautions(c, d);
  const marked = selectedRegimen(d.tolerance, regimen);
  const missing = missingRegimenComponents(c, regimen, d).map(g => MISSING_TEXT[g]).filter(Boolean);
  const dialysis = dialysisGuidance(d);
  const incompleteCase = d.age === null && !risk.category;
  const set = onChange;
  /* Grow the box to fit the note so nothing is hidden before copying. */
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 4}px`; }, [noteText]);

  return <section className="note-page" aria-label="Nota para la historia">
    <div className="note-choices">
      <h2>Tratamiento elegido</h2>
      <p className="caption">Elige principio activo y dosis; la nota se actualiza al momento. No hay nada marcado por defecto.</p>
      {incompleteCase && <Notice>Valoración sin datos clínicos básicos: la nota queda en borrador pendiente hasta completar los datos o elegir una pauta expresa.</Notice>}
      {specialBlocked && <Notice tone="warning">Situación clínica activa ({specialList.join(', ')}): se suspende la selección de fármacos en la nota hasta una valoración individual y revisión de fichas técnicas.{dialysis && <> {dialysis.step}</>}</Notice>}
      {marked && !specialBlocked && <p className="note-marked">Combinación elegida en «Pauta»: <strong>{marked.name}</strong> (≈{marked.reduction} %). Puedes cambiar cualquier fármaco o dosis aquí.</p>}
      {missing.length > 0 && !specialBlocked && <Notice tone="warning">Combinación elegida incompleta: falta concretar {missing.join(' y ')}. Elige la molécula y dosis antes de copiar la nota definitiva.</Notice>}

      {!specialBlocked && <>
        <fieldset className="rx-group"><legend>Acción</legend>
          <div className="segmented">{(['start', 'change', 'keep'] as NoteAction[]).map(a => <button type="button" key={a} className={action === a ? 'selected' : ''} aria-pressed={action === a} onClick={() => set(chooseAction(c, a))}>{ACTION_LABEL[a]}</button>)}</div>
          <small>Al cambiar la acción, el control a 4–6 semanas vuelve a su valor por defecto (sí al iniciar o ajustar; no al mantener).</small>
        </fieldset>

        {d.tolerance === 'none'
          ? <p className="caption rx-none">Intolerancia completa a estatinas: no se ofrecen estatinas.</p>
          : <fieldset className="rx-group" data-group="high"><legend>Estatina</legend>
            <RosuvastatinClearanceField data={d} update={update}/>
            <RxVerifications data={d} choices={c} onChange={set}/>
            {STATIN_DRUGS.map(drug => <div className="dose-row" key={drug}>
              <span className="dose-drug">{drug}</span>
              <Chips options={STATIN_OPTIONS.filter(o => o.drug === drug)} value={c.statin} onPick={statin => set({ statin })} blockedReason={id => rxBlockReason(id, d, c)}/>
            </div>)}
            <p className="caption">«alta»: estatina de alta intensidad; el resto, intensidad moderada.{d.hiv && ' VIH: pitavastatina y pravastatina tienen menos interacciones con el tratamiento antirretroviral; simvastatina está contraindicada con inhibidores de la proteasa o cobicistat.'}</p>
          </fieldset>}

        <fieldset className="rx-group" data-group="eze"><legend>Ezetimiba</legend>
          <Check label="Ezetimiba 10 mg/24 h" checked={c.eze} onChange={eze => set({ eze })}/>
        </fieldset>
        <fieldset className="rx-group" data-group="ba"><legend>Ácido bempedoico</legend>
          <Check label="Ácido bempedoico 180 mg/24 h" checked={c.ba} onChange={ba => set({ ba })}/>
        </fieldset>
        <fieldset className="rx-group" data-group="pcsk9"><legend>Anti-PCSK9 (subcutáneo)</legend>
          {['Alirocumab', 'Evolocumab'].map(drug => <div className="dose-row" key={drug}>
            <span className="dose-drug">{drug}</span>
            <Chips options={PCSK9_OPTIONS.filter(o => o.drug === drug)} value={c.pcsk9} onPick={pcsk9 => set({ pcsk9 })}/>
          </div>)}
        </fieldset>
        {cautions.map(text => <Notice tone="warning" key={text}>{text}</Notice>)}
      </>}

      <fieldset className="rx-group"><legend>Seguimiento</legend>
        <Check label="Perfil lipídico en 4–6 semanas" detail={action === 'keep' ? 'En pacientes estables en objetivo suele bastar el seguimiento anual habitual salvo indicación clínica.' : undefined} checked={control} onChange={nextControl => set({ control: nextControl })}/>
        <div className="field"><label htmlFor="note-comment">Comentario (opcional, sin datos identificativos)</label>
          <input id="note-comment" maxLength={200} value={c.comment} placeholder="Ej.: reforzar adherencia y dieta" onChange={e => set({ comment: e.target.value })}/></div>
      </fieldset>
    </div>

    <aside className="note-out">
      <h2>Nota para la historia</h2>
      <textarea ref={box} readOnly value={noteText} aria-label="Nota para copiar" rows={noteText.split('\n').length + 1}/>
      <button type="button" className="primary-button" onClick={onCopy}><Icon name="copy" size={18}/>Copiar nota</button>
      <p className="note-status" role="status">{status}</p>
      <p className="caption">Revísala antes de pegarla. La aplicación no guarda nada: la nota solo sale si la copias.</p>
    </aside>
  </section>;
}
