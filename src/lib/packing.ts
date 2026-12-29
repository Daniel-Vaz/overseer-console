/**
 * Packing saves into a zip, in a worker.
 *
 * Late in Fallout a save holds some seventy maps, 17 MB in all, and packing
 * them takes most of a second. Saves go to the cloud while a game is running:
 * done on the page's own thread, the game would stop for it, and its music.
 */
import { zipSync, type Zippable } from 'fflate';

export async function packZip(files: Zippable): Promise<Uint8Array> {
  // Not a browser: the unit tests.
  if (typeof Worker === 'undefined') return zipSync(files, { level: 6 });
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL('./pack.worker.ts', import.meta.url), { type: 'module', name: 'overseer-packer' });
    return await new Promise<Uint8Array>((resolve, reject) => {
      worker!.onmessage = ({ data }: MessageEvent<Uint8Array>) => resolve(data);
      worker!.onerror = (event) => {
        event.preventDefault();
        reject(new Error(event.message || 'The packer could not be started.'));
      };
      worker!.postMessage(files);
    });
  } catch (err) {
    // Slower for whoever is watching, but packed all the same.
    console.warn('[packer]', err);
    return zipSync(files, { level: 6 });
  } finally {
    worker?.terminate();
  }
}
