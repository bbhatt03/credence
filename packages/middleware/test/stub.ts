import type { CheckInput, CheckResult, Verifier } from '@agent-registry/verifier';

/** A programmable verifier for adapter tests. */
export class StubVerifier implements Verifier {
  readonly calls: CheckInput[] = [];
  refreshes = 0;
  private readonly results: Record<string, CheckResult>;

  constructor(results: Record<string, CheckResult>) {
    this.results = results;
  }

  check(input: CheckInput): Promise<CheckResult> {
    this.calls.push(input);
    const url = 'clientIdUrl' in input ? input.clientIdUrl : input.issuerUrl;
    return Promise.resolve(
      this.results[url] ?? { verified: false, reason: 'not_found', feedSerial: 1 },
    );
  }

  refreshIfStale(): Promise<void> {
    this.refreshes += 1;
    return Promise.resolve();
  }

  refresh(): Promise<void> {
    return Promise.resolve();
  }

  state() {
    return {
      serial: 1,
      issuedAt: null,
      expiresAt: null,
      lastSuccessAt: null,
      lastError: null,
      agents: 0,
    };
  }
}

export const L1_CLIENT = 'https://ai.acme.example/oauth/client.json';
export const L0_CLIENT = 'https://agent.beta.example/cimd.json';
export const REVOKED_CLIENT = 'https://delta.example/client.json';

export const RESULTS: Record<string, CheckResult> = {
  [L1_CLIENT]: {
    verified: true,
    reason: 'ok',
    level: 'L1',
    status: 'active',
    org: { displayName: 'Acme Inc', domain: 'acme.example', country: 'US' },
    agentId: 'agt_1',
    feedSerial: 1,
  },
  [L0_CLIENT]: {
    verified: true,
    reason: 'ok',
    level: 'L0',
    status: 'active',
    org: { displayName: 'Beta Labs', domain: 'beta.example', country: null },
    agentId: 'agt_2',
    feedSerial: 1,
  },
  [REVOKED_CLIENT]: {
    verified: false,
    reason: 'revoked',
    level: 'L0',
    status: 'revoked',
    feedSerial: 1,
  },
};
