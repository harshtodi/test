import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '@/state/store';
import { openFiles } from '@/app/actions';
import { savePagesAsImages } from '@/app/convert';
import { Modal } from '@/components/Modal';
import { targetPageIds } from '@/components/Toolbar/helpers';
import { IMAGE_DPI_CHOICES } from '@/core/image-export';
import type { ImageDpi, ImageFormat } from '@/core/image-export';
import { getPlatform } from '@/platform';
import './Convert.css';

const DPI_LABELS: Record<ImageDpi, string> = {
  72: '72 dpi: small files',
  150: '150 dpi: good on screens',
  300: '300 dpi: good for printing',
  600: '600 dpi: finest detail, very large files',
};

/** PDF → images: saves pages of the open document as PNG or JPEG files. */
export function PagesToImagesDialog() {
  const pageCount = useEditorStore((s) => s.pages.length);
  const selectedCount = useEditorStore((s) => targetPageIds(s).length);
  const importing = useEditorStore((s) => s.busy === 'importing');
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [format, setFormat] = useState<ImageFormat>('png');
  const [dpi, setDpi] = useState<ImageDpi>(150);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const close = () => useEditorStore.getState().setConvertDialog(null);
  const running = progress !== null;

  const save = async () => {
    const s = useEditorStore.getState();
    const pageIds = scope === 'all' ? s.pages.map((p) => p.id) : targetPageIds(s);
    const abort = new AbortController();
    abortRef.current = abort;
    setProgress({ done: 0, total: pageIds.length });
    const saved = await savePagesAsImages({ pageIds, format, dpi }, (done, total) => setProgress({ done, total }), abort.signal);
    abortRef.current = null;
    setProgress(null);
    if (saved) close();
  };

  // While saving, cancelling stops the work and keeps the dialog for another try.
  const cancel = () => (running ? abortRef.current?.abort() : close());

  const count = scope === 'all' ? pageCount : selectedCount;
  const note =
    count < 2
      ? null
      : getPlatform().isElectron
        ? 'You pick a folder; the images go into a new folder inside it.'
        : 'The images are saved together in one ZIP file.';

  return (
    <Modal
      title="Export pages as images"
      testId="to-images-dialog"
      onCancel={cancel}
      busy={running}
      footer={
        <>
          {progress && (
            <span className="modal-footer-note" role="status" data-testid="to-images-progress">
              Page {Math.min(progress.done + 1, progress.total)} of {progress.total}…
            </span>
          )}
          <button type="button" className="btn" data-testid="to-images-cancel" onClick={cancel}>
            {running ? 'Stop' : 'Cancel'}
          </button>
          {pageCount > 0 && (
            <button type="button" className="btn btn-primary" data-testid="to-images-save" disabled={running || importing} onClick={() => void save()}>
              {count === 1 ? 'Save image…' : `Save ${count} images…`}
            </button>
          )}
        </>
      }
    >
      {pageCount === 0 ? (
        <>
          <p>Choose a PDF, and its pages will be saved as PNG or JPEG images.</p>
          <div>
            <button type="button" className="btn btn-primary" data-testid="to-images-choose" disabled={importing} onClick={() => inputRef.current?.click()}>
              {importing ? 'Opening…' : 'Choose a PDF…'}
            </button>
          </div>
          <input
            ref={inputRef}
            data-testid="to-images-input"
            type="file"
            accept=".pdf,application/pdf"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void openFiles(files);
            }}
          />
        </>
      ) : (
        <fieldset className="convert-options" disabled={running}>
          <legend className="sr-only">Image options</legend>
          <div className="convert-row" role="radiogroup" aria-label="Pages">
            <span className="convert-label">Pages</span>
            <div className="convert-choices">
              <label>
                <input type="radio" name="scope" data-testid="to-images-all" checked={scope === 'all'} onChange={() => setScope('all')} />
                {pageCount === 1 ? 'The only page' : `All ${pageCount} pages`}
              </label>
              {pageCount > 1 && (
                <label>
                  <input type="radio" name="scope" data-testid="to-images-selected" checked={scope === 'selected'} onChange={() => setScope('selected')} />
                  {selectedCount === 1 ? 'Only the selected page' : `Only the ${selectedCount} selected pages`}
                </label>
              )}
            </div>
          </div>
          <label className="convert-row">
            <span className="convert-label">Format</span>
            <select data-testid="to-images-format" value={format} onChange={(e) => setFormat(e.target.value as ImageFormat)}>
              <option value="png">PNG: sharpest text</option>
              <option value="jpeg">JPEG: smaller files for scans and photos</option>
            </select>
          </label>
          <label className="convert-row">
            <span className="convert-label">Resolution</span>
            <select data-testid="to-images-dpi" value={dpi} onChange={(e) => setDpi(Number(e.target.value) as ImageDpi)}>
              {IMAGE_DPI_CHOICES.map((d) => (
                <option key={d} value={d}>
                  {DPI_LABELS[d]}
                </option>
              ))}
            </select>
          </label>
          {note && <p>{note}</p>}
        </fieldset>
      )}
    </Modal>
  );
}
