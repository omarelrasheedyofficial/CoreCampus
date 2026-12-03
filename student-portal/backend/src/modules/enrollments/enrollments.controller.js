import * as enrollmentsService from './enrollments.service.js';

export async function getMyEnrollments(req, res) {
  const enrollments = await enrollmentsService.getMyEnrollments(req.user);
  res.status(200).json({ success: true, enrollments });
}
