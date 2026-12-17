import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('server/public/index.html');
const script = read('server/public/script.js');
const overrides = read('server/public/production-regression-overrides.css');
const pdf = read('server/src/ics-pdf.ts');
const prefill = read('server/src/ics-prefill.ts');

describe('production regression acceptance contract', () => {
  it('makes the final cascade explicit and removes unavailable toolbar affordances', () => {
    expect(html.indexOf('mobile-usability.css')).toBeLessThan(html.indexOf('production-regression-overrides.css'));
    expect(html).not.toContain('data-plume-map-view="plume3d"');
    expect(html).not.toContain('3D Plume — Coming Later');
    expect(overrides).toContain('flex-wrap: wrap !important');
    expect(overrides).toContain('overflow: visible !important');
  });

  it('keeps Guided Response navigation on Command and restores approved visual cues', () => {
    expect(script).not.toContain('Back to Plume Model');
    expect(script).toContain("guidedBackButton.textContent = 'Open Command Dashboard'");
    expect(script).not.toContain("if (origin === 'plume')");
    for (const token of ['#e2f8e9', '#fff9df', '#fff0f2', '#168247', '#e0a61b', '#c62835']) {
      expect(overrides).toContain(token);
    }
  });

  it('preserves distinct geographic ERG overlays and approved colors', () => {
    expect(html).toContain('ERG Protective Action');
    expect(html).toContain('ERG Initial Isolation');
    expect(script).toContain("overlayMode: 'erg-protective-action'");
    expect(script).toContain("overlayMode: 'erg-initial-isolation'");
    expect(script).toContain('const ERG_PROTECTIVE_ACTION_COLOR = \'#00D4FF\'');
    expect(script).toContain('const ERG_INITIAL_ISOLATION_COLOR = \'#B86BFF\'');
    expect(script).toContain("type: 'Polygon'");
    expect(script).toContain('const circle = Array.from({ length: 65 }');
  });

  it('embeds the incident map in both official map fields and leaves 215 logistics rows unassigned', () => {
    expect(pdf).toContain("id === '201' || id === '208HM'");
    expect(pdf).toContain("field.getName() === 'Site Map'");
    expect(prefill).toContain("formId === '215' && /^(?:6resources|workassignment");
    expect(prefill).toContain("return text(phase?.hazards) || undefined");
    expect(prefill).toContain("return lines(phase?.stop).join('\\n') || undefined");
  });
});
