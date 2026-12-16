export async function fetchCompressedMesh(url, options) {
    const response = await fetch(url, options);
    if (!response.ok || !response.body) return null;
    let stream = response.body;
    // A server can serve .gz as HTTP-encoded data (decoded by fetch), or
    // apply a second transport encoding around the compressed file.
    if (response.headers.has('Content-Encoding')) {
        const file = await response.blob();
        const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        if (signature[0] !== 0x1f || signature[1] !== 0x8b) return file.arrayBuffer();
        stream = file.stream();
    }
    return new Response(stream.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
