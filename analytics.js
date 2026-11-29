/*
 * Loads the Cloudflare Web Analytics beacon on every HTML entry page.
 * Keeping this in one file avoids duplicating the provider snippet and makes
 * it possible to disable analytics by clearing the token in analytics-config.js.
 */
(function loadInoRobotAnalytics() {
    const { protocol, hostname } = window.location;
    if (protocol !== 'https:' || (hostname !== 'inovancerobot.com' && hostname !== 'www.inovancerobot.com')) return;

    const embedMode = new URLSearchParams(window.location.search).get('embed');
    const isEmbeddedManual = window.self !== window.top
        && (embedMode === 'manual' || embedMode === 'manual-guide');
    if (isEmbeddedManual) return;

    if (window.self === window.top && !window.__inoDailyIpLifecycleActive) {
        window.__inoDailyIpLifecycleActive = true;
        const track = () => {
            if (window.__inoDailyIpVisitSent) return;
            window.__inoDailyIpVisitSent = true;
            let tab = '';
            const visitKey = 'ino-daily-journey';
            const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
            try {
                const saved = sessionStorage.getItem(visitKey) || '';
                tab = saved.startsWith(day + ':') ? saved.slice(11) : crypto.randomUUID();
            } catch {}
            const segments = window.location.pathname.split('/').filter(Boolean);
            if (/^(kr|ko|en|ru|tr|vi|vn|cn|zh-cn)$/i.test(segments[0] || '')) segments.shift();
            const section = (segments[0] || '').toLowerCase();
            const publicSections = ['0_home', '1_robotmodelselect', '2_3dsimulation', '3_toolselector',
                '4_projectgenerator', '5_software', '6_document', '7_debuggingtool', 'edu_vedio', 'servo', 'privacy'];
            const page = !section || section === 'index.html' ? 'home'
                : publicSections.includes(section) ? section : 'other';
            const post = body => fetch('https://inorobot-visitor-counter.hois56.workers.dev/daily-ip', {
                method: 'POST', body: JSON.stringify(body), cache: 'no-store',
                credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true
            }).catch(() => {});
            const send = id => {
                try { if (id) sessionStorage.setItem(visitKey, day + ':' + id); } catch {}
                const hit = id ? crypto.randomUUID() : '';
                const tracked = post({ tab: id, page, hit });
                if (!hit || typeof document.addEventListener !== 'function' || !window.performance) return;
                let elapsed = 0, reported = 0;
                let since = document.visibilityState === 'visible' ? window.performance.now() : null;
                const report = () => {
                    if (day !== new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)) return;
                    const ms = Math.floor(elapsed + (since === null ? 0 : window.performance.now() - since));
                    if (ms <= reported) return;
                    reported = ms;
                    tracked.then(response => {
                        if (response?.ok) post({ tab: id, hit, ms });
                    });
                };
                const visibility = () => {
                    if (document.visibilityState === 'visible') {
                        since ??= window.performance.now();
                    } else if (since !== null) {
                        elapsed += window.performance.now() - since;
                        since = null;
                        report();
                    }
                };
                document.addEventListener('visibilitychange', visibility);
                const timer = window.setInterval(() => { if (since !== null) report(); }, 60000);
                window.addEventListener('pagehide', () => {
                    report();
                    window.clearInterval(timer);
                    document.removeEventListener('visibilitychange', visibility);
                }, { once: true });
            };
            const locks = window.navigator?.locks;
            if (!tab || !locks?.request) { send(tab); return; }
            // A newly duplicated tab can inherit sessionStorage. If its original
            // page still owns the tab lock, assign the new page a distinct ID.
            let release;
            const untilPageHide = new Promise(resolve => { release = resolve; });
            window.addEventListener('pagehide', release, { once: true });
            const reserve = (id, retry) => locks.request('ino-journey:' + id, { ifAvailable: true }, lock => {
                if (!lock) return retry ? reserve(crypto.randomUUID(), false) : send('');
                send(id);
                return untilPageHide;
            });
            reserve(tab, true).catch(() => send(''));
        };
        window.addEventListener('pageshow', event => {
            if (!event.persisted) return;
            // BFCache restores the same document after pagehide stopped its timer.
            // Start a new view, retaining the tab identity for the same day.
            window.__inoDailyIpVisitSent = false;
            track();
        });
        if (document.prerendering) {
            document.addEventListener('prerenderingchange', track, { once: true });
        } else {
            track();
        }
    }

    const config = window.INOROBOT_ANALYTICS_CONFIG;
    const token = typeof config?.token === 'string' ? config.token.trim() : '';

    if (config?.provider !== 'cloudflare-web-analytics' || !token) {
        return;
    }

    if (document.querySelector('[data-inorobot-cloudflare-analytics]')) {
        return;
    }

    const beacon = document.createElement('script');
    beacon.defer = true;
    beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    beacon.dataset.cfBeacon = JSON.stringify({ token });
    beacon.dataset.inorobotCloudflareAnalytics = 'true';
    document.head.appendChild(beacon);
})();
