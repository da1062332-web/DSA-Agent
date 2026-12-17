import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocumentPreviewPane } from './DocumentViewerDialog';

describe('DocumentPreviewPane', () => {
  it('renders inline image preview with zoom-out, reset (100%), and zoom-in controls', () => {
    const html = renderToString(
      <DocumentPreviewPane
        url="blob:https://app.test/pan-card"
        fileName="pan-card.png"
        mimeType="image/png"
      />,
    );
    const clean = html.replaceAll('<!-- -->', '');
    expect(clean).toContain('pan-card.png');
    expect(clean).toContain('document-viewer.zoom-out');
    expect(clean).toContain('document-viewer.zoom-reset');
    expect(clean).toContain('document-viewer.zoom-in');
    expect(clean).toContain('100%');
    expect(clean).toContain('document-viewer.image');
    expect(clean).not.toContain('document-viewer.iframe');
  });

  it('renders inline PDF preview iframe with #zoom=100 when mimeType is application/pdf', () => {
    const html = renderToString(
      <DocumentPreviewPane
        url="blob:https://app.test/bank-statement"
        fileName="bank-statement.pdf"
        mimeType="application/pdf"
      />,
    );
    const clean = html.replaceAll('<!-- -->', '');
    expect(clean).toContain('bank-statement.pdf');
    expect(clean).toContain('document-viewer.iframe');
    expect(clean).toContain('blob:https://app.test/bank-statement#zoom=100');
  });
});
