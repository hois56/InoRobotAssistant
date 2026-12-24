import { FPS, frameTime, createWebm } from './recording-video.mjs?v=20261223b1';

// Only index the single-track, constant-rate SimpleBlock layout produced by
// our WebM writer. Other files continue through the browser's media reader.
export async function indexRecording(blob, width, height, count, signal) {
    let offset = 0, buffer = new Uint8Array();
    async function read(start, end) {
        signal.throwIfAborted();
        if (start < offset || end > offset + buffer.length) {
            // Keep only one window, even for long recordings.
            buffer = new Uint8Array(await blob.slice(start, Math.max(end, start + 4 * 1024 * 1024)).arrayBuffer());
            offset = start;
        }
        return buffer.subarray(start - offset, end - offset);
    }
    async function* elements(start, end) {
        while (start < end) {
            const header = await read(start, Math.min(start + 16, end));
            let pos = 0;
            function vint(size) {
                const byte = header[pos++];
                const length = Math.clz32(byte) - 23;
                if (length > (size ? 8 : 4) || pos + length - 1 > header.length) throw new Error('Invalid WebM header');
                let n = size ? byte & (255 >> length) : byte;
                for (let i = 1; i < length; i++) n = n * 256 + header[pos++];
                return n;
            }
            const id = vint(false), length = vint(true);
            start += pos;
            if (length > end - start) throw new Error('Invalid WebM size');
            yield { id, start, end: start + length, bytes: header.subarray(pos) };
            start += length;
        }
    }
    const frames = [];
    let codec, scale, duration, trackWidth, trackHeight, clusterTime, tracks = 0;
    let webm = false;
    const color = {};
    const containers = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x55b0, 0x1f43b675]);
    async function scan(start, end, depth = 0) {
        if (depth > 5) throw new Error('Unexpected WebM nesting');
        for await (const item of elements(start, end)) {
            const { id, bytes } = item;
            if (containers.has(id)) {
                if (id === 0xae && ++tracks !== 1) throw new Error('Multiple tracks');
                if (id === 0x1f43b675) clusterTime = undefined;
                await scan(item.start, item.end, depth + 1);
                continue;
            }
            const length = item.end - item.start;
            if (id === 0x1a45dfa3 && depth === 0) {
                webm = true;
            } else if (id === 0xa3) {
                // One visible, unlaced block per frame, in presentation order.
                const ms = clusterTime + new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getInt16(1);
                if (length <= 4 || bytes[0] !== 0x81 || (bytes[3] & 0x7f) ||
                    ms !== Math.floor(frameTime(frames.length) / 1000) || frames.length >= count) {
                    throw new Error('Unsupported WebM timing');
                }
                frames.push({ start: item.start + 4, end: item.end, key: bytes[3] === 0x80 });
            } else if (id === 0xa0 || id === 0x6d80 || id === 0x63a2 || id === 0x53c0) {
                throw new Error('Unsupported WebM track');
            } else if (length <= 6) {
                const value = bytes.subarray(0, length).reduce((n, b) => n * 256 + b, 0);
                if (id === 0xe7) clusterTime = value;
                if (id === 0x2ad7b1) scale = value;
                if (id === 0x23e383) duration = value;
                if (id === 0xb0) trackWidth = value;
                if (id === 0xba) trackHeight = value;
                if (id === 0x86) codec = String.fromCharCode(...bytes.subarray(0, length));
                if (id === 0x55b1) color.matrix = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m' }[value];
                if (id === 0x55ba) color.transfer = { 1: 'bt709', 6: 'smpte170m', 13: 'iec61966-2-1' }[value];
                if (id === 0x55bb) color.primaries = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m' }[value];
                if (id === 0x55b9) color.fullRange = value === 2;
            }
        }
    }
    try {
        await scan(0, blob.size);
    } catch {
        signal.throwIfAborted();
        return null;
    }
    if (!webm || tracks !== 1 || !['V_VP8', 'V_VP9'].includes(codec) || scale !== 1e6 || !(Math.abs(duration - 1e9 / FPS) < 1)
        || trackWidth !== width || trackHeight !== height || frames.length !== count || !frames[0]?.key) return null;
    const metadata = color.matrix && color.transfer && color.primaries ? { decoderConfig: { colorSpace: color } } : undefined;
    return { blob, width, height, codec, metadata, frames, data: frame => read(frame.start, frame.end) };
}

export async function copyClips(recording, cuts, progress, signal) {
    const { width, height, codec, metadata, frames, data, blob } = recording;
    const count = cuts.length;
    if (count === frames.length) return blob;
    // A delta frame can reference earlier images. Never splice one onto a
    // different predecessor. A split with no gap has no such dependency.
    if (cuts.segments.some(([start], i, segments) => start !== segments[i - 1]?.[1] && !frames[start].key)) return null;
    const { muxer, finish } = await createWebm(width, height, codec);
    let index = 0, lastYield = performance.now();
    for (const [first, end] of cuts.segments) {
        for (let f = first; f < end; f++) {
            const frame = frames[f];
            muxer.addVideoChunkRaw(await data(frame), frame.key ? 'key' : 'delta', frameTime(index), index ? undefined : metadata);
            index++;
            if (performance.now() - lastYield > 30) {
                progress(Math.floor(index * 100 / count));
                await new Promise(resolve => setTimeout(resolve, 0));
                lastYield = performance.now();
            }
        }
    }
    signal.throwIfAborted();
    return finish();
}

// Seeking an HTMLVideoElement for each frame decodes the same prefix of a
// keyframe group over and over. Feed the decoder once in source order instead.
export function recordingDecoder(recording, signal, playbackColorSpace) {
    const { width, height, frames, data, codec } = recording;
    const config = { codec: codec === 'V_VP8' ? 'vp8' : 'vp09.00.51.08',
        codedWidth: width, codedHeight: height, optimizeForLatency: true };
    // WebCodecs sees the elementary stream, not the WebM track's color tags.
    const colorSpace = playbackColorSpace ?? recording.metadata?.decoderConfig?.colorSpace;
    if (colorSpace) config.colorSpace = colorSpace;
    const ready = new Map();
    let wanted = -1, next = 0, failure, wake;
    const notify = () => wake?.();
    const decoder = new VideoDecoder({
        output(frame) {
            const index = Math.round(frame.timestamp * FPS / 1e6);
            if (index < wanted) frame.close();
            else ready.set(index, frame);
            notify();
        },
        error(error) { failure = error; notify(); }
    });
    signal.addEventListener('abort', notify);
    function release(before) {
        for (const [index, frame] of ready) {
            if (index < before) { frame.close(); ready.delete(index); }
        }
    }
    return {
        async frame(index) {
            if (failure) throw failure;
            if (wanted < 0 || index < wanted || index > next) {
                // Skip removed keyframe groups, but decode any reference frames
                // needed by a cut starting in the middle of a group.
                let key = index;
                while (key && !frames[key].key) key--;
                if (wanted < 0 || index < wanted || key >= next) {
                    decoder.reset();
                    decoder.configure(config);
                    release(Infinity);
                    next = key;
                }
            }
            wanted = index;
            release(index);
            const end = Math.min(frames.length, index + 5);
            while (next < end) {
                const item = frames[next];
                const bytes = await data(item);
                signal.throwIfAborted();
                decoder.decode(new EncodedVideoChunk({ data: bytes, type: item.key ? 'key' : 'delta',
                    timestamp: frameTime(next) }));
                if (++next === frames.length) await decoder.flush();
            }
            if (!ready.has(index) && !failure) {
                // Fall back to native media seeking if a decoder buffers too
                // many pictures or the file contains a missing output frame.
                await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => reject(new Error('Decoder stalled')), 2000);
                    wake = () => {
                        if (ready.has(index) || signal.aborted || failure) {
                            clearTimeout(timeout);
                            wake = null;
                            resolve();
                        }
                    };
                    wake();
                });
            }
            signal.throwIfAborted();
            if (failure) throw failure;
            return ready.get(index);
        },
        dispose() {
            signal.removeEventListener('abort', notify);
            if (decoder.state !== 'closed') decoder.close();
            release(Infinity);
        }
    };
}
