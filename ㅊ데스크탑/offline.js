(() => {
  const groups = new Set(window.offlineGroups);
  const labels = {docs:'문서 및 교육 영상',cad:'CAD',software:'소프트웨어',debug:'디버깅 툴'};
  function missing(group) {
    if (groups.has(group)) return false;
    alert(labels[group]+' 자료가 설치되지 않았습니다.\n설치 파일을 다시 실행해 ‘자료 선택 설치’에서 추가하세요.');
    return true;
  }
  window.offlineMissing=missing;
  window.configureDesktopController=()=>{
    document.querySelector('.virtual-controller-bridge-actions')?.remove();
    const option=document.querySelector('#virtual-controller-source option[value="bridge"]');
    if(!option) return;
    const names={ko:'내장 브리지 (직접 연결)',en:'Built-in bridge (direct connection)',
      'zh-CN':'内置桥接（直接连接）',vi:'Cầu nối tích hợp (kết nối trực tiếp)',
      tr:'Yerleşik köprü (doğrudan bağlantı)',ru:'Встроенный мост (прямое подключение)'};
    option.setAttribute('data-i18n-skip','');
    const update=()=>{option.textContent=names[document.documentElement.lang]||names.en;};
    document.addEventListener('inorobot:languagechange',update);
    document.addEventListener('inorobot:i18nready',update);
    update();
  };
  document.addEventListener('click',event=>{
    const button=event.target.closest('a,button');
    if(!button) return;
    const url=button.pathname || '';
    let group;
    if(button.matches('#download-cad-btn') || url.includes('/Robot_CAD/')) group='cad';
    else if(button.matches('[data-download-key]')) group='software';
    else if(button.matches('[onclick*="downloadOfflineTool"]') || /^\/7_DebuggingTool\/.*\.(zip|xlsx|exe)$/i.test(url)) group='debug';
    else if(/^\/6_Document\/.*\.(pdf|xlsx|zip|xml|eds)$/i.test(url)) group='docs';
    if(group && missing(group)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  if(location.pathname.startsWith('/Edu_Vedio/') && !groups.has('docs')){
    document.addEventListener('DOMContentLoaded',()=>{
      for(const v of document.querySelectorAll('video')){
        const b=document.createElement('button');
        b.textContent='교육 영상 설치 방법 보기';
        b.style.cssText='display:block;width:100%;padding:24px 12px;border:0;background:#e6f1f8;color:#195c87;font:600 14px "Malgun Gothic",sans-serif;cursor:pointer';
        b.onclick=()=>missing('docs');
        v.replaceWith(b);
      }
    });
  }
})();
