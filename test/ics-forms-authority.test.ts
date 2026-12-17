import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repositoryRoot = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, repositoryRoot), 'utf8');

const officialTemplates: Record<string, string> = {
  'ics-201.pdf': '7dbcaf686813397509b6ba08738809c560f03de87c5926e03c021d6a509a002e',
  'ics-202.pdf': '36508936f551eb0557c6be3ffcdac5322618c05aa55561505da7d30b75282034',
  'ics-203.pdf': 'bf00e4920f14cfe2edd0c64a6577a9f243fe0f98f959b124d011c273e83b4c7d',
  'ics-204.pdf': 'b8f71e2bed6d1b00ce42281f906173c697ebd48066d95f3a3c052ebe13d30728',
  'ics-205.pdf': 'cbe54dc5ae6de7af1d01f5c84c68031645f5d92b095763b3667ed13efd872377',
  'ics-205a.pdf': 'f3900b90813d2f37f15c81e2a14e30b3ee4121239c27a895647b7c850330b36e',
  'ics-206.pdf': 'c45b65c182fd5f002b9966fd7d494fb186c110d046bdd6ce60b3def1208ef7b4',
  'ics-208.pdf': '429f4db68a0899aca9752f9de73ffd33e418e40ed5c68a23aa65a3c58dc04eab',
  'ics-208hm.pdf': 'b751a987754f15fec08963856aee996e903f7d7b83c1a1e4317a7694e2f570d3',
  'ics-209.pdf': '827ab8bc11d8ba8358b984183d0b9671f82a2ae09db2d0c72beecd5e5b03c0b6',
  'ics-213rr.pdf': '8aab341bb07ead3b903fd1527e26fca113c74d03a361254cd329b9464e47e798',
  'ics-214.pdf': 'fe7d710eb7c188c9b114b6dad08ed4ee72bf0883fc5f7b59f2f519e4fec3b87b',
  'ics-215.pdf': '75088eebd3e8f55aa51eccd8ae9dd12d1101759a0b6e85647805602c1215a8de',
  'ics-215a.pdf': '111da0a08446e5656079347efa22704aceaf259feae7b685a17b0acdff15e3fb',
};

describe('official FEMA ICS form set', () => {
  it('keeps every Reports template byte-identical to the audited FEMA source', () => {
    for (const [name, expected] of Object.entries(officialTemplates)) {
      const bytes = readFileSync(new URL(`server/assets/ics-forms/${name}`, repositoryRoot));
      expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(expected);
    }
  });

  it('does not expose the local Command Notes sheet as an ICS form', () => {
    const app = read('server/src/app.ts');
    const catalog = app.slice(app.indexOf('const icsForms'), app.indexOf('const legacyIcsForms'));
    expect(catalog).not.toContain('NOTES');
    expect(read('server/public/script.js')).not.toContain("['NOTES', 'Command Notes']");
  });

  it('enforces readable population and continuation behavior in the PDF path', () => {
    const pdf = read('server/src/ics-pdf.ts');
    expect(pdf).toContain('const NORMAL_FONT_SIZE = 10');
    expect(pdf).toContain('const MIN_FONT_SIZE = 8');
    expect(pdf).toContain('Continued on Page');
    expect(pdf).toContain('pdf.getForm().updateFieldAppearances(font)');
    expect(pdf).toContain('field instanceof PDFCheckBox');
    expect(pdf).toContain('incident.incidentMapImage');
    expect(pdf).toContain("field.getName().startsWith('4 MapSketch')");
  });

  it('keeps direct official-form corrections incident-owned', () => {
    const script = read('server/public/script.js');
    expect(script).toContain('icsForms: {');
    expect(script).toContain('fields[control.name] = control.type === \'checkbox\' ? control.checked : control.value');
    expect(script).toContain("textContent = 'Form saved with the incident.'");
    expect(script).toContain('Direct field corrections are saved with this incident');
  });
});
