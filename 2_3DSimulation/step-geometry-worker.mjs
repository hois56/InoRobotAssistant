// Register synchronously. The engine module awaits WASM startup, during
// which a first message sent immediately after construction can arrive.
self.onmessage = async ({ data }) => {
    try {
        const { buildStepDisplay } = await import('./step-geometry.mjs?v=20261216-large-2');
        const results = data.map(buildStepDisplay);
        const transfer = new Set();
        for (const { edges, refined, order } of results) {
            if (edges) transfer.add(edges.buffer);
            if (order) transfer.add(order.buffer);
            if (refined) {
                for (const field of Object.values(refined)) if (field) transfer.add(field.buffer);
            }
        }
        self.postMessage(results, [...transfer]);
    } catch (error) {
        self.postMessage({ error: error.message || String(error) });
    }
};
