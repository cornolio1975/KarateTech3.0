/** Capture complete draw sheets at their unzoomed size and place one on each A4 page. */
export async function exportBracketPdf(sheets: HTMLElement[], landscape: boolean, marginMm: number): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas-pro'),
    import('jspdf'),
  ]);
  const orientation = landscape ? 'landscape' : 'portrait';
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({ title: 'KarateTech 3.0 Draw Sheets' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  await document.fonts.ready;
  for (const [index, sheet] of sheets.entries()) {
    const canvas = await html2canvas(sheet, {
      backgroundColor: '#ffffff',
      scale: 2,
      useCORS: true,
      logging: false,
      onclone: (_document, clonedSheet) => {
        const shell = clonedSheet.closest<HTMLElement>('.print-preview-page-shell');
        shell?.style.setProperty('zoom', '1');
      },
    });

    if (index > 0) pdf.addPage('a4', orientation);
    const ratio = Math.min(
      (pageWidth - 2 * marginMm) / canvas.width,
      (pageHeight - 2 * marginMm - 5) / canvas.height,
    );
    const width = canvas.width * ratio;
    const height = canvas.height * ratio;
    try {
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.96), 'JPEG', (pageWidth - width) / 2, marginMm, width, height);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    pdf.setFontSize(8);
    pdf.setTextColor('#64748b');
    pdf.text(`Page ${index + 1} of ${sheets.length}`, pageWidth - marginMm, pageHeight - marginMm, { align: 'right' });
  }
  return pdf.output('blob');
}
