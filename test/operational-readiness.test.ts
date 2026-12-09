import { describe, expect, it } from 'vitest';
import { honeywellSafetySuiteReadiness } from '../server/src/monitoring-readiness.js';
import { pipelineIntelligenceContract } from '../server/src/pipeline-intelligence.js';

describe('operational readiness contracts', () => {
  it('keeps Honeywell live feeds blocked by default while exposing tested adapter capabilities', () => {
    const readiness = honeywellSafetySuiteReadiness({ endpointApproved: false, signingApproved: false, liveFeedEnabled: false });
    expect(readiness).toMatchObject({ version: 1, status: 'blocked_pending_approved_artifacts', liveFeed: 'blocked', adapter: 'staged' });
    expect(readiness.capabilities).toMatchObject({ documentedEnvelope: true, responseDecryption: true, historicalNormalization: true, realtimeNormalization: true, requestSigning: 'pending_vendor_sample', livePersistence: 'disabled_until_approved_mapping' });
    expect(readiness.requirements.filter((item) => item.status === 'pending').length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(readiness)).not.toMatch(/sk-[A-Za-z0-9]+|Bearer\s+[A-Za-z0-9._-]+|secretKeyBase64/i);
  });

  it('only reports an authorized Honeywell test when every opt-in gate is enabled', () => {
    const readiness = honeywellSafetySuiteReadiness({ endpointApproved: true, signingApproved: true, liveFeedEnabled: true });
    expect(readiness).toMatchObject({ status: 'ready_for_authorized_test', liveFeed: 'authorized_test_only' });
    expect(readiness.capabilities.requestSigning).toBe('configured_for_authorized_test');
  });

  it('provides pipeline evidence and source boundaries without fabricating geometry', () => {
    const contract = pipelineIntelligenceContract();
    expect(contract).toMatchObject({ version: 1, status: 'planning_only' });
    expect(contract.sources.map((source) => source.id)).toEqual(['phmsa-npms', 'npms-responders', 'npms-government']);
    expect(contract.evidence.length).toBeGreaterThanOrEqual(5);
    expect(contract.boundaries.join(' ')).toMatch(/does not fabricate pipeline geometry/i);
    expect(JSON.stringify(contract)).not.toMatch(/latitude|longitude|valve.*coordinates/i);
  });
});
