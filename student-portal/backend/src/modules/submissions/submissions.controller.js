import { requirePdf } from '../../middleware/upload.middleware.js';
import * as submissionsService from './submissions.service.js';

export async function submitAssignment(req, res) {
  const pdf = await requirePdf(req.file);
  const assignment = await submissionsService.submitAssignment(req.user, req.params.assignmentId, pdf);
  res.status(200).json({ success: true, assignment });
}

export async function downloadMySubmission(req, res) {
  const { buffer, filename, mimeType } = await submissionsService.downloadMySubmission(req.user, req.params.assignmentId);
  res.attachment(filename);
  res.set({ 'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.send(buffer);
}
