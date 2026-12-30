import { useEditorStore } from '@/state/store';

export function EmptyState({ onOpen }: { onOpen: () => void }) {
  const setConvertDialog = useEditorStore((s) => s.setConvertDialog);
  return (
    <div className="empty-state" data-testid="empty-state">
      <div className="empty-card">
        <div className="empty-icon" aria-hidden>
          📄
        </div>
        <h1>Drop PDFs or images here</h1>
        <p>Merge files, rearrange and rotate pages, add text, draw, highlight and sign. Nothing leaves your computer.</p>
        <button className="btn btn-primary" onClick={onOpen} data-testid="open-button">
          Open files…
        </button>
        <div className="empty-convert">
          <span>Or just convert:</span>
          <button className="btn" onClick={() => setConvertDialog('to-pdf')} data-testid="convert-to-pdf">
            Images to PDF…
          </button>
          <button className="btn" onClick={() => setConvertDialog('to-images')} data-testid="convert-to-images">
            PDF to images…
          </button>
        </div>
        <p className="hint">Supports .pdf, .png, .jpg, .webp — drop several at once to merge them.</p>
      </div>
    </div>
  );
}
