export const FPS = 60;
export const frameTime = frame => Math.round(frame * 1_000_000 / FPS);
const yieldToBrowser = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));

export async function selectFormat(width, height, bitrateLimit = Infinity, softwareOnly = false) {
    if (globalThis.VideoEncoder && globalThis.VideoFrame) {
        const pixels = width * height;
        const vp9 = pixels <= 1920 * 1080 ? 'vp09.00.41.08' : 'vp09.00.51.08';
        // Scale less than linearly with resolution. A re-imported recording
        // may already be far smaller than the normal target for its size.
        const scale = (pixels / (1920 * 1080)) ** 0.8;
        const configs = [{ codec: 'vp8' }, { codec: vp9 }];
        if (!softwareOnly && height >= 720) configs.unshift({ codec: vp9, hardwareAcceleration: 'prefer-hardware' });
        for (const preference of configs) {
            const rate = preference.codec === 'vp8' ? 9_000_000 : 6_000_000;
            const bitrate = Math.round(Math.max(400_000, Math.min(bitrateLimit, rate * scale)));
            const config = { ...preference, width, height, framerate: FPS, latencyMode: 'quality', bitrate };
            if (softwareOnly) config.hardwareAcceleration = 'prefer-software';
            if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
        }
    }
    // The local simulator can also run over plain HTTP, without WebCodecs.
    const probe = document.createElement('canvas');
    probe.width = probe.height = 2;
    if (probe.toDataURL('image/webp').startsWith('data:image/webp;')) return null;
    throw new Error('이 브라우저에서는 시뮬레이션 녹화를 지원하지 않습니다.');
}

async function webpFrame(canvas) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.80));
    if (!blob || blob.type !== 'image/webp') throw new Error('영상을 저장하지 못했습니다.');
    const data = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(data.buffer);
    for (let i = 12; i + 8 <= data.length;) {
        const size = view.getUint32(i + 4, true);
        if (view.getUint32(i) === 0x56503820 && i + 8 + size <= data.length) return data.subarray(i + 8, i + 8 + size);
        i += 8 + size + (size % 2);
    }
    throw new Error('영상을 저장하지 못했습니다.');
}

export function recordingSize(sourceHeight) {
    // Multiples of 32 × 18 give an exact 16:9 frame with even codec dimensions.
    const unit = Math.max(1, Math.round(sourceHeight / 18));
    return { width: 32 * unit, height: 18 * unit };
}

export async function createWebm(width, height, codec) {
    const { Muxer, ArrayBufferTarget } = await import('./vendor/webm-muxer/webm-muxer.mjs');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { width, height, frameRate: FPS, codec } });
    return { muxer, finish() {
        muxer.finalize();
        return new Blob([target.buffer], { type: 'video/webm' });
    } };
}

export async function encodeVideo(options) {
    const { width, height, config, signal } = options;
    try {
        return await encodeFrames(options);
    } catch (error) {
        // A supported GPU encoder can still be unavailable when another
        // application has reserved its sessions. Replay from frame zero.
        if (config?.hardwareAcceleration !== 'prefer-hardware' || signal?.aborted ||
            !['EncodingError', 'NotSupportedError', 'OperationError'].includes(error.name)) throw error;
        const fallback = await selectFormat(width, height, config.bitrate, true);
        return encodeFrames({ ...options, config: fallback });
    }
}

async function encodeFrames({ width, height, config, count, draw, progress, signal }) {
    const { muxer, finish } = await createWebm(width, height, config?.codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8');
    let encoder, failure, wake, previous, written = 0, submitted = 0;
    let repeats = 0, requestedKey = false, actualKey = false, outputIndex = 0;
    // VP9 profile 0, show_existing_frame, reference slot 0. A keyframe sets
    // all eight references, and displaying one does not update the decoder.
    // Keep a block for every 60 Hz timestamp, including long stationary holds.
    const repeatKey = config?.codec.startsWith('vp09.00.') ? new Uint8Array([0x88]) : null;
    function writeHolds(end) {
        if (end < outputIndex || end > count) throw new DOMException('Unexpected timestamp', 'EncodingError');
        if (outputIndex < end && (!actualKey || !repeatKey)) throw new DOMException('Missing keyframe', 'EncodingError');
        while (outputIndex < end) muxer.addVideoChunkRaw(repeatKey, 'delta', frameTime(outputIndex++));
    }
    const pendingWebp = [];
    async function writeWebp() {
        const { bytes, timestamp } = pendingWebp.shift();
        const data = await bytes;
        if (failure) throw failure;
        signal?.throwIfAborted();
        muxer.addVideoChunkRaw(data, 'key', timestamp);
    }
    const notify = () => { wake?.(); wake = null; };
    try {
        if (config) {
            encoder = new VideoEncoder({
                output(chunk, metadata) {
                    try {
                        writeHolds(Math.round(chunk.timestamp * FPS / 1e6));
                        muxer.addVideoChunk(chunk, metadata);
                        actualKey = chunk.type === 'key';
                        outputIndex++;
                        written++;
                    } catch (error) { failure = error; notify(); }
                },
                error(error) { failure = new DOMException(error.message, 'EncodingError'); notify(); }
            });
            encoder.ondequeue = notify;
            signal?.addEventListener('abort', notify);
            encoder.configure(config);
        }
        const large = width * height > 1920 * 1080;
        const maxQueued = large ? 4 : 8;
        let nextYield = performance.now() + 30;
        for (let i = 0; i < count; i++) {
            // Let rendering and encoding overlap. Draining the whole encoder
            // every few frames defeats pipelining, especially at 4K.
            while (encoder?.encodeQueueSize >= maxQueued && !failure && !signal?.aborted) {
                await new Promise(resolve => { wake = resolve; });
            }
            if (failure) throw failure;
            signal?.throwIfAborted();
            // null means this frame is identical to the previous one. WebGL
            // drawing buffers may already have been cleared after a yield.
            const image = await draw(i, !!encoder);
            signal?.throwIfAborted();
            if (failure) throw failure;
            const timestamp = frameTime(i);
            if (encoder) {
                repeats = image ? 0 : repeats + 1;
                const due = i % (FPS * 2) === 0;
                if (image || due || !repeatKey || !requestedKey) {
                    // Do not insert extra keyframes for very short pauses.
                    requestedKey = due || (repeatKey !== null && repeats >= 6);
                    const frame = new VideoFrame(image ?? previous, { timestamp, duration: frameTime(i + 1) - timestamp });
                    previous?.close();
                    previous = frame;
                    encoder.encode(frame, { keyFrame: requestedKey });
                    submitted++;
                }
            } else {
                // toBlob snapshots the canvas now. Compress a bounded number of
                // snapshots concurrently but always mux them in timeline order.
                if (image) previous = webpFrame(image).catch(error => { failure = error; });
                pendingWebp.push({ timestamp, bytes: previous });
                if (pendingWebp.length >= (large ? 2 : 3)) await writeWebp();
            }
            if (performance.now() >= nextYield) {
                progress(Math.floor((i + 1) * 100 / count));
                await yieldToBrowser();
                nextYield = performance.now() + 30;
            }
        }
        if (encoder) await encoder.flush().catch(error => { throw failure ?? error; });
        while (pendingWebp.length) await writeWebp();
        if (failure) throw failure;
        signal?.throwIfAborted();
        if (encoder && written !== submitted) throw new DOMException('Incomplete recording', 'EncodingError');
        if (encoder) writeHolds(count);
        return finish();
    } finally {
        signal?.removeEventListener('abort', notify);
        previous?.close?.();
        if (encoder && encoder.state !== 'closed') encoder.close();
    }
}
