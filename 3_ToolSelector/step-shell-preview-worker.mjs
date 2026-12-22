
import { prepareStepShellPreview, tessellateStepShellPreview } from './step-shell-preview.mjs?v=20261216-1';

const OCCT_URL = 'https://cdn.jsdelivr.net/npm/occt-wasm@5.15.0/dist/';
self.onmessage = async ({ data }) => {
  let kernel;
  try {
    const prepared = prepareStepShellPreview(await data.file.text());
    if (!prepared) { self.postMessage({ type: 'unsupported' }); return; }
    const { OcctKernel } = await import(OCCT_URL + 'index.js');
    kernel = await OcctKernel.init({ wasm: OCCT_URL + 'occt-wasm.wasm' });
    const mesh = tessellateStepShellPreview(kernel, prepared);
    self.postMessage({ type: 'preview', ...mesh },
      [mesh.positions.buffer, mesh.normals?.buffer, mesh.indices.buffer].filter(Boolean));
  } catch (error) {
    self.postMessage({ type: 'unavailable', message: error?.message || String(error) });
  } finally {
    kernel?.[Symbol.dispose]?.();
  }
};
