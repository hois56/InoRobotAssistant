const fs = require('node:fs');

// Browsers use byte ranges for seeking, including on the local preview servers.
function serveVideo(request, response, filePath, headers = {}) {
    const size = fs.statSync(filePath).size;
    const range = request.headers.range;
    let start = 0;
    let end = size - 1;
    const mediaHeaders = { ...headers, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' };
    if (range) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
        if (match && (match[1] || match[2])) {
            start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
            if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
        } else {
            start = size;
        }
        if (start > end || !Number.isSafeInteger(start)) {
            response.writeHead(416, { ...mediaHeaders, 'Content-Range': 'bytes */' + size }).end();
            return;
        }
        mediaHeaders['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    }
    mediaHeaders['Content-Length'] = end - start + 1;
    response.writeHead(range ? 206 : 200, mediaHeaders);
    if (request.method === 'HEAD' || size === 0) return response.end();
    const stream = fs.createReadStream(filePath, { start, end });
    response.on('close', () => stream.destroy());
    stream.on('error', error => response.destroy(error));
    stream.pipe(response);
}

module.exports = { serveVideo };
