import { useEffect, useId, useRef } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './Modal.css';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/** Keyboard behaviour shared by the app's modal dialogs: Escape cancels, Tab stays inside. */
export function handleModalKeys(e: ReactKeyboardEvent<HTMLElement>, root: HTMLElement | null, onCancel: () => void): void {
  // The dialog is modal: nothing typed here should reach the global shortcuts.
  e.stopPropagation();
  // Those shortcuts are also what normally cancels the browser's own
  // Ctrl+S / Ctrl+O ("Save page as…", file picker); do that part here so the
  // native dialogs do not open over the modal in the web build.
  if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'o')) e.preventDefault();
  if (e.key === 'Escape') {
    e.preventDefault();
    onCancel();
    return;
  }
  if (e.key !== 'Tab' || !root) return;
  const els = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (els.length === 0) return;
  const first = els[0]!;
  const last = els[els.length - 1]!;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === root || !root.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !root.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

interface ModalProps {
  title: string;
  testId: string;
  /** Escape, the close button, or a press on the backdrop. */
  onCancel: () => void;
  /** Work is running: a stray press on the backdrop must not cancel it. */
  busy?: boolean;
  /** Files dropped while the dialog is open. Without it, drops go to the document as usual. */
  onDropFiles?: (files: File[]) => void;
  footer: ReactNode;
  children: ReactNode;
}

export function Modal({ title, testId, onCancel, busy = false, onDropFiles, footer, children }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    return () => {
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  // Take the focus when opening, and take it back whenever the focused control
  // disappears or is disabled: keystrokes must not reach the global shortcuts.
  useEffect(() => {
    const root = dialogRef.current;
    const active = document.activeElement;
    if (root && (!root.contains(active) || active?.matches(':disabled'))) root.focus();
  });

  const onDrag = (e: ReactDragEvent) => {
    if (!onDropFiles || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation(); // the window-wide drop zone would add the files to the document
    if (e.type === 'dragover') e.dataTransfer.dropEffect = 'copy';
    if (e.type === 'drop') onDropFiles(Array.from(e.dataTransfer.files));
  };

  return createPortal(
    <div
      className="modal-backdrop"
      // Not onPointerDown: on a touch screen the tap would go on to click whatever is behind the dialog.
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault(); // keeps the focus in the dialog
        if (!busy) onCancel();
      }}
      onClick={() => undefined} // iOS sends mouse events for a tap only to elements that listen for clicks
      onDragEnter={onDrag}
      onDragOver={onDrag}
      onDragLeave={onDrag}
      onDrop={onDrag}
    >
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        tabIndex={-1}
        onKeyDown={(e) => handleModalKeys(e, dialogRef.current, onCancel)}
      >
        <header className="modal-header">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn btn-icon modal-close" aria-label="Close" title="Close (Esc)" onClick={onCancel}>
            <CloseIcon />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        <footer className="modal-footer">{footer}</footer>
      </div>
    </div>,
    document.body,
  );
}
