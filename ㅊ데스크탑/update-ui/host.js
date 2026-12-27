(() => {
  if (window !== top || location.origin !== '__ORIGIN__') return;
  window.addEventListener('DOMContentLoaded', () => {
    const host = document.createElement('div');
    const root = host.attachShadow({mode:'closed'});
    root.innerHTML = /*PANEL*/'';
    document.body.append(host);
    const ipc = window.chrome.webview, requests = new Map();
    let ui, seq = crypto.getRandomValues(new Uint32Array(1))[0] >>> 2;
    ipc.addEventListener('message', ({data}) => {
      if (data.blocked != null) ui?.setBlocked(data.blocked);
      if (data.refresh) ui?.refresh();
      const reply = requests.get(data.id);
      if (!reply) return;
      requests.delete(data.id);
      if (data.error) reply.reject(Error('Update request rejected'));
      else reply.resolve(data);
    });
    const lang = document.documentElement.lang || 'ko';
    const send = (path, method='GET') => new Promise((resolve,reject) => {
      requests.set(++seq, {resolve,reject});
      ipc.postMessage([seq,method+path,lang].join('|'));
    });
    /*UI*/
    ui = mountUpdateUI({
      appName:'InoRobot Assistant',lang,send,
      requestClose:async () => {
        if (window.desktopUpdateBlocked?.()) {
          alert(({en:'Save your simulation changes first.',vi:'Hãy lưu thay đổi mô phỏng trước.', 'zh-CN':'请先保存仿真更改。',
            tr:'Önce simülasyon değişikliklerini kaydedin.',ru:'Сначала сохраните изменения симуляции.'})[lang] ||
            '시뮬레이션에서 수정한 내용을 먼저 저장해 주세요.');
          return false;
        }
        return (await send('/close','POST')).accepted;
      }
    });
  }, {once:true});
})();
