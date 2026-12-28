import { UnrecoverableError } from 'bullmq';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// pdfinfo and pdftoppm come from poppler-utils, installed in the worker's Docker image.
// Each call is a separate process, so a crash while rendering a bad page can't take
// the worker down with it.
const run = promisify(execFile);

export async function countPages(file: string): Promise<number> {
  let output: string;
  try {
    output = (await run('pdfinfo', [file])).stdout;
  } catch (err) {
    const { code, stderr } = err as { code?: number; stderr?: string };
    // Exit code 1 = can't read the file, 3 = locked. Trying again won't help, so don't retry.
    if (code === 1 || code === 3) {
      throw new UnrecoverableError(/password/i.test(stderr ?? '') ? 'The PDF is password-protected' : 'Not a readable PDF');
    }
    throw err;
  }
  const pages = Number(/^Pages:\s+(\d+)/m.exec(output)?.[1]);
  if (!pages) throw new UnrecoverableError('The PDF has no pages');
  return pages;
}

/** Renders one page to `<outBase>.png`, scaled so its longest side is `longSide` pixels. */
export async function renderPageToPng(file: string, pageNumber: number, outBase: string, longSide: number): Promise<string> {
  const page = String(pageNumber);
  await run('pdftoppm', ['-f', page, '-l', page, '-singlefile', '-scale-to', String(longSide), '-png', file, outBase], {
    timeout: 5 * 60_000,
  });
  return `${outBase}.png`;
}
