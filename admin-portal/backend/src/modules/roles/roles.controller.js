import * as rolesService from './roles.service.js';

export async function listRoles(req, res) {
  res.status(200).json({ success: true, roles: await rolesService.listRoles() });
}
