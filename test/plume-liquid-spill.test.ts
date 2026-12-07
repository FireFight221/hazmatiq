import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { describe, expect, it } from 'vitest';
const script = readFileSync(new URL('../server/public/script.js', import.meta.url), 'utf8');
const program = parse(script, { ecmaVersion: 'latest' });
function decl(name: string) {
  const node = program.body.find((item) => item.type === 'FunctionDeclaration' && item.id?.name === name);
  if (!node) throw Error(name);
  return script.slice(node.start, node.end);
}
function run(expression: string) {
  return runInNewContext([
    ...['isPlumeFlammableLiquid','isAirborneReleasePhaseConfirmed','plumeQuantityUnits','plumeLiquidQuantityKg','plumeAirborneQuantityKg','parseDistanceToMeters','formatIsolationDistance','initialIsolationRingsFromProfile'].map(decl),
    'function profileArray(value) { return Array.isArray(value) ? value : []; }',
    expression,
  ].join('\n'));
}
describe('liquid spill workflow', () => {
  it('recognizes gasoline and Class 3 but not compressed chlorine', () => {
    expect(run("isPlumeFlammableLiquid({header:{un:'1203'}})")).toBe(true);
    expect(run("isPlumeFlammableLiquid({header:{hazardClass:'Class 3'}})")).toBe(true);
    expect(run("isPlumeFlammableLiquid({header:{hazardClass:'2.3'}})")).toBe(false);
  });
  it('supports gallons and liters only for liquid inventory, never as vapor mass', () => {
    expect(run("plumeQuantityUnits('liquid-spill').map(x=>x[0])")).toEqual(['gal','L','lb','kg']);
    expect(run("plumeQuantityUnits('plume', {hasLiquidState:true, hasGasState:false, liquidDensityGcm3:0.75})").map((x: [string, string])=>x[0])).toEqual(['lb-min','lb-sec','kg-min','kg-sec']);
    expect(run("plumeQuantityUnits('plume').map((x)=>x[0])")).toEqual(['lb-min','lb-sec','kg-min','kg-sec']);
    expect(run("plumeLiquidQuantityKg(1,'L',0.75)")).toBeCloseTo(0.75);
    expect(run("plumeLiquidQuantityKg(1,'gal',0.75)")).toBeCloseTo(2.838);
    expect(run("plumeAirborneQuantityKg(60,'kg-min','plume')")).toBe(1);
    expect(run("plumeAirborneQuantityKg(1,'lb','puff')")).toBeCloseTo(0.45359237);
    expect(() => run("plumeAirborneQuantityKg(300,'gal','puff')")).toThrow();
  });
  it('uses Guide 128 initial isolation and conditional tank fire distances, not the downwind distance as a ring', () => {
    expect(run("initialIsolationRingsFromProfile({isolationErg:{ergGuide:'128',ergTable1:['Not listed in ERG Table 1'],largeSpill:'300 meters'}}).map(r=>[r.id,r.radiusM])")).toEqual([['small',50],['fire',800]]);
  });
});
it('resets an old standalone planning session only for non-contextual entry', () => {
  const calls: string[] = [];
  const context = {
    getActiveIncident: () => null,
    activeViewId: () => 'overview',
    resetStandalonePlume: () => calls.push('reset'),
    normalizePlumeNavigationContext: (input: unknown) => input,
    showView: () => undefined,
    window: { HazMatIQ: {}, requestAnimationFrame: () => undefined },
    applyPlumeNavigationContext: () => undefined,
    plumeNavigationContext: null,
  };
  runInNewContext(decl('openPlumeModel') + '\nopenPlumeModel({}); openPlumeModel({chemical:{id:412}});', context);
  expect(calls).toEqual(['reset']);
});
it('resolves selected chemical isolation outside an active incident and uses manual release coordinates', async () => {
  let called = false;
  const context = {
    plumeInitialIsolationToken: 0,
    plumeMap: { getStyle: () => ({}) },
    normalizePlumeLocation: () => null,
    getIncidentCoordinates: (options: {allowPlumeManual: boolean}) => {
      called = options.allowPlumeManual;
      return Promise.resolve({lat: 33, lon: -86});
    },
    getActiveIncident: () => null,
    getIncidentChemicalContext: () => ({incident:null, chemical:{name:'Gasoline'}, profile:{isolationErg:{ergGuide:'128'}}}),
    initialIsolationRingsFromProfile: () => [{label:'50 m',radiusM:50}],
    initialIsolationGeoJson: (center: unknown, rings: unknown) => ({center,rings}),
    plumeInitialIsolationGeoJson: null,
    syncPlumeInitialIsolationVisibility: () => undefined,
    plumeInitialIsolationShouldShow: () => true,
    currentThreatZoneGeoJson:null,
    setText: () => undefined,
  };
  await runInNewContext(decl('refreshPlumeInitialIsolation') + '\nrefreshPlumeInitialIsolation()', context);
  expect(called).toBe(true);
  expect(context.plumeInitialIsolationGeoJson).toEqual({center:{lat:33,lon:-86},rings:[{label:'50 m',radiusM:50}]});
});
