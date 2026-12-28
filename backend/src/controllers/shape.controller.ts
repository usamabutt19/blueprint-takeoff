import type { Request, Response } from 'express';
import * as shapeService from '../services/shape.service';

export async function list(req: Request<{ id: string }>, res: Response) {
  res.json(await shapeService.listShapes(req.params.id));
}

export async function create(req: Request<{ id: string }>, res: Response) {
  res.status(201).json(await shapeService.createShape(req.params.id, req.body, 'user'));
}

export async function rename(req: Request<{ id: string }>, res: Response) {
  res.json(await shapeService.renameShape(req.params.id, req.body));
}

export async function remove(req: Request<{ id: string }>, res: Response) {
  await shapeService.deleteShape(req.params.id);
  res.status(204).end();
}
