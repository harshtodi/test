import { useEditorStore } from '@/state/store';
import { ImagesToPdfDialog } from './ImagesToPdfDialog';
import { PagesToImagesDialog } from './PagesToImagesDialog';

/** The converter dialogs; which one is open lives in the store (`convertDialog`). */
export function ConvertDialogs() {
  const dialog = useEditorStore((s) => s.convertDialog);
  if (dialog === 'to-images') return <PagesToImagesDialog />;
  if (dialog === 'to-pdf') return <ImagesToPdfDialog />;
  return null;
}
