// Scenarios that cannot be executed live because a required dependency is absent. They are SKIPPED here and
// recorded BLOCKED (with the exact reason and what is needed) by the normalizer. They are never reported as PASS.
import { test } from 'vitest';
import { buildScenarios } from '../../shared/config/group01-scenarios.mjs';

for (const [id, s] of Object.entries(buildScenarios())) {
  if (s.kind === 'blocked') test.skip(`${id} [BLOCKED] ${s.title}`, () => {});
}
