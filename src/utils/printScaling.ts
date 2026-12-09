export type PaperSize = 'A4' | 'A3' | 'A2';
export type Orientation = 'portrait' | 'landscape' | 'auto';
export type FitMode = 'auto' | 'actual' | 'width';
export type MarginSize = 'narrow' | 'normal' | 'wide';

export const printMarginMm: Record<MarginSize, number> = { narrow: 5, normal: 8, wide: 12 };

export interface PrintDimensions {
  paperSize: PaperSize;
  orientation: 'portrait' | 'landscape'; // Resolved orientation
  bracketBaseWidthPx: number;
  bracketBaseHeightPx: number;
  scaleFactor: number;
  marginMm: number;
}

/**
 * Calculates the best paper size, orientation, and scaling factor for a bracket.
 * 
 * @param competitorCount Number of competitors in the category
 * @param rounds Number of rounds in the bracket
 * @param isRoundRobin Whether this is a round-robin format
 * @param prefOrientation User's preferred orientation
 * @param prefFitMode User's preferred fit mode
 * @param prefMargin User's preferred margin size
 */
export function calculatePrintDimensions(
  competitorCount: number, 
  rounds: number,
  isRoundRobin: boolean,
  prefOrientation: Orientation = 'auto',
  prefFitMode: FitMode = 'auto',
  prefMargin: MarginSize = 'normal',
  roundRobinBoutCount = 0
): PrintDimensions {
  
  const marginMm = printMarginMm[prefMargin];

  const paperSize: PaperSize = 'A4';
  // Karate draw brackets expand horizontally: default orientation is landscape
  let resolvedOrientation: 'portrait' | 'landscape' = 'landscape';
  if (prefOrientation === 'portrait') {
    resolvedOrientation = 'portrait';
  } else if (prefOrientation === 'landscape') {
    resolvedOrientation = 'landscape';
  } else {
    // Auto: landscape is standard for tournament tree brackets
    resolvedOrientation = 'landscape';
  }

  // 2. Standard paper pixel dimensions (at ~96 DPI screen/print baseline)
  // A4 Landscape: 1123 x 794 px
  const paperSizes = {
    'A4': { portrait: { w: 794, h: 1123 }, landscape: { w: 1123, h: 794 } },
    'A3': { portrait: { w: 1123, h: 1587 }, landscape: { w: 1587, h: 1123 } },
    'A2': { portrait: { w: 1587, h: 2245 }, landscape: { w: 2245, h: 1587 } }
  };

  // Safe printable area (subtract margins, approx 1mm = 3.78px)
  const marginPx = marginMm * 3.78;
  // Keep a small safety allowance for the browser print box and bracket border.
  const availableWidth = paperSizes[paperSize][resolvedOrientation].w - (marginPx * 2) - 8;
  // Reserve space for the header, category banner, footer, and copyright line.
  const availableHeight = paperSizes[paperSize][resolvedOrientation].h - (marginPx * 2) - 175;

  if (isRoundRobin) {
    const bracketBaseWidthPx = 1050;
    const bracketBaseHeightPx = Math.max(680, 75 + 115 * roundRobinBoutCount);
    const scaleFactor = Math.min(
      1,
      availableWidth / bracketBaseWidthPx,
      availableHeight / bracketBaseHeightPx
    );

    return {
      paperSize,
      orientation: resolvedOrientation,
      bracketBaseWidthPx: availableWidth / scaleFactor,
      bracketBaseHeightPx: availableHeight / scaleFactor,
      scaleFactor,
      marginMm
    };
  }

  // 3. Base size for bracket rendering
  // Match SportdataBracket's minimum canvas so no content is clipped by scaling.
  const minCardWidthPx = 185;
  const baseHeight = Math.max(competitorCount * 42, 580);
  const baseWidth = Math.max((rounds + 1) * minCardWidthPx, 950);

  // 4. Calculate Scale Factor to guarantee fitting inside printable area
  const scaleX = availableWidth / baseWidth;
  const scaleY = availableHeight / baseHeight;
  
  // Both fit modes must stay within the page. Actual Size also caps enlargement.
  const maxPageScale = Math.min(scaleX, scaleY);
  const scaleFactor = prefFitMode === 'actual' ? Math.min(1, maxPageScale) : maxPageScale;

  // Stretch base dimensions so the bracket utilizes 100% of printable space
  const finalBaseWidth = availableWidth / scaleFactor;
  const finalBaseHeight = availableHeight / scaleFactor;

  return {
    paperSize,
    orientation: resolvedOrientation,
    bracketBaseWidthPx: finalBaseWidth,
    bracketBaseHeightPx: finalBaseHeight,
    scaleFactor,
    marginMm
  };
}
