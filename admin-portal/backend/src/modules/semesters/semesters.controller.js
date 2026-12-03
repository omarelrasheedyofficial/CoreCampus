import * as semestersService from './semesters.service.js';

export async function listSemesters(req, res) {
  res.status(200).json({ success: true, semesters: await semestersService.listSemesters() });
}

export async function createSemester(req, res) {
  res.status(201).json({ success: true, semester: await semestersService.createSemester(req.body) });
}

export async function updateSemester(req, res) {
  res.status(200).json({ success: true, semester: await semestersService.updateSemester(req.params.semesterId, req.body) });
}

export async function deleteSemester(req, res) {
  await semestersService.deleteSemester(req.params.semesterId);
  res.status(200).json({ success: true });
}
