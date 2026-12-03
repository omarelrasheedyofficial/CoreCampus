import * as coursesService from './courses.service.js';

export async function listCourses(req, res) {
  const courses = await coursesService.listCourses(req.query);
  res.status(200).json({ success: true, courses });
}

export async function getCourse(req, res) {
  res.status(200).json({ success: true, course: await coursesService.getCourse(req.params.courseId) });
}

export async function createCourse(req, res) {
  res.status(201).json({ success: true, course: await coursesService.createCourse(req.body) });
}

export async function updateCourse(req, res) {
  res.status(200).json({ success: true, course: await coursesService.updateCourse(req.params.courseId, req.body) });
}
