import multer from 'multer';
import { env } from '../config/env.js';
import { AppError } from './error.middleware.js';

const PDF_SIGNATURE = Buffer.from('%PDF-');

const parseSinglePdf = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadBytes, files: 1, fields: 5, fieldSize: 10 * 1024 },
}).single('file');

// busboy (used by multer) reports a malformed multipart body (no boundary, truncated body, NUL/garbled part header, ...) as a plain Error,
// not a MulterError, so it used to reach the generic 500 handler. A malformed request is a client error: answer 400.
const MALFORMED_MULTIPART = /malformed|unexpected end|boundary not found|missing content-type|part terminated|unsupported content type/i;

export function uploadSinglePdf(req, res, next) {
  parseSinglePdf(req, res, (err) => {
    if (err && err.name !== 'MulterError' && !(err instanceof AppError) && MALFORMED_MULTIPART.test(String(err.message))) {
      return next(new AppError('The upload request is malformed. Please choose a PDF file and try again.', 400));
    }
    return next(err);
  });
}

const MAX_FILENAME_LENGTH = 255;

function cleanFilename(raw) {
  const name = Buffer.from(raw, 'latin1').toString('utf8');
  return name.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'document.pdf';
}

// A "%PDF-" signature alone is not enough: the content must also parse as a PDF document (Mozilla pdf.js, maintained).
// The file is only parsed (no rendering, no script/eval, no fonts, no network); a parse failure means malformed/non-PDF content.
async function isWellFormedPdf(buffer) {
  let task;
  try {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, enableXfa: false, verbosity: 0 });
    const doc = await task.promise;
    return doc.numPages >= 1;
  } catch {
    return false;
  } finally {
    await task?.destroy().catch(() => {});
  }
}

export async function requirePdf(file) {
  if (!file) throw new AppError('Please choose a PDF file to upload.', 400);

  const originalFilename = cleanFilename(file.originalname);
  if (originalFilename.length > MAX_FILENAME_LENGTH) {
    throw new AppError(`The file name is too long. Please rename the file so the name is at most ${MAX_FILENAME_LENGTH} characters.`, 400);
  }
  const isPdf =
    originalFilename.toLowerCase().endsWith('.pdf') &&
    file.mimetype === 'application/pdf' &&
    file.buffer.subarray(0, PDF_SIGNATURE.length).equals(PDF_SIGNATURE);

  if (!isPdf) throw new AppError('Only PDF files are allowed.', 400);
  if (file.size === 0) throw new AppError('The file is empty.', 400);
  if (!(await isWellFormedPdf(file.buffer))) throw new AppError('The file is not a valid PDF document. It may be corrupted or incomplete.', 400);

  return { buffer: file.buffer, originalFilename, mimeType: 'application/pdf', size: file.size };
}
