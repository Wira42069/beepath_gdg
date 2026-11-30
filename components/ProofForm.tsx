'use client';
// Proof of completion: a file (JPG, JPEG, PNG, TIFF, PDF, up to 5 MB, images at least 700 x 700)
// or a link, like the Binus upload form, plus the month it was completed. Saved on this device only.
import { useId, useState } from 'react';
import { thisMonth } from '@/lib/format';
import { ACCEPT, checkLink, checkMonth } from '@/lib/proofRules';
import { formatSize, makeSampleFile, prepareFile, putProofFile, type PreparedFile } from '@/lib/proofStore';
import { saveCompletion, type CompletedEntry } from '@/lib/store';

type Props = {
  certId: string;
  certTitle: string;
  skillId: string | null;
  existing?: CompletedEntry;
  onSaved: () => void;
  onCancel: () => void;
};

export function ProofForm({ certId, certTitle, skillId, existing, onSaved, onCancel }: Props) {
  const id = useId();
  const [mode, setMode] = useState<'file' | 'link'>(existing?.proof?.kind === 'link' ? 'link' : 'file');
  const [file, setFile] = useState<(PreparedFile & { sample?: boolean }) | null>(null);
  const [link, setLink] = useState(existing?.proof?.kind === 'link' ? existing.proof.url : '');
  const [month, setMonth] = useState(existing?.completedOn ?? thisMonth());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(f: File | undefined) {
    setError(null);
    setFile(null);
    if (!f) return;
    setBusy(true);
    const r = await prepareFile(f);
    setBusy(false);
    if (r.ok) setFile(r.file); else setError(r.error);
  }

  async function useSample() {
    setError(null);
    setBusy(true);
    try {
      setFile({ ...(await makeSampleFile(certTitle)), sample: true });
      setMode('file');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the sample file.');
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const monthProblem = checkMonth(month);
    if (monthProblem) return setError(monthProblem);
    setBusy(true);
    try {
      if (mode === 'file') {
        if (!file) {
          if (existing?.proof?.kind === 'file') {
            saveCompletion(certId, { skillId: existing.skillId ?? skillId, completedOn: month, proof: existing.proof });
            return onSaved();
          }
          return setError('Choose your certificate file, or use a sample file for testing.');
        }
        await putProofFile(certId, file.blob, file.name, file.type);
        saveCompletion(certId, {
          skillId: existing?.skillId ?? skillId,
          completedOn: month,
          proof: { kind: 'file', name: file.name, type: file.type, size: file.size, ...(file.sample ? { sample: true } : {}) },
        });
      } else {
        const r = checkLink(link);
        if (!r.ok) return setError(r.error);
        saveCompletion(certId, { skillId: existing?.skillId ?? skillId, completedOn: month, proof: { kind: 'link', url: r.url } });
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? `Could not save: ${err.message}` : 'Could not save on this device.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="proof-form" onSubmit={save} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{existing ? 'Replace your proof' : 'Mark as completed'}</h3>
      <fieldset>
        <legend>Proof of completion</legend>
        <div className="choice-row" role="radiogroup" aria-label="Proof type">
          <button type="button" className="choice" role="radio" aria-checked={mode === 'file'} aria-pressed={mode === 'file'} onClick={() => setMode('file')}>File</button>
          <button type="button" className="choice" role="radio" aria-checked={mode === 'link'} aria-pressed={mode === 'link'} onClick={() => setMode('link')}>Link</button>
        </div>
        {mode === 'file' ? (
          <div className="proof-file">
            <label className="file-pick">
              <span>Certificate file</span>
              <input type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0])} aria-describedby={`${id}-rules`} />
            </label>
            <button type="button" className="btn ghost" onClick={useSample} disabled={busy}>Use a sample file</button>
            {file && (
              <p className="chosen">
                {file.name} · {formatSize(file.size)} {file.sample && <span className="badge sample">Sample file</span>}
              </p>
            )}
            {!file && existing?.proof?.kind === 'file' && <p className="chosen muted">Current: {existing.proof.name}</p>}
            <p className="fine" id={`${id}-rules`}>JPG, JPEG, PNG, TIFF or PDF, up to 5 MB. Images at least 700 x 700 pixels; a clear, colour scan works best.</p>
          </div>
        ) : (
          <label className="proof-link">
            <span>Link to your certificate</span>
            <input type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" maxLength={500} />
          </label>
        )}
      </fieldset>
      <label className="month">
        <span>Completed in</span>
        <input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} required />
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <p className="fine">Saved only on this device; BeePath does not check it. Clearing your browser data deletes it, so keep your original file.</p>
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn ghost cancel" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
