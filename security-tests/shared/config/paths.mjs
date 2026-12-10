import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKSPACE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// G07_PROJECT_ROOT (test-only override): run the same suites against a git worktree of a candidate branch instead of the working copy (F-G07-03 candidate fix).
export const PROJECT_ROOT = process.env.G07_PROJECT_ROOT ? path.resolve(process.env.G07_PROJECT_ROOT) : path.resolve(WORKSPACE, '..');
export const PORTALS = ['admin-portal', 'student-portal', 'lecturer-portal', 'lab-teacher-portal'];

export const GROUPS = {
  '00': '00-setup',
  '01': '01-authentication',
  '02': '02-otp-security',
  '03': '03-input-validation',
  '04': '04-file-security',
  '05': '05-database-security',
  '06': '06-browser-network-security',
  '07': '07-monitoring-rate-limiting',
  '08': '08-final-report',
};
