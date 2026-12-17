import { describe, expect, it } from 'vitest';
import { queryChemicalProfile } from '../server/src/chemical-companion.js';
import '../server/public/guided-response-decision-builder.js';
const api = (globalThis as typeof globalThis & { HazMatIQGuidedResponse: any }).HazMatIQGuidedResponse;
const phases = ['identify-isolate-notify','zones-resources','recon-assessment','mitigation-strategy','withdraw-decon-rehab','verify-recovery','notifications-documentation'];
describe('source-traceable concise phase plans', () => {
  it.each([10,22,105,508,620])('uses a real master %s for all seven phases', id => {
    const profile = queryChemicalProfile(id) as Record<string, any>;
    expect(profile.header.name).toBeTruthy();
    for (const phaseId of phases) {
      const plan = api.buildPhaseActionPlan({phaseId,profile,masterId:id,incident:{quantity:'500', containerType:'Training container'},strategy:'Defensive'});
      expect(plan.length).toBeGreaterThanOrEqual(3);
      expect(plan.length).toBeLessThanOrEqual(7);
      expect(new Set(plan.map((item: any) => item.id)).size).toBe(plan.length);
      expect(new Set(plan.map((item: any) => item.text)).size).toBe(plan.length);
      for (const item of plan) for (const record of item.evidence) {
        expect(record.sourceName).toBeTruthy();
        if (['published','imported'].includes(record.kind)) {
          expect(record.sourceRecordId).toBeTruthy();
          expect(record.sourceLocator).toBeTruthy();
          expect(record.sourceVersion).toBeTruthy();
          expect(record.value).not.toMatch(/\[object Object\]|^No Current Data Exists$/i);
        }
      }
    }
    const identity = api.buildPhaseActionPlan({phaseId:phases[0],profile,masterId:id});
    expect(identity[0].text).toContain(profile.header.name);
    expect(identity[0].evidence[0].sourceRecordId).toBe(String(id));
    expect(identity[1].evidence.some((e: any) => e.sourceName === 'PHMSA ERG 2024')).toBe(profile.response.source === 'ERG 2024');
  });
  it('does not invent sources, infer units, or choose a control branch with contradictory fire inputs', () => {
    const profile = queryChemicalProfile(10);
    const incident = {quantity:'500',firePresent:false,fireStatus:'Fire present'};
    const plan = api.buildPhaseActionPlan({phaseId:phases[3],profile,masterId:10,incident,strategy:'Offensive'});
    expect(plan.find((x: any) => x.id.endsWith('-branch')).status).toBe('Verification required');
    const nonIntervention = api.buildPhaseActionPlan({phaseId:phases[3],profile,masterId:10,incident,strategy:'Non-Intervention'});
    expect(nonIntervention.some((x: any) => x.id.endsWith('-branch'))).toBe(false);
    const missing = api.buildPhaseActionPlan({phaseId:phases[0],profile:{header:{name:'Unverified'}},incident});
    expect(missing.flatMap((x: any) => x.evidence).some((x: any) => x.kind === 'published' || x.kind === 'imported')).toBe(false);
    expect(missing.find((x: any) => x.id.endsWith('-notify')).note).toMatch(/units unverified/i);
  });
  it('keeps weather fields and provenance from a single snapshot, including zero wind', () => {
    const weather = api.guidedIncidentWeather({weatherSnapshot:{windSpeedMph:5,source:'Incomplete station'}},{weather:{windSpeedMph:0,windDirDeg:270,source:'Saved model',observedAt:'2026-12-14T01:00:00Z'}});
    expect(weather.summary).toMatch(/0\.0 mph wind.*270.*Saved model/);
    expect(weather.summary).not.toContain('Incomplete station');
    expect(weather.basis).toContain('planning data');
    expect(api.guidedIncidentWeather({},null).summary).toBe('');
    expect(api.guidedIncidentWeather({windSpeed:8,windDirection:90},null).summary).toContain('Observation time unknown');
  });
});
