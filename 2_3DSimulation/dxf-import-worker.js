// Install the message listener synchronously. The parser awaits the WASM
// engine during module evaluation, which can outlast the first message.

self.addEventListener('message', async (event) => {
    const payload = event.data || {};
    if (payload.type !== 'parse') return;
    const requestId = payload.requestId;
    let parserReady = false;
    try {
        self.postMessage({ type: 'progress', requestId, phase: 'DXF group records', percent: 20 });
        const { parseDxfBuffer } = await import('./dxf-parser-core.mjs?v=20260922-cad-dxf-text-1');
        parserReady = true;
        const document = await parseDxfBuffer(payload.buffer, payload.options || {});
        self.postMessage({ type: 'progress', requestId, phase: 'CAD geometry', percent: 90 });
        self.postMessage({ type: 'success', requestId, document });
    } catch (error) {
        self.postMessage({
            type: 'error',
            requestId,
            code: parserReady ? error?.code || 'CAD_DXF_PARSE_FAILED' : 'WORKER_IMPORT_FAILED',
            message: error?.message || 'DXF parsing failed.'
        });
    }
});
