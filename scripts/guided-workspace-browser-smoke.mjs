import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
const origin = process.env.EMERGENZ_SMOKE_ORIGIN || 'http://127.0.0.1:4178';
const response = await fetch(origin + '/api/chemicals/10/profile');
assert.equal(response.status, 200);
const profile = await response.json();
await mkdir('artifacts', { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {}) });
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({viewport:{width,height:900}});
    const page = await context.newPage();
    await page.goto(origin, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => typeof window.HazMatIQ?.showView === 'function' && !!window.HazMatIQGuidedResponse?.buildPhaseActionPlan);
    const incidentId = 'qa-guided-workspace-' + width;
    await page.evaluate(({profile,incidentId}) => {
      const scope = 'default-org:anonymous';
      const incident = {incidentId, incidentName:'QA Guided Response Training', status:'Active', startedAt:new Date().toISOString(), updatedAt:new Date().toISOString(),
        chemicalName:profile.header.name, selectedChemicalId:10, chemicalProfile:profile, casNumber:profile.header.cas, unNumber:profile.header.un,
        operationalMode:'Defensive', quantity:'500', releaseQuantityUnit:'lb', containerType:'Training vessel',
        weatherSnapshot:{windSpeedMph:6,windDirDeg:270,source:'QA saved weather',observedAt:new Date().toISOString()}};
      localStorage.setItem('hazmatiq_incidents.v3:' + scope, JSON.stringify([incident]));
      localStorage.setItem('hazmatiq_active_incident_id.v3:' + scope, incidentId);
    }, {profile,incidentId});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => typeof window.HazMatIQ?.showView === 'function' && !!window.HazMatIQGuidedResponse?.buildPhaseActionPlan);
    await page.evaluate(() => window.HazMatIQ.showView('guided-response',{skipGuidedResolution:true}));
    const nav = page.locator('.guided-phase-nav-button');
    await nav.first().waitFor();
    assert.equal(await nav.count(),7);
    for (let i=0;i<7;i++) {
      await nav.nth(i).click();
      const card=page.locator('.guided-phase-card.is-selected');
      assert.equal(await page.locator('.guided-phase-card:visible').count(),1);
      const count=await card.locator('.guided-source-plan > li').count();
      assert.ok(count>=3 && count<=7, 'three to seven action items');
      assert.ok(await card.locator('.guided-phase-savebar button').isVisible());
      const bounds=await card.boundingBox();
      assert.ok(bounds && bounds.x >= -1 && bounds.x+bounds.width <= width+1,'selected phase fits viewport');
    }
    await nav.nth(3).click();
    const card=page.locator('.guided-phase-card.is-selected');
    assert.match(await card.locator('.guided-phase-scenario').textContent(),/QA saved weather/);
    const tasks=await card.locator('.guided-plan-task-title').allTextContents();
    assert.ok(tasks.length>=3);
    await page.screenshot({path:'artifacts/guided-workspace-'+width+'.png', fullPage:true});
    await card.getByLabel('Goal Status for phase 4').selectOption('In Progress');
    await card.getByRole('button',{name:'Save phase update'}).click();
    await page.waitForFunction(id => {
      const incident=window.HazMatIQ.reportsApi.getIncidentById(id);
      return incident?.guidedResponsePhaseState?.['mitigation-strategy']?.status==='In Progress' &&
        incident?.operationalActionPlan?.phases?.[3]?.objectives?.length>=3 &&
        incident?.guidedResponseTacticalRecord?.incidentId===id;
    }, incidentId);
    const recorded=await page.evaluate(id=>{
      const incident=window.HazMatIQ.reportsApi.getIncidentById(id);
      return { plan:incident.operationalActionPlan.phases[3], snapshot:incident.guidedResponsePhaseState['mitigation-strategy'].sourcePlan };
    },incidentId);
    assert.deepEqual(recorded.plan.objectives, recorded.snapshot.map(x=>x.text));
    assert.deepEqual(recorded.plan.objectives,tasks);
    assert.ok(await page.locator('.guided-iap-form').count()===6);
    console.log('PASS '+width+'px: selected phase, weather, action plan, single incident/ICS save');
    await context.close();
  }
} finally {await browser.close();}
