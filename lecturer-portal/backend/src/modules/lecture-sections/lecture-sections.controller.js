import * as sectionsService from './lecture-sections.service.js';

export async function getMySections(req, res) {
  const sections = await sectionsService.getMySections(req.user);
  res.status(200).json({ success: true, sections });
}

export async function getSection(req, res) {
  const section = await sectionsService.getSection(req.user, req.params.sectionId);
  res.status(200).json({ success: true, section });
}

export async function getSectionStudents(req, res) {
  const students = await sectionsService.getSectionStudents(req.user, req.params.sectionId);
  res.status(200).json({ success: true, students });
}
