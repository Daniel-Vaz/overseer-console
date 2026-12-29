/// <reference lib="webworker" />
/** Packs files into a zip off the page's own thread (see packing.ts). */
import { zipSync, type Zippable } from 'fflate';

self.onmessage = ({ data }: MessageEvent<Zippable>) => {
  const zipped = zipSync(data, { level: 6 });
  self.postMessage(zipped, { transfer: [zipped.buffer] });
};
