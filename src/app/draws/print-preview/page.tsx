'use client';

import React, { useEffect, useLayoutEffect, useState, useMemo, useRef, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { PrintBracketView } from '@/components/PrintBracketView';
import { db, resolveActiveTournamentDb } from '@/db/dbClient';
import { Bout, Participant, Club, Category } from '@/db/types';
import { Orientation, FitMode, MarginSize, printMarginMm } from '@/utils/printScaling';

function PrintPreviewContent() {
  const searchParams = useSearchParams();
  const rawCatParam = searchParams.get('catId') || searchParams.get('categoryId');
  
  const [bouts, setBouts] = useState<Bout[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tournamentName, setTournamentName] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Print settings
  const [fitMode, setFitMode] = useState<FitMode>('auto');
  const [orientation, setOrientation] = useState<Orientation>('auto');
  const [marginSize, setMarginSize] = useState<MarginSize>('normal');

  // Custom page selection, e.g. "1-3,5" — empty means print every page
  const [pageRangeInput, setPageRangeInput] = useState('');

  // On-screen preview zoom only — does not affect the actual printed/PDF page size
  const [fitPreviewZoom, setFitPreviewZoom] = useState(100);
  const [manualPreviewZoom, setManualPreviewZoom] = useState<number | null>(null);
  const previewViewport = useRef<HTMLDivElement>(null);
  const previewZoom = manualPreviewZoom ?? fitPreviewZoom;
  const PREVIEW_ZOOM_MIN = 5;
  const PREVIEW_ZOOM_MAX = 150;
  const PREVIEW_ZOOM_STEP = 10;

  const [pdf, setPdf] = useState<{ url: string; settings: string } | null>(null);
  const [preparingPdf, setPreparingPdf] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const autoPrepared = useRef(false);

  const autoPrint = searchParams.get('autoPrint') === 'true';

  useEffect(() => {
    let isMounted = true;
    async function loadData() {
      try {
        // The preview opens in a new tab, where the in-memory tournament is unset.
        const activeTournament = await resolveActiveTournamentDb();
        if (!isMounted) return;
        if (!activeTournament) {
          setLoadError('Open a tournament and launch Print / Save PDF from its draws.');
          return;
        }
        const [catList, pList, clList, bList] = await Promise.all([
          db.categories.list(),
          db.participants.list(),
          db.clubs.list(),
          db.bouts.list(),
        ]);
        if (isMounted) {
          setTournamentName(activeTournament.tournament.name);
          setCategories(catList);
          setParticipants(pList);
          setClubs(clList);
          setBouts(bList);
        }
      } catch (err) {
        if (isMounted) {
          console.error('Error loading print data:', err);
          setLoadError('Could not load the tournament brackets. Reopen the print preview to try again.');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadData();
    return () => { isMounted = false; };
  }, []);

  // Preserve category order and require bracket data for every explicit selection.
  const printableCatIds = useMemo(() => {
    const catIdsWithBouts = new Set(bouts.map(bout => bout.category_id));
    return categories.filter(category => catIdsWithBouts.has(category.id)).map(category => category.id);
  }, [bouts, categories]);
  const requestedCatIds = useMemo(() => {
    if (!rawCatParam || rawCatParam === 'ALL') return null;
    return [...new Set(rawCatParam.split(',').map(id => id.trim()).filter(Boolean))];
  }, [rawCatParam]);
  const selectedCatIds = requestedCatIds ?? printableCatIds;
  const hasMissingBrackets = requestedCatIds?.some(id => !printableCatIds.includes(id)) ?? false;
  const canPrint = !loading && !loadError && !hasMissingBrackets && selectedCatIds.length > 0;

  // Parses input like "1-3,5,7-8" into a set of 1-based page numbers; invalid/empty input means "all pages"
  const parsePageRange = (input: string, totalPages: number): Set<number> | null => {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const pages = new Set<number>();
    for (const part of trimmed.split(',')) {
      const segment = part.trim();
      if (!segment) continue;
      const rangeMatch = segment.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        const start = Math.max(1, parseInt(rangeMatch[1], 10));
        const end = Math.min(totalPages, parseInt(rangeMatch[2], 10));
        for (let p = start; p <= end; p++) pages.add(p);
        continue;
      }
      const single = parseInt(segment, 10);
      if (!Number.isNaN(single) && single >= 1 && single <= totalPages) pages.add(single);
    }
    return pages.size > 0 ? pages : null;
  };

  // Categories actually rendered/printed — auto-narrows to the user's chosen page numbers
  const printCatIds = useMemo(() => {
    const chosenPages = parsePageRange(pageRangeInput, selectedCatIds.length);
    if (!chosenPages) return selectedCatIds;
    return selectedCatIds.filter((_, idx) => chosenPages.has(idx + 1));
  }, [selectedCatIds, pageRangeInput]);

  const pdfSettings = JSON.stringify([printCatIds, orientation, fitMode, marginSize]);
  const pdfUrl = pdf?.settings === pdfSettings ? pdf.url : null;

  const preparePdf = useCallback(async () => {
    const sheets = Array.from(previewViewport.current?.querySelectorAll<HTMLElement>('[data-pdf-sheet]') ?? []);
    if (!sheets.length) return;
    setPreparingPdf(true);
    setPdfError('');
    try {
      const { exportBracketPdf } = await import('@/utils/exportBracketPdf');
      const file = await exportBracketPdf(sheets, orientation !== 'portrait', printMarginMm[marginSize]);
      setPdf({ url: URL.createObjectURL(file), settings: pdfSettings });
    } catch (error) {
      console.error('Could not export draw sheets:', error);
      setPdfError('Could not create the PDF. Try again.');
    } finally {
      setPreparingPdf(false);
    }
  }, [marginSize, orientation, pdfSettings]);

  useEffect(() => {
    if (!pdf) return;
    return () => URL.revokeObjectURL(pdf.url);
  }, [pdf]);

  useEffect(() => {
    if (!canPrint || !autoPrint || autoPrepared.current) return;
    autoPrepared.current = true;
    void preparePdf();
  }, [canPrint, autoPrint, preparePdf]);

  // Fit from the paper's declared size. Measuring an already zoomed element
  // can feed Safari's rounding back into the next zoom calculation.
  useLayoutEffect(() => {
    const viewport = previewViewport.current;
    const sheet = viewport?.querySelector<HTMLElement>('[data-pdf-sheet]');
    const paperWidth = Number.parseFloat(sheet?.style.width ?? '');
    if (!canPrint || !viewport || !Number.isFinite(paperWidth) || paperWidth <= 0) return;

    let lastWidth = 0;
    function fitToWidth(width: number) {
      const availableWidth = Math.floor(width) - 24;
      if (availableWidth <= 0 || availableWidth === lastWidth) return;
      lastWidth = availableWidth;
      const percent = Math.floor(100 * availableWidth / paperWidth);
      setFitPreviewZoom(Math.max(PREVIEW_ZOOM_MIN, Math.min(100, percent)));
    }

    fitToWidth(viewport.clientWidth);
    const observer = new ResizeObserver(([entry]) => fitToWidth(entry.contentRect.width));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [canPrint, printCatIds.length, orientation, marginSize]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-100 text-gray-800">
        <p className="text-xl font-bold animate-pulse">Loading Print Data...</p>
      </div>
    );
  }

  if (!canPrint) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-100 text-gray-800">
        <p role="alert" className="px-6 text-center text-xl font-bold">
          {loadError || (hasMissingBrackets
            ? 'Some selected brackets are unavailable. Return to Draws and reopen the print preview.'
            : 'No brackets found to print. Generate a bracket in Draws first.')}
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-200 print:bg-white pb-10 print:pb-0">
      
      {/* Floating Toolbar (Hidden during actual printing) */}
      <div className="print:hidden sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-slate-900 text-white px-3 py-2 shadow-lg">
        <div className="contents">
          <div className="order-1 font-bold text-sm sm:text-base">
            Print Preview
          </div>
          
          <fieldset disabled={preparingPdf} className="order-3 flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded bg-slate-800 p-2 text-sm">
            <div className="flex items-center gap-2">
              <label htmlFor="print-fitMode" className="text-slate-300">Fit:</label>
              <select id="print-fitMode" value={fitMode} onChange={e => setFitMode(e.target.value as FitMode)} className="bg-slate-700 text-white rounded p-1 text-base sm:text-sm border-none focus:ring-2 focus:ring-blue-500 outline-none">
                <option value="auto">Auto Fit A4</option>
                <option value="width">Fit Width</option>
                <option value="actual">Actual Size</option>
              </select>
            </div>
            
            <div className="flex items-center gap-2">
              <label htmlFor="print-orientation" className="text-slate-300">Orientation:</label>
              <select id="print-orientation" value={orientation} onChange={e => setOrientation(e.target.value as Orientation)} className="bg-slate-700 text-white rounded p-1 text-base sm:text-sm border-none focus:ring-2 focus:ring-blue-500 outline-none">
                <option value="auto">Auto</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="print-marginSize" className="text-slate-300">Margins:</label>
              <select id="print-marginSize" value={marginSize} onChange={e => setMarginSize(e.target.value as MarginSize)} className="bg-slate-700 text-white rounded p-1 text-base sm:text-sm border-none focus:ring-2 focus:ring-blue-500 outline-none">
                <option value="narrow">Narrow (5mm)</option>
                <option value="normal">Normal (8mm)</option>
                <option value="wide">Wide (12mm)</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="print-pageRangeInput" className="text-slate-300">Pages:</label>
              <input
                id="print-pageRangeInput"
                type="text"
                value={pageRangeInput}
                onChange={e => setPageRangeInput(e.target.value)}
                placeholder={`All (1-${selectedCatIds.length})`}
                title='Custom page selection, e.g. "1-3,5" — auto-loads only those pages'
                className="w-28 bg-slate-700 text-white rounded p-1 text-base sm:text-sm border-none focus:ring-2 focus:ring-blue-500 outline-none placeholder:text-slate-400"
              />
              <span className="text-slate-400 text-xs whitespace-nowrap">of {selectedCatIds.length}</span>
            </div>
          </fieldset>
        </div>
        <div className="order-2 flex gap-2">
          <button 
            onClick={() => window.close()} 
            className="px-3 py-2 bg-slate-700 hover:bg-slate-600 rounded text-sm font-semibold transition-colors"
          >
            Close
          </button>
          {pdfUrl ? (
            <a href={pdfUrl} target="_blank" rel="noopener" className="rounded bg-blue-600 px-3 py-2 text-sm font-bold hover:bg-blue-500">
              Open / Print PDF
            </a>
          ) : (
            <button
              onClick={preparePdf}
              disabled={preparingPdf || printCatIds.length === 0}
              className="rounded bg-blue-600 px-3 py-2 text-sm font-bold hover:bg-blue-500 disabled:opacity-60"
            >
              {preparingPdf ? 'Preparing PDF…' : 'Save PDF'}
            </button>
          )}
        </div>
      </div>

      {pdfError && <p role="alert" className="bg-red-50 px-3 py-2 text-red-900">{pdfError}</p>}

      {/* Pages Container - Push down below toolbar */}
      <div ref={previewViewport} className="w-full min-w-0 overflow-x-auto pt-3 pb-24 [contain:inline-size] print:[contain:none] print:overflow-visible print:pt-0 print:pb-0 print:block">
        {/* Use `zoom` (not `transform`) for on-screen scaling — `transform` creates a print
            fragmentation boundary in Chrome that collapses multi-page output into one page. */}
        <style dangerouslySetInnerHTML={{ __html: `
          @media print {
            html, body { overflow: visible !important; }
            .print-preview-page-shell { zoom: 1 !important; overflow: visible !important; }
          }
        ` }} />
        <div className="min-w-full w-max px-3 print:w-auto print:px-0">
        {printCatIds.length === 0 && (
          <p className="print:hidden text-center text-slate-500 py-16">No pages match &quot;{pageRangeInput}&quot;. Try a range like 1-3 or a comma list like 1,3,5.</p>
        )}
        {printCatIds.map((catId, index) => (
          <React.Fragment key={catId}>
            {/* Page number caption (screen only — helps pick values for the Pages box) */}
            <p className="print:hidden max-w-[95vw] mx-auto text-xs font-bold text-slate-600 mb-1">
              Page {index + 1} of {printCatIds.length}
            </p>
            <div 
              className="print-preview-page-shell relative mx-auto w-max shadow-2xl ring-1 ring-slate-200 print:shadow-none print:ring-0 print:!w-full bg-white print:block print:m-0 print:p-0"
              style={{
                boxSizing: 'border-box',
                zoom: previewZoom / 100,
                breakInside: 'avoid',
                pageBreakInside: 'avoid',
                breakAfter: index < printCatIds.length - 1 ? 'page' : 'auto',
                pageBreakAfter: index < printCatIds.length - 1 ? 'always' : 'auto',
              }}
            >
              <PrintBracketView 
                bouts={bouts}
                participants={participants}
                clubs={clubs}
                categories={categories}
                selectedCatId={catId}
                tournamentName={tournamentName}
                orientation={orientation}
                fitMode={fitMode}
                marginSize={marginSize}
              />
              {/* Page number stamp printed on the page itself, bottom-right corner */}
              <div className="hidden print:block" style={{ position: 'absolute', bottom: '4px', right: '8px', fontSize: '7px', fontWeight: 700, color: '#64748b' }}>
                Page {index + 1} of {printCatIds.length}
              </div>
            </div>
            
            {/* Spacing for Screen View (Hidden in Print) */}
            {index < printCatIds.length - 1 && (
              <div className="h-10 print:hidden" />
            )}
          </React.Fragment>
        ))}
        </div>
      </div>

      {/* Floating Zoom Control (Screen only) */}
      <div className="print:hidden fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-slate-900 text-white px-4 py-2 rounded-full shadow-lg">
        <button
          onClick={() => setManualPreviewZoom(Math.max(PREVIEW_ZOOM_MIN, previewZoom - PREVIEW_ZOOM_STEP))}
          disabled={previewZoom <= PREVIEW_ZOOM_MIN}
          title="Reduce preview size"
          className="w-7 h-7 flex items-center justify-center rounded-full bg-slate-700 hover:bg-slate-600 disabled:opacity-40 font-bold cursor-pointer"
        >
          −
        </button>
        <span className="text-sm font-bold w-12 text-center select-none">{previewZoom}%</span>
        <button
          onClick={() => setManualPreviewZoom(Math.min(PREVIEW_ZOOM_MAX, previewZoom + PREVIEW_ZOOM_STEP))}
          disabled={previewZoom >= PREVIEW_ZOOM_MAX}
          title="Increase preview size"
          className="w-7 h-7 flex items-center justify-center rounded-full bg-slate-700 hover:bg-slate-600 disabled:opacity-40 font-bold cursor-pointer"
        >
          +
        </button>
        <button
          onClick={() => setManualPreviewZoom(null)}
          title="Fit preview to screen"
          className="text-xs text-slate-300 hover:text-white underline ml-1 cursor-pointer"
        >
          Fit screen
        </button>
      </div>
    </div>
  );
}

export default function PrintPreviewPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center">Loading Preview...</div>}>
      <PrintPreviewContent />
    </Suspense>
  );
}
