import { writeWorkspaceArchiveStream } from './workspace-archive.mjs?v=20261215-stream-1';

let acknowledge;
self.onmessage = async ({ data }) => {
    if (data.written) {
        acknowledge();
        return;
    }
    // Batch small ZIP headers and deflate chunks, keeping at most one
    // transfer in flight. The original compressor buffers stay attached.
    const capacity = 256 * 1024;
    let buffer = new Uint8Array(capacity), used = 0;
    async function flush() {
        if (!used) return;
        const chunk = buffer.subarray(0, used);
        await new Promise(resolve => {
            acknowledge = resolve;
            self.postMessage({ chunk }, [chunk.buffer]);
        });
        buffer = new Uint8Array(capacity);
        used = 0;
    }
    try {
        await writeWorkspaceArchiveStream(data.entries, {
            async write(bytes) {
                for (let offset = 0; offset < bytes.length;) {
                    const count = Math.min(capacity - used, bytes.length - offset);
                    buffer.set(bytes.subarray(offset, offset + count), used);
                    used += count;
                    offset += count;
                    if (used === capacity) await flush();
                }
            }
        });
        await flush();
        self.postMessage({ done: true });
    } catch (error) {
        self.postMessage({ error: error.message || String(error) });
    }
};
