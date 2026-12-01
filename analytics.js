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
            const day = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
            const aliases = { kr:'ko', ko:'ko', en:'en', ru:'ru', tr:'tr', vi:'vi', vn:'vi', cn:'zh-CN', 'zh-cn':'zh-CN' };
            const normalize = value => Object.hasOwn(aliases, String(value || '').toLowerCase())
                ? aliases[String(value).toLowerCase()] : '';
            const segments = window.location.pathname.split('/').filter(Boolean);
            const prefix = normalize(segments[0]);
            if (prefix) segments.shift();
            const explicit = normalize(new URLSearchParams(window.location.search).get('lang'));
            let stored = '';
            try { stored = normalize(localStorage.getItem('inorobot.locale')); } catch {}
            const lang = explicit || prefix || normalize(window.InoRobotI18n?.locale)
                || stored || normalize(document.documentElement?.lang) || 'unknown';
            const section = (segments[0] || '').toLowerCase();
            const publicSections = ['0_home', '1_robotmodelselect', '2_3dsimulation', '3_toolselector',
                '4_projectgenerator', '5_software', '6_document', '7_debuggingtool', 'edu_vedio', 'servo', 'privacy'];
            const page = !section || section === 'index.html' ? 'home'
                : publicSections.includes(section) ? section : 'other';
            const post = body => fetch('https://inorobot-visitor-counter.hois56.workers.dev/daily-ip', {
                method: 'POST', body: JSON.stringify(body), cache: 'no-store',
                credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true
            }).catch(() => {});
            const send = () => {
                let hit = '';
                try { hit = crypto.randomUUID(); } catch {}
                const tracked = post({ page, lang, hit });
                if (!hit || typeof document.addEventListener !== 'function' || !window.performance) return;
                let elapsed = 0, reported = 0;
                let since = document.visibilityState === 'visible' ? window.performance.now() : null;
                const report = () => {
                    if (day !== new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)) return;
                    const ms = Math.floor(elapsed + (since === null ? 0 : window.performance.now() - since));
                    if (ms <= reported) return;
                    reported = ms;
                    tracked.then(response => {
                        if (response?.ok) post({ hit, ms });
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
            send();
        };
        window.addEventListener('pageshow', event => {
            if (!event.persisted) return;
            // BFCache restores the same document after pagehide stopped its timer.
            // Start a new view, without linking it to the previous view.
            window.__inoDailyIpVisitSent = false;
            track();
        });
        if (document.prerendering) {
            document.addEventListener('prerenderingchange', track, { once: true });
        } else if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', track, { once: true });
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
