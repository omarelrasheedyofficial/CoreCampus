// Per-scenario evidence: sanitized request/response + metadata, merged into the normalized record by the normalizer.
import fs from 'node:fs';
import path from 'node:path';
import { redact } from './redact.mjs';

export function recordEvidence(scenarioId, data) {
  const dir = process.env.SECURITY_EVIDENCE_DIR;
  if (!dir) return;
  const sd = path.join(dir, 'scenarios');
  fs.mkdirSync(sd, { recursive: true });
  const file = path.join(sd, `${scenarioId.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new */ }
  const merged = { ...prev, ...data, checks: [...(prev.checks ?? []), ...(data.checks ?? [])] };
  fs.writeFileSync(file, redact(JSON.stringify(merged, null, 2)));
}

// Sanitized summary of a supertest/fetch response.
export function brief(res) {
  const body = res.body ?? res.json ?? null;
  return { status: res.status, body: body && typeof body === 'object' ? body : String(res.text ?? '').slice(0, 300) };
}
