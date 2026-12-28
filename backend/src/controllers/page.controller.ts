import type { Request, Response } from 'express';
import * as pageService from '../services/page.service';

/** A rendered page never changes, so the browser may cache it for a year. */
export async function image(req: Request<{ id: string }>, res: Response) {
  res.sendFile(await pageService.getPageImagePath(req.params.id), { maxAge: '365d', immutable: true });
}

export async function setCalibration(req: Request<{ id: string }>, res: Response) {
  res.json(await pageService.setCalibration(req.params.id, req.body));
}
