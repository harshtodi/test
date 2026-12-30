import { describe, expect, it } from 'vitest';
import { imageBaseName, imageFileNames } from '../../src/core/image-export';

describe('imageBaseName', () => {
  it("drops .pdf and the app's own -edited suffix", () => {
    expect(imageBaseName('report-edited.pdf')).toBe('report');
    expect(imageBaseName('Report.PDF')).toBe('Report');
    expect(imageBaseName('my-edited-notes.pdf')).toBe('my-edited-notes');
    expect(imageBaseName('v1.2-edited.pdf')).toBe('v1.2');
  });

  it('never returns an empty name', () => {
    expect(imageBaseName('-edited.pdf')).toBe('-edited');
    expect(imageBaseName('.pdf')).toBe('document');
  });
});

describe('imageFileNames', () => {
  it('uses the position in the document, padded so that names sort in page order', () => {
    const names = imageFileNames('report', [2, 9, 10], 120, 'png');
    expect(names).toEqual(['report-page-002.png', 'report-page-009.png', 'report-page-010.png']);
    expect([...names].sort()).toEqual(names);
  });

  it('writes JPEG files as .jpg', () => {
    expect(imageFileNames('a', [1], 1, 'jpeg')).toEqual(['a-page-1.jpg']);
  });
});
