import * as announcementsService from './announcements.service.js';

export async function listMyAnnouncements(req, res) {
  const announcements = await announcementsService.listMyAnnouncements(req.user, req.query.courseId);
  res.status(200).json({ success: true, announcements });
}
