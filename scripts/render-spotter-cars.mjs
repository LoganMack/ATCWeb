/**
 * Makes the Spotter Guide's car pictures. Run it on a PC with iRacing open (docs/spotter-guide.md):
 *   npm run spotter
 * It asks the site which active liveries need a picture, has iRacing draw each one, and sends the pictures back.
 * Paint files are kept only in a temporary folder that is removed at the end.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import sharp from 'sharp';
import { CROP, renderProblem, renderUrl, siteOrigin } from './spotterCarsLib.mjs';

const MAX_PAINT_BYTES = 20 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const unzip = promisify(gunzip);

async function fetchBytes(url, what) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${what} answered ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  const token = process.env.SPOTTER_TOKEN;
  if (!token) throw new Error('SPOTTER_TOKEN is not set. See docs/spotter-guide.md.');
  const site = siteOrigin(process.env.SPOTTER_SITE);

  const api = async (route, init = {}) => {
    const res = await fetch(`${site}/api/spotter/${route}`, {
      ...init,
      redirect: 'error',
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(
        res.status === 401 ? 'The site refused SPOTTER_TOKEN' : `The site answered ${res.status}`,
      );
    }
    return res.json();
  };

  const plain = new Map();
  const plainCar = async (carName, number) => {
    const key = `${carName}|${number}`;
    if (!plain.has(key)) plain.set(key, await fetchBytes(renderUrl({ carName, number }), 'iRacing'));
    return plain.get(key);
  };

  const folder = await mkdtemp(path.join(tmpdir(), 'atc-spotter-'));
  const paintPath = path.join(folder, 'car.tga');
  const tried = new Set();
  let saved = 0;
  let failed = 0;
  try {
    for (;;) {
      const { jobs, remaining } = await api('jobs');
      const fresh = jobs.filter((job) => !tried.has(job.fingerprint));
      if (tried.size === 0) console.log(`${jobs.length + remaining} pictures to make.`);
      if (fresh.length === 0) break;
      try {
        await plainCar(fresh[0].car_name, fresh[0].car_number);
      } catch {
        throw new Error("Couldn't reach iRacing. Open the iRacing app, sign in, and run this again.");
      }
      for (const job of fresh) {
        tried.add(job.fingerprint);
        const name = `#${job.car_number} ${job.car_name}`;
        try {
          const paint = await unzip(await fetchBytes(job.paint_url, 'The paint file'), {
            maxOutputLength: MAX_PAINT_BYTES,
          });
          await writeFile(paintPath, paint);
          const request = { carName: job.car_name, number: job.car_number };
          const png = await fetchBytes(renderUrl({ ...request, paintPath }), 'iRacing');
          const problem = renderProblem(
            await sharp(png).metadata(),
            png,
            await plainCar(job.car_name, job.car_number),
          );
          if (problem) throw new Error(problem);
          const body = await sharp(png).extract(CROP).webp({ quality: 85 }).toBuffer();
          const query = new URLSearchParams({ livery: job.livery_id, fingerprint: job.fingerprint });
          const { status } = await api(`renders?${query}`, {
            method: 'POST',
            headers: { 'Content-Type': 'image/webp' },
            body,
          });
          if (status === 'saved') saved += 1;
          console.log(
            status === 'saved' ? `Saved ${name}` : `Skipped ${name}: it changed meanwhile. Run again.`,
          );
        } catch (err) {
          failed += 1;
          console.error(`Failed ${name}: ${err.message}`);
        }
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  const { deleted } = await api('renders', { method: 'DELETE' });
  console.log(`Done: ${saved} saved, ${failed} failed, ${deleted} old pictures removed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
