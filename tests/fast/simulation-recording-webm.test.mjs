import test from 'node:test';
import assert from 'node:assert/strict';
import { RecordingCuts } from '../../2_3DSimulation/recording-cuts.mjs';
import { createWebm, frameTime } from '../../2_3DSimulation/recording-video.mjs';
import { indexRecording, copyClips } from '../../2_3DSimulation/recording-webm.mjs';

// Synthetic payloads make reordering or recompression visible without a browser.
async function recording(count, irregular = false) {
    const { muxer, finish } = await createWebm(320, 180, 'V_VP8');
    for (let i = 0; i < count; i++) {
        muxer.addVideoChunkRaw(new Uint8Array([i, 4, 8]), i % 60 ? 'delta' : 'key',
            frameTime(i) + (irregular && i === 4 ? 5000 : 0));
    }
    return finish();
}

test('키 프레임으로 시작하는 여러 구간은 프레임 데이터와 순서를 보존한다', async () => {
    const signal = new AbortController().signal;
    const blob = await recording(180);
    const source = await indexRecording(blob, 320, 180, 180, signal);
    const cuts = new RecordingCuts(180);
    cuts.split(7);
    assert.equal(await copyClips(source, cuts, () => {}, signal), blob);
    cuts.cut(20, 120, false);
    const result = await copyClips(source, cuts, () => {}, signal);
    const saved = await indexRecording(result, 320, 180, 80, signal);
    assert.ok(result.size < blob.size);
    for (const [i, frame] of saved.frames.entries()) {
        assert.deepEqual(await saved.data(frame), await source.data(source.frames[cuts.sourceFrame(i)]));
        assert.equal(frame.key, i === 0 || i === 20);
    }
    cuts.cut(20, 21, false);
    assert.equal(await copyClips(source, cuts, () => {}, signal), null);
});

test('손상된 파일과 해상도·프레임 시각이 다른 파일은 바로 복사하지 않고 취소 요청을 지킨다', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const blob = await recording(12);
    for (const input of [new Blob([new Uint8Array([0, 0])]), blob.slice(0, -1), await recording(12, true)]) {
        assert.equal(await indexRecording(input, 320, 180, 12, signal), null);
    }
    assert.equal(await indexRecording(blob, 640, 360, 12, signal), null);
    assert.equal(await indexRecording(blob, 320, 180, 15, signal), null);
    controller.abort();
    await assert.rejects(indexRecording(blob, 320, 180, 12, signal), { name: 'AbortError' });
});
