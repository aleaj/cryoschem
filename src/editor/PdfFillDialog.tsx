/**
 * "Fill from PDF" review dialog: values proposed from the text of PDFs (model/pdfFill.ts, read with pdf.js in
 * pdfText.ts) for one element. Every proposal shows the line and page it came from; nothing changes until the user
 * ticks proposals (and may edit them) and presses Apply, which is one undo step. Lazy-loaded (App.tsx).
 */
import { useEffect, useMemo, useState } from 'react';
import { typeOf } from '../library/registry';
import { applyChoices, checkChoices, findProposals, textAmount, type Choice, type Proposal } from '../model/pdfFill';
import { effectiveParams, newId } from '../model/resolve';
import type { ParamValue, Setup } from '../model/types';
import type { PdfFillRequest } from './pdfFillStore';
import { MAX_PAGES, readPdfText } from './pdfText';

type Update = (fn: (s: Setup) => Setup, coalesce?: string) => void;

interface FileState { name: string; state: 'reading' | 'ok' | 'empty' | 'failed'; text?: string }

const show = (v: ParamValue | undefined) => (v === undefined || v === '' ? '—' : String(v));

export function PdfFillDialog({ setup, update, req, onClose }: { setup: Setup; update: Update; req: PdfFillRequest; onClose: () => void }) {
  const inst = setup.components.find((c) => c.id === req.instId);
  const type = inst ? typeOf(inst.type, setup) : undefined;
  const part = inst?.part ? setup.parts.find((p) => p.id === inst.part) : undefined;
  const [files, setFiles] = useState<FileState[]>(() => req.files.map((f) => ({ name: f.name, state: 'reading' })));
  const [props, setProps] = useState<Proposal[]>([]);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [paramsTo, setParamsTo] = useState<'part' | 'unit'>(req.attachedTo?.kind === 'part' && part ? 'part' : 'unit');
  const [errors, setErrors] = useState<string[]>([]);

  // Read the PDFs one after the other (once per request).
  useEffect(() => {
    let live = true;
    const params = type?.params ?? [];
    (async () => {
      const all: Proposal[] = [];
      for (let i = 0; i < req.files.length; i++) {
        const f = req.files[i];
        const r = await readPdfText(f.bytes);
        if (!live) return;
        let st: FileState;
        if (!r.ok) st = { name: f.name, state: 'failed', text: r.message };
        else if (textAmount(r.pages) < 20) {
          st = { name: f.name, state: 'empty', text: 'No text layer found (a scanned image?): nothing can be read. Text recognition (OCR) is not done here; enter the values by hand.' };
        } else {
          const found = findProposals(r.pages, params, f.name);
          all.push(...found);
          const pages = r.nPages > r.pages.length ? `first ${r.pages.length} of ${r.nPages} pages read` : `${r.nPages} page${r.nPages > 1 ? 's' : ''} read`;
          st = { name: f.name, state: 'ok', text: `${pages}; ${found.length ? `${found.length} value${found.length > 1 ? 's' : ''} found` : 'no labelled serial number, model, manufacturer or parameter value found'}.` };
        }
        setFiles((prev) => prev.map((x, k) => (k === i ? st : x)));
      }
      setProps(all);
    })();
    return () => { live = false; };
    // Once per request (the dialog is keyed by it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const reading = files.some((f) => f.state === 'reading');
  const eff = useMemo(() => (inst ? effectiveParams(inst, setup) : {}), [inst, setup]);
  const nUsing = part ? setup.components.filter((c) => c.part === part.id).length : 0;
  const hasParams = props.some((p) => p.field.startsWith('param:'));

  const current = (p: Proposal): string => {
    if (!inst) return '';
    if (p.field === 'serial') return show(inst.serial);
    if (p.field === 'model') return part ? part.model : '(no part: creates one)';
    if (p.field === 'manufacturer') return part ? show(part.manufacturer) : '(no part)';
    const k = p.field.slice('param:'.length);
    if (paramsTo === 'part' && part) return show(part.params?.[k]);
    return inst.params?.[k] !== undefined ? show(inst.params[k]) : `${show(eff[k])}${eff[k] !== undefined ? (part?.params?.[k] !== undefined ? ' (from part)' : ' (default)') : ''}`;
  };

  const toggle = (i: number) => setTicked((prev) => {
    const next = new Set(prev);
    if (next.has(i)) next.delete(i);
    else {
      // One value per field: ticking one unticks the others of that field.
      props.forEach((p, k) => { if (k !== i && p.field === props[i].field) next.delete(k); });
      next.add(i);
    }
    return next;
  });

  const choices = (): Choice[] => [...ticked].sort((a, b) => a - b).map((i) => ({ field: props[i].field, value: edits[i] ?? props[i].value }));

  const apply = () => {
    if (!inst) return;
    const c = choices();
    const errs = checkChoices(setup, inst.id, c);
    setErrors(errs);
    if (errs.length) return;
    const newPartId = newId(inst.type, setup.parts.map((p) => p.id));
    update((s) => applyChoices(s, inst.id, c, paramsTo, newPartId));
    onClose();
  };

  return (
    <div className="dsf-overlay">
      <div className="dsf-dialog pf-dialog" role="dialog" aria-label="Fill from PDF">
        <h3>Fill from PDF: {inst ? (inst.label || type?.name || inst.id) : req.instId}</h3>
        {!inst && <p className="error">This element no longer exists.</p>}
        <p className="small muted">
          Values found in the text of the PDF, each with the line it was read from: check them against the document. Nothing
          changes until you tick values and press Apply (one undo step). Only clearly labelled text is read; values on plots and
          S-parameters are not read from PDFs (attach a Touchstone file, .s2p …, for S-parameters). At most the first {MAX_PAGES} pages are read.
          {!req.attachedTo && ' The PDF was not attached (see the message in the editor); the values can still be used.'}
        </p>
        <ul className="pf-files">
          {files.map((f, i) => (
            <li key={i} className={f.state === 'failed' || f.state === 'empty' ? 'error' : undefined}>
              <b>{f.name}</b>: {f.state === 'reading' ? 'reading…' : f.text}
            </li>
          ))}
        </ul>

        {!reading && inst && props.length === 0 && files.some((f) => f.state === 'ok') && (
          <p><b>Nothing found.</b> No value could be read from {files.length > 1 ? 'these PDFs' : 'this PDF'}; enter the values by hand in the inspector.</p>
        )}

        {props.length > 0 && inst && <>
          {hasParams && (
            <div className="pf-target small">Parameters go to:{' '}
              <label><input type="radio" checked={paramsTo === 'unit'} onChange={() => setParamsTo('unit')} /> this unit (its own values)</label>{' '}
              <label title={part ? undefined : 'This element has no catalogue part'}>
                <input type="radio" checked={paramsTo === 'part'} disabled={!part} onChange={() => setParamsTo('part')} /> the part (nominal values{nUsing > 1 ? `, shared by ${nUsing} elements` : ''})
              </label>
            </div>
          )}
          <div className="pf-scroll">
            <table className="pf-table">
              <thead><tr><th /><th>Field</th><th>Value read</th><th>Now</th><th>Source</th></tr></thead>
              <tbody>
                {props.map((p, i) => (
                  <tr key={i} className={ticked.has(i) ? 'on' : undefined}>
                    <td><input type="checkbox" checked={ticked.has(i)} onChange={() => toggle(i)} aria-label={`Use ${p.label} ${p.value}`} /></td>
                    <td>{p.label}{p.field === 'model' && !part ? <div className="small muted">creates a catalogue part</div> : null}</td>
                    <td className="pf-val">
                      <input value={edits[i] ?? String(p.value)} onChange={(e) => { const v = e.target.value; setEdits((x) => ({ ...x, [i]: v })); }} spellCheck={false} />
                      {p.unit && <span className="unit">{p.unit}</span>}
                      {p.note && <div className="small pf-note">{p.note}</div>}
                    </td>
                    <td className="small">{current(p)}</td>
                    <td className="small">
                      <span className="muted">{p.file ? `${p.file}, ` : ''}p. {p.page}{p.alsoAt ? ` (+${p.alsoAt} more)` : ''}</span>
                      <div className="pf-snippet">{p.snippet}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>}

        {errors.map((e) => <div key={e} className="error small">{e}</div>)}
        <div className="dsf-actions">
          <button className="tbtn primary" disabled={!inst || !ticked.size} onClick={apply}>Apply {ticked.size ? `${ticked.size} value${ticked.size > 1 ? 's' : ''}` : ''}</button>
          <button className="tbtn" onClick={onClose}>{props.length ? 'Cancel' : 'Close'}</button>
        </div>
      </div>
    </div>
  );
}
