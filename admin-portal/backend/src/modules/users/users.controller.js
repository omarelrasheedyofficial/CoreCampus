import * as usersService from './users.service.js';

export async function listUsers(req, res) {
  const users = await usersService.listUsers({ search: req.query.search, role: req.query.role });
  res.status(200).json({ success: true, users });
}

export async function getUser(req, res) {
  res.status(200).json({ success: true, user: await usersService.getUser(req.params.userId) });
}

export async function createUser(req, res) {
  res.status(201).json({ success: true, user: await usersService.createUser(req.user, req.body) });
}

export async function updateUser(req, res) {
  res.status(200).json({ success: true, user: await usersService.updateUser(req.params.userId, req.body) });
}

export async function setActive(req, res) {
  res.status(200).json({ success: true, user: await usersService.setActive(req.user, req.params.userId, req.body) });
}

export async function sendPasswordReset(req, res) {
  await usersService.sendPasswordReset(req.user, req.params.userId, req.body);
  res.status(200).json({ success: true, message: 'Password reset email sent.' });
}

export async function setRoles(req, res) {
  res.status(200).json({ success: true, user: await usersService.setRoles(req.user, req.params.userId, req.body) });
}

export async function saveStudentProfile(req, res) {
  res.status(200).json({ success: true, user: await usersService.saveStudentProfile(req.params.userId, req.body) });
}

export async function saveStaffProfile(req, res) {
  res.status(200).json({ success: true, user: await usersService.saveStaffProfile(req.params.userId, req.body) });
}

export async function listStaff(req, res) {
  res.status(200).json({ success: true, staff: await usersService.listStaff(req.query.role) });
}

export async function searchStudents(req, res) {
  res.status(200).json({ success: true, students: await usersService.searchStudents(req.query.search) });
}
