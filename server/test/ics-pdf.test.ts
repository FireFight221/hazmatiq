import { describe, expect, it } from 'vitest';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, PDFTextField } from 'pdf-lib';
import { createIcsTemplate, fillIcsPdf } from '../src/ics-pdf.js';
import { recordedIcsValue, incidentActivity, recordedIcsContinuations } from '../src/ics-prefill.js';

const ids = ['201','202','203','204','205','205A','206','208','208HM','209','213RR','214','215','215A'];
const sample = {
  incidentName: 'TRAINING - Warehouse Response', incidentNumber: 'DRILL-42', status: 'Active', startDate: '10/29/2026', startTime: '13:30',
  address: 'Training Site', objectives: 'Identify the release. Establish zones. Verify control.', commanderName: 'Training Commander',
  operationalMode: 'Defensive', medicalPlan: 'Medic 1 assigned to Rehab.', communications: 'Command on TAC 2.',
  guidedResponseAssignments: [
    { assignmentId: 'a', role: 'Entry Team', personnel: 'Team Alpha', unit: 'HazMat 1', responsibility: 'Recon', status: 'Assigned', crewSize: 3 },
    { assignmentId: 'b', role: 'Medical / Rehab', personnel: 'Medic Crew', unit: 'Medic 1', locationStatus: 'Cold zone', status: 'Confirmed' },
  ],
  incidentTimeline: [{ type: 'incident-created', changedAt: '2026-10-29T13:30:00Z', changedBy: 'Training Commander' }, { type: 'objective-updated', label: 'Zones established', changedAt: '2026-10-29T13:40:00Z' }],
};
function value(id: string, name: string, incident: Record<string, unknown>) {
  const recorded = recordedIcsValue(id, name, incident);
  if (recorded !== undefined) return recorded;
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^(1)?incidentname\d*$/.test(n)) return String(incident.incidentName || '');
  if (/^(2)?incidentnumber\d*$/.test(n)) return String(incident.incidentNumber || '');
  if (n.includes('objectives')) return String(incident.objectives || '');
  if (n === 'datefrom') return String(incident.startDate || '');
  if (n === 'timefrom') return String(incident.startTime || '');
  if (n === 'medicalplan') return String(incident.medicalPlan || '');
  if (n === 'communicationsplan') return String(incident.communications || '');
  return '';
}

describe('Editable incident ICS worksheets', () => {
  it('ships the Command Notes sheet with incident header fields and one large multiline notes box', async () => {
    const original = readFileSync(new URL('../assets/ics-forms/command-notes.pdf', import.meta.url));
    const doc = await PDFDocument.load(original);
    expect(doc.getPageCount()).toBe(1);
    const names = doc.getForm().getFields().map((f) => f.getName());
    expect(names).toEqual(['1 Incident Name', '2 Incident Number', '3 Date Time Prepared', '4 Incident Location', '5 Primary Materials or Hazards', '6 Operational Period', '7 Incident Commander', '8 Prepared by NamePosition', '9 Command Notes']);
    const notes = doc.getForm().getTextField('9 Command Notes');
    expect(notes.isMultiline()).toBe(true);
    expect(notes.acroField.getWidgets()[0].getRectangle().height).toBeGreaterThan(400);
    const pdf = await createIcsTemplate('NOTES', 'Command Notes', original);
    const bytes = await fillIcsPdf(pdf, 'NOTES', sample, (name) => value('NOTES', name, sample));
    expect((await PDFDocument.load(bytes)).getForm().getTextField('1 Incident Name').getText()).toBe(sample.incidentName);
  });
  for (const id of ids) it(`exports ${id} with original FEMA pages and a canonical field tree`, async () => {
    const original = readFileSync(new URL(`../assets/ics-forms/ics-${id.toLowerCase()}.pdf`, import.meta.url));
    const pdf = await createIcsTemplate(id, `ICS ${id} Incident Worksheet`, original);
    const bytes = await fillIcsPdf(pdf, id, sample, (name) => value(id, name, sample));
    const reopened = await PDFDocument.load(bytes);
    expect(reopened.getPageCount()).toBeGreaterThanOrEqual((await PDFDocument.load(original)).getPageCount());
    for (const field of reopened.getForm().getFields()) {
      if(field instanceof PDFTextField && field.getText()) expect(Number(/([0-9.]+) Tf/.exec(String(field.acroField.getDefaultAppearance()))?.[1])).toBeGreaterThanOrEqual(8);
    }
    expect(reopened.getForm().getFields().map((field) => field.getName())).toEqual((await PDFDocument.load(original)).getForm().getFields().map((field) => field.getName()));
    const fields = reopened.getForm().getFields();
    const name = fields.find((f) => /^(?:1\.? )?Incident Name(?:_\d+)?$/i.test(f.getName())) as PDFTextField;
    expect(name.getText()).toBe(id === '202' ? 'See C1' : sample.incidentName);
    expect(name.acroField.getWidgets()[0].getNormalAppearance()).toBeDefined();
    expect(fields.filter((f) => f instanceof PDFTextField && f.getName().toLowerCase().includes('signature')).every((f) => !(f as PDFTextField).getText())).toBe(true);
    if (process.env.ICS_PREVIEW_DIR) { mkdirSync(process.env.ICS_PREVIEW_DIR, { recursive: true }); writeFileSync(`${process.env.ICS_PREVIEW_DIR}/ics-${id}.pdf`, bytes); }
  });
  it('retains a timestamped completion once and preserves incident activity beyond the fixed log rows', () => {
    const at = '2026-10-29T14:30:00Z';
    const events = Array.from({length:52}, (_,i) => ({type:'observation',label:'Recorded observation '+i,changedAt:new Date(Date.UTC(2026,9,29,13,i)).toISOString()}));
    const incident = {...sample, incidentTimeline:[...events,
      {type:'guided-response-phase',phaseId:'mitigation-strategy',label:'Select and Execute a Strategy: Accomplished',status:'Accomplished',changedAt:at},
      {type:'guided-response-phase',phaseId:'mitigation-strategy',label:'Select and Execute a Strategy: Accomplished',status:'Accomplished',changedAt:'2026-10-29T14:31:00Z',evidence:'Later note'}
    ], operationalActionPlan:{phases:[{number:4,title:'Select and Execute a Strategy',goal:'Recorded objective',status:'Accomplished',completedAt:at}]}};
    const log=incidentActivity(incident);
    expect(log.filter(row=>row.detail.includes('Accomplished'))).toHaveLength(1);
    expect(log.find(row=>row.detail.includes('Accomplished'))?.time).toBe(at);
    expect(log.at(-1)?.detail).toContain('Commander observation');
    expect(recordedIcsContinuations('214',incident)[0].value).toContain(at);
    expect(recordedIcsValue('202','3 Objectives',incident)).toContain(at);
  });
  it('adds readable continuation pages when a long manually entered field cannot fit', async () => {
    const original=readFileSync(new URL('../assets/ics-forms/ics-209.pdf',import.meta.url));
    const pdf=await PDFDocument.load(original);
    const name=pdf.getForm().getFields().find(f=>f.getName().includes('Significant Events'))!.getName();
    const detail=Array.from({length:100},(_,i)=>'Recorded event '+i+' with complete observations.').join('\n');
    const incident={...sample,icsForms:{'209':{fields:{[name]:detail}}}};
    const bytes=await fillIcsPdf(pdf,'209',incident,()=> '');
    const filled=await PDFDocument.load(bytes);
    expect(filled.getPageCount()).toBeGreaterThan((await PDFDocument.load(original)).getPageCount()+1);
    expect(filled.getForm().getTextField(name).getText()).toMatch(/C1/);
    if(process.env.ICS_PREVIEW_DIR) writeFileSync(process.env.ICS_PREVIEW_DIR+'/ics-209-overflow.pdf',bytes);
  });
  it('recomputes drafts from new incident facts and preserves manual corrections, including intentional blanks', async () => {
    const original = readFileSync(new URL('../assets/ics-forms/ics-201.pdf', import.meta.url));
    const incident = { ...sample, incidentName: 'Updated response', icsForms: { '201': { fields: { 'Incident Name': 'Manual name', '7 Current and Planned Objectives': '' } } } };
    const pdf = await createIcsTemplate('201', 'ICS 201', original);
    const reopened = await PDFDocument.load(await fillIcsPdf(pdf, '201', incident, (name) => value('201', name, incident)));
    expect(reopened.getForm().getTextField('Incident Name').getText()).toBe('Manual name');
    expect(reopened.getForm().getTextField('7 Current and Planned Objectives').getText() || '').toBe('');
    expect(reopened.getForm().getTextField('Incident Number').getText()).toBe(sample.incidentNumber);
  });
  it('uses multiple assigned teams without inventing crew sizes or operational completions', () => {
    expect(recordedIcsValue('203', 'AgencyOrganizationRow2', sample)).toBe('Medic 1');
    expect(recordedIcsValue('204', 'Number of Persons, Row 1', sample)).toBe('3');
    expect(recordedIcsValue('204', 'Number of Persons, Row 2', sample)).toBe('');
    expect(recordedIcsValue('214', 'NameRow1_3', sample)).toBe('Team Alpha');
    expect(recordedIcsValue('206', 'NameRow1', sample)).toBe('Medic 1');
    expect(recordedIcsValue('214', 'Notable ActivitiesRow2', sample)).toContain('Zones established');
    expect(incidentActivity(sample).map((event) => event.detail).join(' ')).not.toContain('Recon completed');
  });
  it('maps corrected organization parents and keeps responder rehab separate from operational patient care', () => {
    const incident = {
      guidedResponseAssignments: [
        { assignmentId: 'ic', role: 'Incident Commander', personnel: 'Chief One', status: 'Confirmed', organizationRoleId: 'incident-command' },
        { assignmentId: 'ops', role: 'Operations Section Chief', personnel: 'Operations One', status: 'Confirmed', organizationRoleId: 'operations-chief' },
        { assignmentId: 'entry', role: 'Entry Team', personnel: 'Entry One', status: 'Confirmed', organizationRoleId: 'entry-team', parentRoleId: 'operations-chief' },
        { assignmentId: 'patient-care', role: 'Patient Care / EMS', personnel: 'Patient Care One', status: 'Confirmed', organizationSection: 'operations', parentRoleId: 'operations-chief' },
        { assignmentId: 'rehab', role: 'Medical / Rehab', personnel: 'Responder Rehab One', status: 'Confirmed', organizationRoleId: 'responder-medical-rehab', parentRoleId: 'logistics-chief' },
        { assignmentId: 'staging', role: 'Staging', personnel: 'Staging Manager', unit: 'Unit 7', locationStatus: 'South lot', status: 'Confirmed', organizationRoleId: 'staging', parentRoleId: 'logistics-chief' },
      ],
    };
    expect(recordedIcsValue('203', 'DivisionGroup Identifier 1', incident)).toBe('Entry Team');
    expect(recordedIcsValue('203', 'DivisionGroup Name 1', incident)).toBe('Entry One');
    expect(recordedIcsValue('203', 'DivisionGroup Identifier 2', incident)).toBe('Patient Care / EMS');
    expect(recordedIcsValue('203', 'DivisionGroup Name 2', incident)).toBe('Patient Care One');
    expect(recordedIcsValue('203', 'DivisionGroup Identifier 3', incident)).toBe('');
    expect(recordedIcsValue('203', 'Operations Section Staging Area 1', incident)).toBe('South lot | Unit 7 | Staging Manager');
  });
  it('records actual completion in the log without marking active incidents complete', () => {
    const completed = { ...sample, status: 'Completed', completedAt: '2026-10-29T14:30:00Z' };
    expect(incidentActivity(completed).at(-1)?.detail).toContain('Incident closed');
    expect(incidentActivity(sample).some((event) => event.detail.includes('Incident closed'))).toBe(false);
  });
  it('places Command assignments into ICS 201 resource and assignment fields', () => {
    expect(recordedIcsValue('201', 'ResourceRow1', sample)).toBe('Entry Team - Team Alpha');
    expect(recordedIcsValue('201', 'Resource IdentifierRow2', sample)).toBe('Medic 1');
    expect(recordedIcsValue('201', 'Notes locationassignmentstatus', sample)).toContain('Recon');
    expect(recordedIcsValue('201', 'Notes locationassignmentstatus_2', sample)).toContain('Cold zone');
    expect(recordedIcsValue('201', '6 Prepared by Name', { ...sample, preparedBy: 'Report Writer' })).toBe('Report Writer');
    expect(recordedIcsValue('201', '6 Prepared by Name', { commanderName: 'Other Person' })).toBe('');
  });
  it('retains recorded assignment events and leaves unknown facts blank', () => {
    const incident = { guidedResponseAssignmentHistory: [{ action: 'assigned', changedAt: '2026-10-29T13:30:00Z', assignment: { personnel: 'Entry Team 2', unit: 'Unit 4' } }] };
    expect(incidentActivity(incident)[0].detail).toContain('Entry Team 2');
    expect(recordedIcsValue('214', 'Notable ActivitiesRow1', incident)).toContain('Entry Team 2');
    expect(recordedIcsValue('201', 'Signature', incident)).toBe('');
  });
  it('maps the saved action plan to IAP fields without claiming planned tactics were completed', () => {
    const incident = { operationalActionPlan: { strategy: 'Defensive', phases: [{ phaseId: 'mitigation-strategy', number: 4, title: 'Select and Execute a Strategy', goal: 'Limit the release spread.', objectives: ['Maintain the perimeter.', 'Report readings.'], stop: ['Withdraw for worsening readings.'], status: 'Not Started' }] }, guidedResponseAssignments: [{ assignmentId: 'entry', phaseId: 'mitigation-strategy', personnel: 'Team 1', unit: 'HM1', role: 'Monitoring', responsibility: 'Monitor perimeter', status: 'Planned' }] };
    expect(recordedIcsValue('202', '3 Objectives', incident)).toContain('Limit the release spread.');
    expect(recordedIcsValue('201', '7 Current and Planned Objectives', incident)).toContain('Planned response objectives');
    expect(recordedIcsValue('204', '6 Work Assignments', incident)).toContain('Report readings.');
    expect(recordedIcsValue('204', '6 Work Assignments', incident)).toContain('[Not Started]');
    expect(recordedIcsValue('215', 'Work Assignment 1', incident)).toContain('Monitor perimeter');
    expect(recordedIcsValue('215A', '7 MitigationsRow1', incident)).toContain('Withdraw for worsening readings.');
    expect(recordedIcsValue('215A', '6 HazardsRisksRow1', incident)).toBe('');
    expect(recordedIcsValue('201', 'Signature', incident)).toBe('');
    expect(incidentActivity(incident)).toEqual([]);
  });

  it('fills the actual FEMA organization, communications, and preparer fields from shared worksheet entries', async () => {
    const incident = { ...sample, preparedBy:'Report Author', operationalPeriodStart:'2026-11-01T08:00', commandChannel:'CMD 1', tacticalChannel:'TAC 2', guidedResponseAssignments:[{assignmentId:'ic',role:'Incident Commander',personnel:'Chief One',status:'Confirmed'}, {assignmentId:'safety',role:'Safety Officer',personnel:'Safety One',status:'Confirmed'}, {assignmentId:'ops',role:'Operations Section Chief',personnel:'Operations One',status:'Confirmed'}, {assignmentId:'entry',role:'Entry Team Leader',personnel:'Entry Leader',status:'Confirmed'}] };
    const pdf = await createIcsTemplate('203','ICS 203',readFileSync(new URL('../assets/ics-forms/ics-203.pdf',import.meta.url)));
    const filled = await PDFDocument.load(await fillIcsPdf(pdf,'203',incident,(name)=>value('203',name,incident)));
    expect(filled.getForm().getTextField('3 Incident Commanders and Command StaffRow2').getText()).toBe('Chief One');
    expect(filled.getForm().getTextField('Safety Officer_3').getText()).toBe('Safety One');
    expect(filled.getForm().getTextField('Operations Section Chief 1').getText()).toBe('Operations One');
    expect(recordedIcsValue('203','DivisionGroup Name 1',incident)).toBe('Entry Leader');
    expect(recordedIcsValue('205','Channel NameTrunked Radio System TalkgroupRow2',incident)).toBe('TAC 2');
    expect(recordedIcsValue('202','Date From',incident)).toBe('2026-11-01');
    expect(recordedIcsValue('201','6 Prepared by Name',incident)).toBe('Report Author');
    expect(recordedIcsValue('201','Signature',incident)).toBe('');
  });


  it('lists one resource per ICS 215 row and leaves ICS 209 critical resource needs blank', () => {
    const incident = { objectives: 'Isolate 100 m', guidedResponseAssignments: [
      { assignmentId: 'a1', role: 'Safety Officer', personnel: 'Capt Lee', unit: 'E1', status: 'Assigned' },
      { assignmentId: 'a2', role: 'Entry Team', personnel: 'FF Smith', unit: 'HM1', status: 'Assigned' },
    ] };
    expect(recordedIcsValue('215', '6 Resources 1', incident)).toBe('E1 | Safety Officer | Capt Lee | Assigned');
    expect(recordedIcsValue('215', '6 Resources 2', incident)).toBe('HM1 | Entry Team | FF Smith | Assigned');
    expect(recordedIcsValue('215', '6 Resources 3', incident)).toBe('');
    expect(recordedIcsValue('209', '39.Critical Resource Needs in 12-hour timeframes and beyond to meet critical incident objectives.', incident)).toBe('');
  });

  it('prefills ICS 213RR requester and delivery location without inventing order details', () => {
    const incident = { preparedBy: 'W. Simmons', preparedByPosition: 'IC', address: '1000 1st St N', city: 'Alabaster', state: 'AL', startDate: '11/19/2026', startTime: '10:02 PM' };
    expect(recordedIcsValue('213RR', '7 Requested by NamePosition', incident)).toBe('W. Simmons / IC');
    expect(recordedIcsValue('213RR', '5 Requested DeliveryReporting Location', incident)).toBe('1000 1st St N, Alabaster, AL');
    expect(recordedIcsValue('213RR', 'QtyRow1', incident)).toBe('');
    expect(recordedIcsValue('213RR', '10 Logistics Order Number', incident)).toBe('');
  });
});
