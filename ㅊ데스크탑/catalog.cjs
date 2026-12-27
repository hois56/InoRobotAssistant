const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const vm = require('node:vm');
const {readSite,assertLocalBinary}=require('./site-source.cjs');
const read = file => readSite(file).toString('utf8');
const site = 'https://inovancerobot.com/';
const encode = name => name.split('/').map(encodeURIComponent).join('/');
const downloads = JSON.parse(read('downloads/release-assets.json')).assets.concat(require('./extra-releases.json'));

function catalog() {
  const data = new Map();
  const add = (group, file, url = site + encode(file)) => {
    if (file.includes('..') || /[:\\\t\r\n]/.test(file) || !/^https:\/\/(github\.com\/hois56\/InoRobotAssistant\/releases\/download\/|inovancerobot\.com\/)/.test(url)) throw Error(file);
    assertLocalBinary(file);
    const asset = downloads.find(a => a.url === url);
    const size = fs.statSync('../' + file,{throwIfNoEntry:false})?.size ?? asset?.size;
    if (!size || (asset && !/^[a-f0-9]{64}$/.test(asset.sha256))) throw Error('Missing catalog source '+file);
    if (asset && asset.size !== size) throw Error('Size mismatch ' + file);
    data.set(file, {group,file,url,size,hash:asset?.sha256});
  };
  const docs = read('6_Document/script.js');
  const manuals = vm.runInNewContext(read('6_Document/cad-data.js') + '\n' +
    docs.split('manualData.push(...createCadDocuments());')[0] + '\nmanualData.concat(createCadDocuments())',
    {window:{},getFileName:path.posix.basename}, {timeout:1000});
  for (const entry of manuals) {
    const editions = [entry, ...Object.values(entry.editions || {})];
    for (const name of editions.flatMap(file => [file.path, file.downloadPath]).filter(Boolean)) {
      if (name.startsWith('https://')) {
        const base = path.basename(name);
        const file = base.startsWith('IMC100') ? 'assets/api/R24C4/' + base :
          '교육 자료/응용과정/KR/' + (base === 'String_API_Example.zip' ? '문자열API_예제.zip' : base);
        add('docs','6_Document/' + file,name);
      } else add(name.startsWith('Robot_CAD/') ? 'cad' : 'docs','6_Document/' + name);
    }
  }
  for (const [,file] of read('1_RobotModelSelect/cad-manifest.js').matchAll(/"threeD": "\/(6_Document\/[^"]+)"/g)) {
    add('cad',file);
    const drawing = file.replace('_3D.stp','_2D.dwg');
    if (fs.existsSync('../'+drawing)) add('cad',drawing);
  }
  add('debug','7_DebuggingTool/ZeroCalibration/로봇 영점 보정 툴.xlsx');
  for (const [,url] of read('5_Software/index.html').matchAll(/data-download-key="([^"]+)"/g)) {
    const asset = downloads.find(a=>a.url === decodeURIComponent(url));
    if (!asset) throw Error(url);
    add('software',asset.paths.find(f=>f.startsWith('5_Software/')),asset.url);
  }
  for (const [,name] of read('7_DebuggingTool/index.html').matchAll(/href="([^"]+\.(?:zip|exe|xlsx))"/gi)) add('debug','7_DebuggingTool/'+name);
  for (const [,name] of read('Edu_Vedio/index.html').matchAll(/src="\/(8_VideoGuide\/[^"]+\.mp4)"/g)) add('docs',decodeURIComponent(name));
  for (const group of ['docs','cad','software','debug']) {
    const rows = [...data.values()].filter(a=>a.group===group);
    if (!rows.length) throw Error(group);
    console.log(group, rows.length, rows.reduce((n,a)=>n+a.size,0));
  }
  return [...data.values()];
}
async function digest(file) {
  const h=crypto.createHash('sha256');
  for await (const b of fs.createReadStream(file)) h.update(b);
  return h.digest('hex');
}
module.exports={catalog,digest};
if (require.main===module) {
  const rows=catalog();
  let i=0;
  Promise.all(Array.from({length:6},async()=>{
    while(i<rows.length) {
      const row=rows[i++];
      try {
        const r=await fetch(row.url,{method:'HEAD',signal:AbortSignal.timeout(25000)});
        if(!r.ok || Number(r.headers.get('content-length'))!==row.size)
          console.log(r.status,r.headers.get('content-length'),row.size,row.file);
      } catch(e) {console.log(row.file,e.message,e.cause?.message);}
    }
  }));
}

