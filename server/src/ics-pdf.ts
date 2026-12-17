import { PDFCheckBox, PDFDocument, PDFTextField, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { recordedIcsContinuations } from './ics-prefill.js';

type Incident = Record<string, unknown>;
type OverflowField = { field: PDFTextField; label: string; value: string };
type Continuation = { label: string; value: string };
const NORMAL_FONT_SIZE = 10;
const MIN_FONT_SIZE = 8;

/** Keep source-safe text inside the standard PDF font encoding. The original
 * incident record is attached unchanged to every generated PDF. */
function pdfText(value: string) {
  return value
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2192/g, ' -> ')
    .replace(/[^\t\n\r\x20-\x7e\xa0-\xff]/g, '?')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ');
}

function wrapLines(value: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && font.widthOfTextAtSize(`${line}${character}`, size) > width) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

function fitsField(field: PDFTextField, value: string, font: PDFFont, size: number) {
  const maxLength = field.getMaxLength();
  if (maxLength !== undefined && maxLength > 0 && value.length > maxLength) return false;
  return field.acroField.getWidgets().every((widget) => {
    const { width, height } = widget.getRectangle();
    const usableWidth = Math.max(0, Math.abs(width) - 5);
    const usableHeight = Math.max(0, Math.abs(height) - 3);
    if (font.heightAtSize(size) > usableHeight) return false;
    if (!field.isMultiline()) return !value.includes('\n') && font.widthOfTextAtSize(value, size) <= usableWidth;
    return wrapLines(value, font, size, usableWidth).length * size * 1.35 <= usableHeight;
  });
}

function continuationLabel(id: string, fieldName: string) {
  const fieldNumber = /^(\d+(?:[A-Z])?)/i.exec(fieldName)?.[1];
  return `ICS ${id} field ${fieldNumber || 'un-numbered'} — ${fieldName}`;
}

/** Preserve the government-issued pages exactly. EMERGENZ adds only clearly
 * labelled supplemental pages after the original pages when required. */
export async function createIcsTemplate(_id: string, _title: string, original: Uint8Array) {
  return PDFDocument.load(original);
}

async function appendContinuations(pdf: PDFDocument, id: string, incident: Incident, sections: Continuation[]) {
  if (!sections.length) return [] as number[];
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const sourcePage = pdf.getPages()[0];
  const originalPageCount = pdf.getPageCount();
  const pageWidth = sourcePage.getWidth();
  const pageHeight = sourcePage.getHeight();
  const margin = Math.min(42, pageWidth * 0.08);
  const contentWidth = pageWidth - margin * 2;
  const lineHeight = 15;
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = 0;
  const sectionPages: number[] = [];

  const startPage = (sectionLabel = '') => {
    page = pdf.addPage([pageWidth, pageHeight]);
    page.drawText(`EMERGENZ | ICS ${id} CONTINUATION`, { x: margin, y: pageHeight - 42, size: 15, font: bold, color: rgb(.07, .17, .25) });
    const identity = pdfText([incident.incidentName, incident.incidentNumber && `Incident ${incident.incidentNumber}`].filter(Boolean).join(' | ') || 'Incident not named');
    wrapLines(identity, font, 10, contentWidth).slice(0, 2).forEach((line, index) => page.drawText(line, { x: margin, y: pageHeight - 62 - index * 13, size: 10, font }));
    const period = pdfText([
      incident.operationalPeriodStart && `Operational period start: ${String(incident.operationalPeriodStart)}`,
      incident.operationalPeriodEnd && `end: ${String(incident.operationalPeriodEnd)}`,
    ].filter(Boolean).join(' | ') || 'Operational period: not recorded');
    page.drawText(period, { x: margin, y: pageHeight - 98, size: 10, font });
    page.drawText(`Supplement to the original FEMA form | Continuation page ${pdf.getPageCount() - originalPageCount}${sectionLabel ? ` | ${pdfText(sectionLabel)}` : ''}`, { x: margin, y: pageHeight - 116, size: 10, font });
    page.drawLine({ start: { x: margin, y: pageHeight - 128 }, end: { x: pageWidth - margin, y: pageHeight - 128 }, thickness: 1, color: rgb(.2, .3, .4) });
    y = pageHeight - 150;
  };
  const drawLine = (line: string, label = false) => {
    if (y < 48) startPage();
    page.drawText(line, { x: margin, y, size: label ? 10 : 10, font: label ? bold : font, color: rgb(.07, .13, .19) });
    y -= lineHeight;
  };

  // The first addPage above is discarded from the layout; startPage creates a
  // correctly numbered page and keeps all continuation pages the same size as
  // the official template, including landscape forms.
  pdf.removePage(pdf.getPageCount() - 1);
  for (const section of sections) {
    if (y < 86) startPage(section.label);
    const labelLines = wrapLines(pdfText(section.label), bold, 10, contentWidth);
    sectionPages.push(pdf.getPageCount());
    labelLines.forEach((line) => drawLine(line, true));
    const valueLines = wrapLines(pdfText(section.value), font, 10, contentWidth);
    for (const line of valueLines) {
      if (y < 48) {
        startPage(`${section.label} (continued)`);
        wrapLines(pdfText(`${section.label} (continued)`), bold, 10, contentWidth).forEach((labelLine) => drawLine(labelLine, true));
      }
      drawLine(line);
    }
    y -= 10;
  }
  return sectionPages;
}

function checkboxValue(value: unknown) {
  if (value === true || value === 1) return true;
  return typeof value === 'string' && /^(?:true|yes|checked|on|1)$/i.test(value.trim());
}

export async function fillIcsPdf(pdf: PDFDocument, id: string, incident: Incident, automatic: (name: string) => string) {
  const saved = (incident.icsForms as Record<string, { fields?: Record<string, unknown> }> | undefined)?.[id]?.fields || {};
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const overflowFields: OverflowField[] = [];
  for (const field of pdf.getForm().getFields()) {
    const hasSaved = Object.prototype.hasOwnProperty.call(saved, field.getName());
    if (field instanceof PDFCheckBox) {
      if (hasSaved) {
        if (checkboxValue(saved[field.getName()])) field.check();
        else field.uncheck();
      } else field.uncheck();
      continue;
    }
    if (!(field instanceof PDFTextField)) continue;
    const raw = hasSaved ? saved[field.getName()] : automatic(field.getName());
    const value = typeof raw === 'string' || typeof raw === 'number' ? pdfText(String(raw)) : '';
    let size = NORMAL_FONT_SIZE;
    while (value && size > MIN_FONT_SIZE && !fitsField(field, value, font, size)) size -= 1;
    if (value && !fitsField(field, value, font, size)) {
      overflowFields.push({ field, label: continuationLabel(id, field.getName()), value });
      continue;
    }
    field.setFontSize(value ? size : NORMAL_FONT_SIZE);
    field.setText(value);
  }
  const continuationSections = [
    ...overflowFields.map(({ label, value }) => ({ label, value })),
    ...recordedIcsContinuations(id, incident),
  ];
  const continuationPages = await appendContinuations(pdf, id, incident, continuationSections);
  overflowFields.forEach(({ field }, index) => {
    const page = continuationPages[index];
    const references = page ? [`See C${index + 1}`, `C${index + 1}`, `Continued on Page ${page}`, `See Page ${page}`] : [];
    const marker = references.find((candidate) => fitsField(field, candidate, font, MIN_FONT_SIZE)) || '';
    field.setFontSize(MIN_FONT_SIZE);
    field.setText(marker);
  });
  pdf.getForm().updateFieldAppearances(font);
  // The incident satellite map is the Block 4 source even when no plume has
  // been calculated. Legacy plume snapshots remain a compatible fallback.
  const sketchImage = typeof incident.incidentMapImage === 'string' && incident.incidentMapImage
    ? incident.incidentMapImage
    : typeof incident.plumeMapImage === 'string' && incident.plumeMapImage
      ? incident.plumeMapImage
    : typeof incident.preplanSiteImage === 'string' ? incident.preplanSiteImage : '';
  if ((id === '201' || id === '208HM') && sketchImage && sketchImage.length < 8_000_000) {
    const map = pdf.getForm().getFields().find((field) => field instanceof PDFTextField && (
      id === '201' ? field.getName().startsWith('4 MapSketch') : field.getName() === 'Site Map'
    )) as PDFTextField | undefined;
    if (map && !Object.prototype.hasOwnProperty.call(saved, map.getName()) && /^data:image\/(png|jpeg);base64,/.test(sketchImage)) {
      try {
        const image = sketchImage.startsWith('data:image/png') ? await pdf.embedPng(sketchImage) : await pdf.embedJpg(sketchImage);
        map.setImage(image);
      } catch {
        console.warn('ICS 201 snapshot could not be embedded; recorded fields are retained.');
      }
    }
  }
  await pdf.attach(new TextEncoder().encode(JSON.stringify(incident, null, 2)), 'incident-record.json', {
    mimeType: 'application/json', description: 'Complete recorded incident data, including activity beyond the worksheet rows. Guidance does not establish completed actions.',
  });
  pdf.setSubject('Original FEMA ICS fillable form populated with recorded incident data; EMERGENZ continuation pages are separately labelled where required');
  return pdf.save();
}
