import * as enrollmentsService from './enrollments.service.js';

export async function listCourseEnrollments(req, res) {
  const enrollments = await enrollmentsService.listCourseEnrollments(req.params.courseId);
  res.status(200).json({ success: true, enrollments });
}

export async function enrollStudent(req, res) {
  const enrollment = await enrollmentsService.enrollStudent(req.params.courseId, req.body);
  res.status(201).json({ success: true, enrollment });
}

export async function updateEnrollment(req, res) {
  const enrollment = await enrollmentsService.updateEnrollment(req.params.enrollmentId, req.body);
  res.status(200).json({ success: true, enrollment });
}
