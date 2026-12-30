# Converter dialogs — test ids (module M10)

`src/components/Convert/ConvertDialogs.tsx` renders the dialog named by `store.convertDialog`
(`'to-images' | 'to-pdf' | null`) on top of the shared `src/components/Modal.tsx`. Problems are
reported through `notice`, which sits above the dialogs.

Entry points: `convert-to-pdf` / `convert-to-images` (start screen), `tb-images-to-pdf` /
`tb-export-images` (toolbar overflow menu `tb-menu`), and the desktop File menu items
`images-to-pdf` / `export-images`.

## PDF to images (`to-images-dialog`)

| test id | behaviour |
| --- | --- |
| `to-images-choose`, `to-images-input` | only without an open document: pick a PDF, which opens it and then shows the options. |
| `to-images-all`, `to-images-selected` | radios. "Selected" = `targetPageIds()` (selection, else the active page). Hidden for a one-page document. |
| `to-images-format` | select `png` \| `jpeg`. |
| `to-images-dpi` | select `72` \| `150` (default) \| `300` \| `600`. |
| `to-images-save` | runs `savePagesAsImages()`. One page → one file (`<name>-page-3.png`, numbered by position in the document). Several → web: `<name>-images.zip`; desktop: folder dialog, then a new folder `<name>-images` (`… (2)` when taken). Closes when saved. |
| `to-images-progress` | `Page 3 of 30…` while running. |
| `to-images-cancel` | closes; while running it reads "Stop", aborts, discards what was written and keeps the dialog open. Escape does the same; a press on the backdrop is ignored while running. |

## Images to PDF (`to-pdf-dialog`)

| test id | behaviour |
| --- | --- |
| `to-pdf-choose`, `to-pdf-input` | add images; each batch is sorted by name (numeric). Dropping files on the dialog does the same. Non-images are refused with a notice. |
| `to-pdf-list`, `to-pdf-item` | one row per image; buttons are labelled `Move <file> up`, `Move <file> down`, `Remove <file>`. |
| `to-pdf-size` | select `image` (default: page in the shape of the image, long side 11 in, no borders) \| `Letter` \| `A4`. |
| `to-pdf-save` | `saveImagesAsPdf()`: a separate PDF named after the first image; the open document is not touched. One unreadable image stops it and nothing is saved. Files are read by content, so a mislabelled GIF or PDF works. |
| `to-pdf-open` | adds the images as pages of the working document and shows the grid. Reads "Open to edit" or, with pages open, "Add to open document". |
| `to-pdf-progress`, `to-pdf-cancel` | progress text; cancel is disabled while running. |
