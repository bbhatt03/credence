/**
 * Measures the CPU cost of what the Worker does per feed publish: validate the payload, canonicalize it
 * (RFC 8785) and sign it (Ed25519). V8 on Node approximates V8 in workerd; use results for sizing,
 * not as exact Workers CPU time.
 * Run: node packages/crypto/scripts/bench-feed-signing.ts
 */
import { FEED_VERSION, type FeedAgent, type FeedPayload } from '@agent-registry/spec';

import { generateEd25519KeyPair } from '../src/keys.ts';
import { signFeed } from '../src/signed-documents.ts';

function agents(count: number): FeedAgent[] {
  return Array.from({ length: count }, (_, index) => ({
    agent_id: `agt_01J${index
      .toString(32)
      .toUpperCase()
      .replace(/[ILOU]/g, 'X')
      .padStart(23, '0')}`,
    cimd_url: `https://ai.company-${String(index)}.example/oauth/client-metadata.json`,
    issuer_url: index % 5 === 0 ? `https://issuer.company-${String(index)}.example` : null,
    org: {
      display_name: `Company ${String(index)} Incorporated`,
      domain: `company-${String(index)}.example`,
      country: 'US',
    },
    level: index % 3 === 0 ? 'L1' : 'L0',
    status: index % 50 === 0 ? 'revoked' : 'active',
    updated_at: '2026-09-01T00:00:00Z',
  }));
}

const key = await generateEd25519KeyPair();
const signingKey = { privateJwk: key.privateJwk, kid: key.kid };
console.log('agents | ms per publish (median of 7) | feed size');
for (const count of [100, 500, 1000, 2500, 5000, 10000]) {
  const payload: FeedPayload = {
    version: FEED_VERSION,
    serial: 1,
    issued_at: '2026-09-24T00:00:00Z',
    expires_at: '2026-09-25T00:00:00Z',
    log_checkpoint: { seq: 1, root_hash: 'a'.repeat(64) },
    agents: agents(count),
  };
  await signFeed(payload, signingKey); // warm up
  const samples: number[] = [];
  let size = 0;
  for (let run = 0; run < 7; run += 1) {
    const started = performance.now();
    const jws = await signFeed(payload, signingKey);
    samples.push(performance.now() - started);
    size = jws.length;
  }
  samples.sort((a, b) => a - b);
  console.log(
    `${String(count).padStart(6)} | ${(samples[3] ?? 0).toFixed(2).padStart(8)} ms | ${(size / 1024).toFixed(0)} KiB`,
  );
}
