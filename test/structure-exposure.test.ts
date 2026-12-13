import { describe, expect, it } from 'vitest';
import { lookupStructures } from '../server/src/structure-exposure.js';
import type { ThreatZoneFeature } from '../server/src/critical-infrastructure.js';

const zone: ThreatZoneFeature = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0,0],[1,0],[1,1],[0,0]]] } };
describe('building exposure source', () => {
  it('queries polygon intersections and preserves partial population coverage', async () => {
    const result = await lookupStructures(zone, async (_url, init) => {
      const params = init?.body as URLSearchParams;
      expect(params.get('spatialRel')).toBe('esriSpatialRelIntersects');
      expect(params.get('groupByFieldsForStatistics')).toBe('OCC_CLS');
      return Response.json({features:[
        {attributes:{OCC_CLS:'Residential',building_count:3,population_sum:7,population_records:2}},
        {attributes:{OCC_CLS:'Commercial',building_count:2,population_sum:null,population_records:0}},
      ]});
    });
    expect(result).toMatchObject({residential:3,commercial:2,total:5,population:7,populationRecords:2});
  });
  it('does not invent population or accept truncated data', async () => {
    expect((await lookupStructures(zone, async () => Response.json({features:[]}))).population).toBeNull();
    await expect(lookupStructures(zone, async () => Response.json({features:[],exceededTransferLimit:true}))).rejects.toThrow('incomplete');
  });
});
