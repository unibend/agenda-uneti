/// <reference types="vite/client" />
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedPdfClientResult {
  extractedText: string;
  pageCount: number;
}

export async function extractTextFromPdfFile(file: File): Promise<ExtractedPdfClientResult> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const maxPages = Math.min(pageCount, 80);
  const pageBlocks: string[] = [];

  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    for (const item of textContent.items) {
      if ('str' in item && typeof item.str === 'string') {
        const clean = item.str.trim();
        if (clean) lines.push(clean);
      }
    }
    const pageText = lines.join(' ').replace(/\s+/g, ' ').trim();
    if (pageText) {
      pageBlocks.push(`[Página ${pageNum}]\n${pageText}`);
    }
  }

  return {
    extractedText: pageBlocks.join('\n\n'),
    pageCount,
  };
}
