import * as assignmentsService from './assignments.service.js';

export async function listMyAssignments(req, res) {
  const assignments = await assignmentsService.listMyAssignments(req.user, req.query.courseId);
  res.status(200).json({ success: true, assignments });
}
