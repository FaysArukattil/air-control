// Downloads Google's official MediaPipe hand_landmarker.task (~7 MB) into ./models once.
import { mkdir, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'models', 'hand_landmarker.task');
const url = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

try { await access(dest); console.log('model already present'); process.exit(0); } catch {}
try {
  await mkdir(dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  console.log('downloaded', dest);
} catch (e) {
  // Do not fail `npm install` over this; the app tells the user what to do.
  console.warn(`Could not download the model (${e.message}).\nDownload it manually from:\n  ${url}\nand save it as models/hand_landmarker.task`);
}
