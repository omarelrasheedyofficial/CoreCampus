import * as sectionsService from './sections.service.js';

export async function listCourseSections(req, res) {
  const sections = await sectionsService.listCourseSections(req.params.courseId);
  res.status(200).json({ success: true, ...sections });
}

export async function createSection(req, res) {
  const section = await sectionsService.createSection(req.params.courseId, req.params.kind, req.body);
  res.status(201).json({ success: true, section });
}

export async function updateSection(req, res) {
  const section = await sectionsService.updateSection(req.params.kind, req.params.sectionId, req.body);
  res.status(200).json({ success: true, section });
}

export async function deleteSection(req, res) {
  await sectionsService.deleteSection(req.params.kind, req.params.sectionId);
  res.status(200).json({ success: true });
}
