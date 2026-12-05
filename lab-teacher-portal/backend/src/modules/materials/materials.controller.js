import { requirePdf } from '../../middleware/upload.middleware.js';
import * as materialsService from './materials.service.js';

export async function listSectionMaterials(req, res) {
  const materials = await materialsService.listSectionMaterials(req.user, req.params.sectionId);
  res.status(200).json({ success: true, materials });
}

export async function uploadSectionMaterial(req, res) {
  const pdf = await requirePdf(req.file);
  const material = await materialsService.uploadSectionMaterial(req.user, req.params.sectionId, req.body?.title, pdf);
  res.status(201).json({ success: true, material });
}

export async function renameMaterial(req, res) {
  const material = await materialsService.renameMaterial(req.user, req.params.materialId, req.body?.title);
  res.status(200).json({ success: true, material });
}

export async function deleteMaterial(req, res) {
  await materialsService.deleteMaterial(req.user, req.params.materialId);
  res.status(200).json({ success: true });
}

export async function downloadMaterial(req, res) {
  const { buffer, filename, mimeType } = await materialsService.downloadMaterial(req.user, req.params.materialId);
  res.attachment(filename); 
  res.set({ 'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.send(buffer);
}
