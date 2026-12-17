import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
const origin=process.env.EMERGENZ_SMOKE_ORIGIN||'http://127.0.0.1:4178';
const response=await fetch(origin+'/api/chemicals/10/profile');
assert.equal(response.status,200);
const profile=await response.json();
await mkdir('artifacts',{recursive:true});
const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
try{
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900}});
  const page=await context.newPage();
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!window.HazMatIQ?.reportsApi?.openIncidentIcsForm);
  const id='qa-ics-worksheet-'+width, at='2026-12-14T19:20:00Z';
  await page.evaluate(({profile,id,at})=>{
   const scope='default-org:anonymous';
   const incident={incidentId:id,incidentName:'QA ICS Training',status:'Active',startedAt:at,updatedAt:at,selectedChemicalId:10,chemicalName:profile.header.name,chemicalProfile:profile,casNumber:profile.header.cas,unNumber:profile.header.un,operationalMode:'Defensive',
     guidedResponsePhaseState:{'mitigation-strategy':{status:'Accomplished',completedAt:at}},
     incidentTimeline:[{type:'guided-response-phase',phaseId:'mitigation-strategy',status:'Accomplished',label:'Select and Execute a Strategy: Accomplished',changedAt:at}],
     plumeModelResults:{incidentId:id,chemical:{masterChemicalId:10,chemicalName:profile.header.name},createdAt:at,location:{latitude:33.3,longitude:-86.7},output:{geometry:{type:'FeatureCollection',features:[{type:'Feature',properties:{label:'Training zone',color:'#cc8841'},geometry:{type:'Polygon',coordinates:[[[-86.7,33.3],[-86.69,33.31],[-86.68,33.3],[-86.7,33.3]]]}}]}}}};
   localStorage.setItem('hazmatiq_incidents.v3:'+scope,JSON.stringify([incident]));
   localStorage.setItem('hazmatiq_active_incident_id.v3:'+scope,id);
  },{profile,id,at});
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>!!window.HazMatIQ?.reportsApi?.openIncidentIcsForm);
  await page.evaluate(id=>{
   window.HazMatIQ.showView('report');
   return window.HazMatIQ.reportsApi.openIncidentIcsForm(id,'214');
  },id);
  const field=page.locator('#ics-form-fields input, #ics-form-fields textarea');
  await field.first().waitFor({state:'attached'});
  assert.equal(await page.locator('#ics-form-editor iframe').count(),1);
  await page.locator('#ics-field-filter').selectOption('all');
  const log=page.locator('#ics-form-fields input[name^="Notable Activities"], #ics-form-fields textarea[name^="Notable Activities"], #ics-form-fields input[name^="Actions"], #ics-form-fields textarea[name^="Actions"]').first();
  assert.match(await log.inputValue(),/Accomplished/);
  const correction=page.locator('#ics-form-fields input[name*="Incident Name"], #ics-form-fields textarea[name*="Incident Name"]').first();
  await correction.fill('QA manual correction');
  await page.waitForFunction(id=>Object.values(window.HazMatIQ.reportsApi.getIncidentById(id)?.icsForms || {}).some(form=>Object.values(form?.fields || {}).includes('QA manual correction')),id);
  await page.screenshot({path:'artifacts/ics-workspace-'+width+'.png'});
  await page.evaluate(id=>window.HazMatIQ.reportsApi.openIncidentIcsForm(id,'208'),id);
  const message=page.locator('#ics-form-fields textarea[name*="Safety Message"]').first();
  await message.waitFor();
  assert.match(await message.inputValue(),/SCBA/);
  assert.doesNotMatch(await message.inputValue(),/Respirator: 3M|FR-15-CBRN/);
  await page.evaluate(id=>{window.HazMatIQ.reportsApi.closeOpenIcsForm();window.HazMatIQ.reportsApi.openIncidentSummary(id);},id);
  const image=page.locator('.report-brief-map img');
  await image.waitFor({timeout:15000});
  assert.match(await image.getAttribute('src'),/^data:image\/png;base64,/);
  console.log('PASS '+width+'px: native worksheet, completion record, correction autosave, safety and saved footprint');
  await context.close();
 }
}finally{await browser.close();}
