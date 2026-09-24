/// <reference types="@cloudflare/vitest-plugin/types" />
import type { D1Migration } from 'cloudflare:test';

import type { Env as RegistryEnv } from '../src/env.ts';

declare global {
  namespace Cloudflare {
    interface Env extends RegistryEnv {
      readonly TEST_MIGRATIONS: D1Migration[];
    }
  }
}
