import * as attendanceService from './attendance.service.js';

export async function getMyAttendance(req, res) {
  const attendance = await attendanceService.getMyAttendance(req.user);
  res.status(200).json({ success: true, ...attendance });
}

export async function getMySummary(req, res) {
  const summary = await attendanceService.getMySummary(req.user);
  res.status(200).json({ success: true, ...summary });
}

export async function getMyCourseAttendance(req, res) {
  const course = await attendanceService.getMyCourseAttendance(req.user, req.params.id);
  res.status(200).json({ success: true, ...course });
}
