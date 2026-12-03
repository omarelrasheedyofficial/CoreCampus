import * as dashboardService from './dashboard.service.js';

export async function getSummary(req, res) {
  res.status(200).json({ success: true, summary: await dashboardService.getSummary() });
}
