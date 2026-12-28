import type { DocumentInfo } from '@shared/types';
import type { Request, Response } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import * as documentService from '../services/document.service';

const ALLOWED = ['.pdf', '.png', '.jpg', '.jpeg'];
const uploadDir = path.join(config.dataDir, 'uploads');
mkdirSync(uploadDir, { recursive: true });

// multer streams each file straight to data/uploads/<new id>.<ext> (never held in memory).
export const receiveFiles = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, done) => done(null, randomUUID() + path.extname(file.originalname).toLowerCase()),
  }),
  fileFilter: (_req, file, done) => done(null, ALLOWED.includes(path.extname(file.originalname).toLowerCase())),
  limits: { fileSize: 300 * 1024 * 1024, files: 20 },
}).array('files');

export async function list(_req: Request, res: Response) {
  res.json(await documentService.listDocuments());
}

export async function get(req: Request<{ id: string }>, res: Response) {
  res.json(await documentService.getDocument(req.params.id));
}

/** The files are already on disk. Answer straight away (202); the workers do the rendering. */
export async function upload(req: Request, res: Response) {
  const files = (req.files ?? []) as Express.Multer.File[];
  const documents: DocumentInfo[] = [];
  const rejected: string[] = [];

  for (const file of files) {
    const id = path.parse(file.filename).name; // the id multer used for the file name
    const filePath = `uploads/${file.filename}`;
    try {
      const isPdf = path.extname(file.filename) === '.pdf';
      documents.push(
        isPdf
          ? await documentService.addPdf(id, file.originalname, filePath)
          : await documentService.addImage(id, file.originalname, filePath, file.path),
      );
    } catch (err) {
      await rm(file.path, { force: true });
      rejected.push(`${file.originalname}: ${(err as Error).message}`);
    }
  }

  if (documents.length === 0) {
    res.status(400).json({ error: rejected.join('; ') || 'No PDF, PNG or JPEG files received' });
    return;
  }
  res.status(202).json({ documents, rejected });
}

export async function retry(req: Request<{ id: string }>, res: Response) {
  res.json(await documentService.retryFailedPages(req.params.id));
}
