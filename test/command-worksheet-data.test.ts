import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {describe,it,expect,vi} from 'vitest';
const command = readFileSync(new URL('../server/public/incident-command.js',import.meta.url),'utf8');
const script = readFileSync(new URL('../server/public/script.js',import.meta.url),'utf8');
const worksheet = readFileSync(new URL('../server/public/command-worksheet.js',import.meta.url),'utf8');
const worksheetStyles = readFileSync(new URL('../server/public/command-worksheet.css',import.meta.url),'utf8');
describe('Tactical worksheet shared facts',()=>{
 it('keeps the worksheet order compact at desktop and stacked at tablet widths',()=>{
  expect(worksheet).toContain("card('Command Organization', 'full', 'Names Save Directly to Shared Assignments & ICS 201 / 203 / 214', 'command-organization')");
  expect(worksheet).toContain("resources.append(action('Add Assignment'");
  expect(worksheet).toContain('grid.append(info, chemical, org, weather, notes, comms, resources, staging, objectives, progress, live);');
  expect(worksheet).toContain('new window.ResizeObserver(resizeMap)');
  expect(worksheetStyles).toContain('"incident-info incident-info incident-info incident-info incident-info incident-info chemical-release');
  expect(worksheetStyles).toContain('"checklist checklist checklist checklist checklist live-map live-map');
  expect(worksheetStyles).toContain('@media (max-width: 900px)');
  expect(worksheetStyles).toContain('grid-template-areas:');
  expect(worksheetStyles).toContain('height: 360px; min-height: 300px;');
  expect(worksheetStyles).toContain('grid-template-columns: minmax(145px, .9fr) minmax(0, 2fr) max-content;');
  expect(worksheetStyles).toContain('background: #08243a;');
  expect(worksheetStyles).toContain('grid-template-columns: repeat(3,minmax(0,1fr));');
  expect(worksheetStyles).toContain('@media (max-width: 600px)');
  expect(worksheetStyles).toContain('@media (max-width: 420px)');
  expect(script).toContain("role.className = 'incident-assignment-item-role';");
  expect(script).toContain("itemInfo.className = 'incident-assignment-item-info';");
  expect(script).toContain("detailItem.className = 'incident-assignment-detail';");
  expect(script).toContain("detail.textContent = value || 'Not recorded';");
  expect(worksheet).toContain("['==', ['get', 'overlayMode'], 'erg-protective-action'], '#00D4FF'");
  expect(worksheet).toContain("['==', ['get', 'overlayMode'], 'erg-initial-isolation'], '#B86BFF'");
  expect(worksheet).toContain("3, '#FF003C', 2, '#FF7800', '#EEFF41'");
 });
 it('uses explicit organization metadata and keeps saved child assignments under recorded parents',()=>{
  expect(worksheet).toContain("cardElement.dataset.parentRoleId");
  expect(worksheet).toContain("organizationRoleId: definition.roleId");
  expect(worksheet).toContain("organizationSection: definition.section");
  expect(worksheet).toContain("parentRoleId: definition.parentRoleId");
  expect(worksheet).toContain("const organizationTopRoleDefinitions = organizationRoleDefinitions.filter((definition) => definition.level < 2);");
  expect(worksheet).toContain("node('div', 'worksheet-section-chiefs')");
  expect(worksheet).toContain("classList.add('worksheet-org-add')");
  expect(worksheet).toContain("'Unmapped assignments'");
  expect(worksheet).not.toContain("worksheet-role-level-2");
  expect(worksheet).toContain('worksheet-org-connectors');
  expect(script).toContain("textContent = 'Add Assignment'");
  expect(script).toContain('Reports to ${parent.role}');
  expect(script).toContain("kind: 'organization-assignment'");
  expect(script).toContain('saving || !form.checkValidity()');
  expect(worksheetStyles).toContain('[data-section="operations"]');
  expect(worksheetStyles).toContain('[data-section="planning"]');
  expect(worksheetStyles).toContain('[data-section="logistics"]');
  expect(worksheetStyles).toContain('[data-section="finance"]');
  expect(worksheetStyles).toContain('.worksheet-org-connector { fill: none; stroke: #fff;');
  expect(worksheetStyles).toContain('.worksheet-org-scroll');
  expect(worksheetStyles).toContain('overflow-x: auto');
  expect(worksheetStyles).toContain('grid-template-columns: repeat(4,minmax(0,1fr));');
  expect(worksheetStyles).not.toContain(':nth-child');
 });
 it('writes to the same incident and mirrors hidden legacy form values so later saves do not erase worksheet edits',()=>{
  let record = {incidentId:'training',notes:'Old note',incidentName:'Drill'};
  const input = {value:'Old note'};
  const api={getActiveIncident:()=>record,readIncidents:()=>[record],writeIncidents:(rows:typeof record[])=>{record=rows[0];},renderIncidentLists:vi.fn(),incidentResponderIdentity:()=> 'IC'};
  const fn=command.slice(command.indexOf('  function updateIncidentField('),command.indexOf('  function refreshIncidentCommand('));
  runInNewContext(`${fn}\nupdateIncidentField('notes','Radio update from Entry 1');`,{legacyApi:()=>api,setActiveIncidentState:vi.fn(),document:{getElementById:()=>input}});
  expect(record.notes).toBe('Radio update from Entry 1');expect(input.value).toBe(record.notes);expect(record.incidentId).toBe('training');expect(record.incidentName).toBe('Drill');
 });
 it('appends actual weather observations once without generating new observations during renders',()=>{
  const fn=script.slice(script.indexOf('function mergeIncidentWeatherLog('),script.indexOf('function getIncidentFormData('));
  const context={incident:{weatherObservations:[{observedAt:'2026-11-01T12:00:00Z',source:'Manual Entry',windSpeedMph:4}]} , weather:{observedAt:'2026-11-01T12:00:00Z',source:'Manual Entry',windSpeedMph:4}};
  expect(runInNewContext(`${fn}\nmergeIncidentWeatherLog(incident,weather)`,context)).toHaveLength(1);
  context.weather.observedAt='2026-11-01T12:05:00Z';expect(runInNewContext(`${fn}\nmergeIncidentWeatherLog(incident,weather)`,context)).toHaveLength(2);
  expect(runInNewContext(`${fn}\nmergeIncidentWeatherLog(incident,{})`,context)).toHaveLength(1);
 });
 it('autosaves a dirty worksheet entry and refuses a delayed save after switching incidents',()=>{
  const worksheet=readFileSync(new URL('../server/public/command-worksheet.js',import.meta.url),'utf8');
  const helper=worksheet.slice(worksheet.indexOf('  function autosave('),worksheet.indexOf('  function field('));
  const handlers:Record<string,()=>void>={};let current='one';let flush=()=>{};const persist=vi.fn();
  const input={dataset:{} as Record<string,string>,addEventListener:(type:string,handler:()=>void)=>{handlers[type]=handler;}};
  runInNewContext(`${helper}\nautosave(input,persist);`,{input,persist,context:()=>({incident:{incidentId:current}}),window:{clearTimeout:()=>{},setTimeout:(callback:()=>void)=>{flush=callback;return 1;}}});
  handlers.input();expect(input.dataset.dirty).toBe('true');flush();expect(persist).toHaveBeenCalledTimes(1);expect(input.dataset.dirty).toBeUndefined();
  handlers.input();current='two';flush();expect(persist).toHaveBeenCalledTimes(1);
 });

 it('fills the operational start with local current time and saves picker selections through shared fields',()=>{
  const helper=worksheet.slice(worksheet.indexOf('  function field('),worksheet.indexOf('  function navigate('));
  const autosave=worksheet.slice(worksheet.indexOf('  function autosave('),worksheet.indexOf('  function field('));
  const fields=new Map(); const persist=vi.fn(()=>true);
  const element=()=>({value:'',dataset:{} as Record<string,string>,children:[] as unknown[],handlers:{} as Record<string,()=>void>,
   classList:{add:vi.fn()},append(...items:unknown[]){this.children.push(...items);},setAttribute:vi.fn(),focus:vi.fn(),showPicker:vi.fn(),
   checkValidity:()=>true,reportValidity:vi.fn(),addEventListener(type:string,callback:()=>void){this.handlers[type]=callback;},dispatchEvent(event:Event){this.handlers[event.type]?.();}});
  class LocalDate {getFullYear(){return 2026;}getMonth(){return 10;}getDate(){return 3;}getHours(){return 16;}getMinutes(){return 7;}}
  const buttons:ReturnType<typeof element>[]=[];
  const scope={fields,context:()=>({incident:{incidentId:'one'}}),saved:vi.fn(),node:()=>element(),Date:LocalDate,Event,
   document:{createElementNS:()=>element()},window:{clearTimeout:vi.fn(),setTimeout:vi.fn(),HazMatIQ:{updateIncidentField:persist}},
   action:(_text:string,callback:()=>void)=>{const b=element();b.handlers.click=callback;buttons.push(b);return b;},container:element()};
  runInNewContext(`${autosave}\n${helper}\nfield(container,'Operational Period Start','operationalPeriodStart',{type:'datetime-local'});field(container,'Operational Period End','operationalPeriodEnd',{type:'datetime-local'});`,scope);
  buttons[0].handlers.click();
  expect(fields.get('operationalPeriodStart').value).toBe('2026-11-03T16:07');
  expect(persist).toHaveBeenCalledWith('operationalPeriodStart','2026-11-03T16:07');
  buttons[1].handlers.click();expect(fields.get('operationalPeriodEnd').showPicker).toHaveBeenCalledOnce();
  expect(persist).toHaveBeenCalledTimes(1);
  fields.get('operationalPeriodEnd').value='2026-11-03T22:00';fields.get('operationalPeriodEnd').dispatchEvent(new Event('change'));
  expect(persist).toHaveBeenLastCalledWith('operationalPeriodEnd','2026-11-03T22:00');
 });

});
