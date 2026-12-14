import { PDFDocument, PDFTextField, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { recordedIcsContinuations } from './ics-prefill.js';

type Incident = Record<string, unknown>;
type Continuation = { label: string; value: string };
const NORMAL_FONT = 10;
const MIN_FONT = 8;
const pdfText = (value: string) => value.replace(/[\u2010-\u2015]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u2192/g, ' -> ').replace(/[^\t\n\r\x20-\x7e\xa0-\xff]/g, '?').replace(/\r\n?/g, '\n').replace(/\t/g, '    ');

/** Preserve original government pages and form field names; supplemental
 * pages are visibly identified as EMERGENZ continuations, never FEMA originals. */
export async function createIcsTemplate(_id: string, _title: string, original: Uint8Array) {
  return PDFDocument.load(original);
}

function wrapLines(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? line + ' ' + word : word;
      if (font.widthOfTextAtSize(candidate, size) <= width) { line = candidate; continue; }
      if (line) { lines.push(line); line = ''; }
      for (const character of word) {
        if (line && font.widthOfTextAtSize(line + character, size) > width) { lines.push(line); line = ''; }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

function fitsField(field: PDFTextField, value: string, font: PDFFont, size: number) {
  const max = field.getMaxLength();
  if (max !== undefined && value.length > max) return false;
  return field.acroField.getWidgets().every(widget => {
    const { width, height } = widget.getRectangle();
    const usableWidth = Math.max(0, Math.abs(width) - 5);
    const usableHeight = Math.max(0, Math.abs(height) - 3);
    if (font.heightAtSize(size) > usableHeight) return false;
    if (!field.isMultiline()) return !value.includes('\n') && font.widthOfTextAtSize(value, size) <= usableWidth;
    return wrapLines(value, font, size, usableWidth).length * size * 1.35 <= usableHeight;
  });
}

async function appendContinuations(pdf: PDFDocument, id: string, incident: Incident, sections: Continuation[]) {
  if (!sections.length) return;
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const margin = 42, width = 528, lineHeight = 15;
  let page = pdf.addPage([612, 792]), y = 0, pageNo = 0;
  const header = () => {
    pageNo++;
    page.drawText('EMERGENZ | ICS ' + id + ' Continuation', { x: margin, y: 748, size: 16, font: bold, color: rgb(.07,.17,.25) });
    const identity = pdfText(String(incident.incidentName || 'Incident not named') + (incident.incidentNumber ? ' | ' + incident.incidentNumber : ''));
    wrapLines(identity, font, 10, width).slice(0, 2).forEach((line,i) => page.drawText(line,{x:margin,y:725-i*13,size:10,font}));
    page.drawText('Supplement to original worksheet | Continuation page ' + pageNo, {x:margin,y:693,size:10,font});
    page.drawLine({start:{x:margin,y:680},end:{x:570,y:680},thickness:1,color:rgb(.2,.3,.4)});
    y=660;
  };
  const newPage = () => { page = pdf.addPage([612,792]); header(); };
  const draw = (line: string, label = false) => {
    if (y < 48) newPage();
    page.drawText(line,{x:margin,y,size:label?11:10,font:label?bold:font,color:rgb(.07,.13,.19)});
    y-=lineHeight;
  };
  header();
  sections.forEach((section,index) => {
    if (y < 90) newPage();
    const label = 'C' + (index+1) + ' | ' + pdfText(section.label);
    wrapLines(label,bold,11,width).forEach(line=>draw(line,true));
    const lines = wrapLines(pdfText(section.value),font,10,width);
    for (const line of lines) {
      if (y < 48) { newPage(); wrapLines(label+' (continued)',bold,11,width).forEach(part=>draw(part,true)); }
      draw(line);
    }
    y-=10;
  });
}

export async function fillIcsPdf(pdf: PDFDocument, id: string, incident: Incident, automatic: (name: string) => string) {
  const saved = (incident.icsForms as Record<string, { fields?: Record<string, unknown> }> | undefined)?.[id]?.fields || {};
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const continuations: Continuation[] = [];
  for (const field of pdf.getForm().getFields()) {
    if (!(field instanceof PDFTextField)) continue;
    const raw = Object.prototype.hasOwnProperty.call(saved, field.getName()) ? saved[field.getName()] : automatic(field.getName());
    const value = typeof raw === 'string' || typeof raw === 'number' ? pdfText(String(raw)) : '';
    let size = NORMAL_FONT, main = value;
    // A consistent 10pt target, 8pt absolute floor; no automatic scaling.
    while (value && size > MIN_FONT && !fitsField(field,value,font,size)) size--;
    if (value && !fitsField(field,value,font,size)) {
      const number = continuations.push({label:field.getName(),value});
      const markers = ['See C'+number,'[C'+number+']','C'+number];
      main = markers.find(marker => fitsField(field,marker,font,MIN_FONT)) || '';
      size = MIN_FONT;
    }
    field.setFontSize(size);
    field.setText(main);
  }
  pdf.getForm().updateFieldAppearances(font);
  // A current, incident-owned map image (including a labelled geometry
  // reconstruction) wins; otherwise use the attached pre-plan site image.
  const sketchImage = typeof incident.plumeMapImage === 'string' && incident.plumeMapImage
    ? incident.plumeMapImage
    : typeof incident.preplanSiteImage === 'string' ? incident.preplanSiteImage : '';
  if (id === '201' && sketchImage && sketchImage.length < 8_000_000) {
    const map = pdf.getForm().getFields().find((field) => field instanceof PDFTextField && field.getName().startsWith('4 MapSketch')) as PDFTextField | undefined;
    if (map && !Object.prototype.hasOwnProperty.call(saved, map.getName()) && /^data:image\/(png|jpeg);base64,/.test(sketchImage)) {
      try {
        const image = sketchImage.startsWith('data:image/png') ? await pdf.embedPng(sketchImage) : await pdf.embedJpg(sketchImage);
        map.setImage(image);
      } catch { console.warn('ICS 201 snapshot could not be embedded; recorded fields are retained.'); }
    }
  }
  continuations.push(...recordedIcsContinuations(id,incident));
  await appendContinuations(pdf,id,incident,continuations);
  await pdf.attach(new TextEncoder().encode(JSON.stringify(incident, null, 2)), 'incident-record.json', {
    mimeType: 'application/json', description: 'Complete recorded incident data. Guidance does not establish completed actions.',
  });
  pdf.setSubject(id === 'NOTES' ? 'EMERGENZ Command Notes populated with recorded incident notes' : 'Original FEMA ICS form populated from recorded incident data, with separately labelled EMERGENZ continuation pages where required');
  return pdf.save();
}
