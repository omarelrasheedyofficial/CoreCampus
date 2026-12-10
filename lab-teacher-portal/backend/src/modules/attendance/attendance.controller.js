import * as attendanceService from './attendance.service.js';

export async function listSections(req, res) {
  const sections = await attendanceService.listSections(req.user);
  res.status(200).json({ success: true, sections });
}

export async function getSectionStudents(req, res) {
  const roster = await attendanceService.getSectionStudents(req.user, req.params.id);
  res.status(200).json({ success: true, ...roster });
}

export async function createSession(req, res) {
  const session = await attendanceService.createSession(req.user, req.body);
  res.status(201).json({ success: true, session });
}

export async function listSessions(req, res) {
  const sessions = await attendanceService.listSessions(req.user, req.query.sectionId);
  res.status(200).json({ success: true, sessions });
}

export async function getSession(req, res) {
  const detail = await attendanceService.getSession(req.user, req.params.id);
  res.status(200).json({ success: true, ...detail });
}

export async function saveRecords(req, res) {
  const detail = await attendanceService.saveRecords(req.user, req.params.id, req.body);
  res.status(200).json({ success: true, ...detail });
}

export async function finalizeSession(req, res) {
  const detail = await attendanceService.finalizeSession(req.user, req.params.id);
  res.status(200).json({ success: true, ...detail });
}

export async function correctSession(req, res) {
  const detail = await attendanceService.correctSession(req.user, req.params.id, req.body);
  res.status(200).json({ success: true, ...detail });
}

export async function cancelSession(req, res) {
  const detail = await attendanceService.cancelSession(req.user, req.params.id, req.body);
  res.status(200).json({ success: true, ...detail });
}

export async function getSectionSummary(req, res) {
  const summary = await attendanceService.getSectionSummary(req.user, req.params.id);
  res.status(200).json({ success: true, ...summary });
}

export async function getStudentDetail(req, res) {
  const detail = await attendanceService.getStudentDetail(req.user, req.params.id, req.params.studentId);
  res.status(200).json({ success: true, ...detail });
}
