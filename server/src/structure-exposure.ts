import type { ThreatZoneFeature } from './critical-infrastructure.js';

// FEMA/ORNL USA Structures, Esri federal data public view. Counts are
// cumulative per polygon, not additive across nested AEGL contours.
const endpoint = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query';
export async function lookupStructures(zone: ThreatZoneFeature, fetchImpl = globalThis.fetch) {
  const rings = zone.geometry.type === 'Polygon' ? zone.geometry.coordinates : null;
  if (!Array.isArray(rings) || !rings.length) throw new Error('Structure lookup requires polygon geometry');
  const query = new URLSearchParams({
    f: 'json', where: '1=1', geometry: JSON.stringify({ rings, spatialReference: { wkid: 4326 } }),
    geometryType: 'esriGeometryPolygon', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: 'false', groupByFieldsForStatistics: 'OCC_CLS',
    outStatistics: JSON.stringify([
      { statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'building_count' },
      { statisticType: 'sum', onStatisticField: 'POP_MEDIAN', outStatisticFieldName: 'population_sum' },
      { statisticType: 'count', onStatisticField: 'POP_MEDIAN', outStatisticFieldName: 'population_records' },
    ]),
  });
  const response = await fetchImpl(endpoint, { method: 'POST', body: query, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('Structure source HTTP ' + response.status);
  const data = await response.json() as { error?: unknown; exceededTransferLimit?: boolean; features?: { attributes?: Record<string, unknown> }[] };
  if (data.error || data.exceededTransferLimit || !Array.isArray(data.features)) throw new Error('Structure source incomplete');
  let residential = 0, commercial = 0, other = 0, population = 0, populationRecords = 0, total = 0;
  for (const feature of data.features) {
    const a = feature.attributes || {};
    const count = a.building_count;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw new Error('Invalid building count');
    const category = String(a.OCC_CLS || '').toLowerCase();
    if (category === 'residential') residential += count;
    else if (category === 'commercial') commercial += count;
    else other += count;
    if (typeof a.population_records === 'number' && a.population_records > 0 && typeof a.population_sum === 'number' && a.population_sum >= 0) {
      populationRecords += a.population_records;
      population += a.population_sum;
    }
    total += count;
  }
  return { residential, commercial, other, total, population: populationRecords > 0 ? population : null, populationRecords, source: 'FEMA / ORNL USA Structures', retrievedAt: new Date().toISOString(), basis: 'Cumulative intersecting building footprints; sum of available building population medians, not current occupancy' };
}
