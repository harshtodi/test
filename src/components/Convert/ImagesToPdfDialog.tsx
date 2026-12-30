import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '@/state/store';
import { openFiles } from '@/app/actions';
import { isReadableImage, saveImagesAsPdf } from '@/app/convert';
import { CloseIcon, Modal } from '@/components/Modal';
import type { ImagePageSize } from '@/core/types';
import './Convert.css';

interface Picked {
  file: File;
  /** Object URL for the preview; also the row's key. */
  url: string;
}

/** Images → PDF: one page per image, saved as a new PDF or added to the open document. */
export function ImagesToPdfDialog() {
  const hasPages = useEditorStore((s) => s.pages.length > 0);
  const [images, setImages] = useState<Picked[]>([]);
  const [pageSize, setPageSize] = useState<ImagePageSize>('image');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const all = urls.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
    };
  }, []);

  const running = progress !== null;
  const close = () => useEditorStore.getState().setConvertDialog(null);
  const cancel = () => {
    if (!running) close();
  };

  const add = (files: File[]) => {
    if (running) return;
    const rejected = files.filter((f) => !isReadableImage(f));
    if (rejected.length) {
      const names = rejected.slice(0, 2).map((f) => f.name).join(', ') + (rejected.length > 2 ? ` and ${rejected.length - 2} more` : '');
      useEditorStore.getState().notify('error', `Only PNG, JPEG, WebP, GIF, BMP and AVIF images can be added here, not ${names}`);
    }
    // File dialogs return files in no useful order; "scan 2" goes before "scan 10".
    const added = files
      .filter(isReadableImage)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((file) => ({ file, url: URL.createObjectURL(file) }));
    for (const { url } of added) urls.current.add(url);
    setImages((prev) => [...prev, ...added]);
  };

  const remove = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
    setImages((prev) => prev.filter((p) => p.url !== url));
  };

  const move = (index: number, delta: -1 | 1) =>
    setImages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });

  const files = images.map((p) => p.file);

  const save = async () => {
    setProgress({ done: 0, total: files.length });
    const saved = await saveImagesAsPdf(files, pageSize, (done, total) => setProgress({ done, total }));
    setProgress(null);
    if (saved) close();
  };

  const openAsPages = () => {
    close();
    useEditorStore.getState().setViewMode('grid');
    void openFiles(files, { imagePageSize: pageSize });
  };

  return (
    <Modal
      title="Images to PDF"
      testId="to-pdf-dialog"
      onCancel={cancel}
      onDropFiles={add}
      footer={
        <>
          {progress && (
            <span className="modal-footer-note" role="status" data-testid="to-pdf-progress">
              Image {Math.min(progress.done + 1, progress.total)} of {progress.total}…
            </span>
          )}
          <button type="button" className="btn" data-testid="to-pdf-cancel" disabled={running} onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn" data-testid="to-pdf-open" disabled={running || images.length === 0} onClick={openAsPages}>
            {hasPages ? 'Add to open document' : 'Open to edit'}
          </button>
          <button type="button" className="btn btn-primary" data-testid="to-pdf-save" disabled={running || images.length === 0} onClick={() => void save()}>
            Save as PDF…
          </button>
        </>
      }
    >
      <input
        ref={inputRef}
        data-testid="to-pdf-input"
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          add(picked);
        }}
      />
      {images.length === 0 ? (
        <p>Choose images or drop them here. Each one becomes a page of the PDF.</p>
      ) : (
        <ol className="convert-list" data-testid="to-pdf-list">
          {images.map(({ file, url }, i) => (
            <li key={url} data-testid="to-pdf-item">
              <img src={url} alt="" draggable={false} loading="lazy" decoding="async" />
              <span className="convert-name" title={file.name}>
                {file.name}
              </span>
              <button type="button" className="btn btn-icon" aria-label={`Move ${file.name} up`} title="Move up" disabled={running || i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button type="button" className="btn btn-icon" aria-label={`Move ${file.name} down`} title="Move down" disabled={running || i === images.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
              <button type="button" className="btn btn-icon" aria-label={`Remove ${file.name}`} title="Remove" disabled={running} onClick={() => remove(url)}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div>
        <button type="button" className={`btn${images.length === 0 ? ' btn-primary' : ''}`} data-testid="to-pdf-choose" disabled={running} onClick={() => inputRef.current?.click()}>
          {images.length === 0 ? 'Choose images…' : 'Add more images…'}
        </button>
      </div>
      <label className="convert-row">
        <span className="convert-label">Page size</span>
        <select data-testid="to-pdf-size" value={pageSize} disabled={running} onChange={(e) => setPageSize(e.target.value as ImagePageSize)}>
          <option value="image">Match each image, no borders</option>
          <option value="Letter">US Letter</option>
          <option value="A4">A4</option>
        </select>
      </label>
    </Modal>
  );
}
