import * as coursesService from './courses.service.js';

export async function getCourse(req, res) {
  res.status(200).json({ success: true, course: await coursesService.getCourse(req.user, req.params.courseId) });
}
