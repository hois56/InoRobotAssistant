const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {catalog,digest} = require('./catalog.cjs');
const {readSite,listSite,assertLocalBinary} = require('./site-source.cjs');
const read = name=>fs.readFileSync(name,'utf8').replace(/^\uFEFF/,'');
const write = (name,b)=>{ fs.mkdirSync(path.dirname(name),{recursive:true}); fs.writeFileSync(name,b); };
const rows = catalog();
const entries = new Set(rows.map(a=>a.file));
const files = listSite().filter(f=>/^(?:[0-8]_[^/]+|Language|privacy|Servo|Edu_Vedio|shared)\//.test(f)
    && !/(^|\/)(?:\.|[^/]*worker\/|design\/|VirtualControllerBridge\/|새 폴더\/|__pycache__\/|node_modules\/|trace-compat\/)/i.test(f)
    && /(?:\.(?:png|jpg|jpeg|webp|svg|gif|ico|woff2?|ttf|css|html|m?js|wasm|json|stl|fbx|stp|step|gz|urdf|usd|dat|csv|xlsx|bmp|md)|LICENSE(?:\.txt)?|InoRobotVirtualControllerBridge\.zip)$/i.test(f)
    && !entries.has(f) && !f.startsWith('6_Document/Robot_CAD/'));
const helpers=['tools/build-version-history.cjs','tools/build-localized-site.cjs','tools/version-history.cjs','tools/robot-model-pages.cjs','tests/fast/version-history-sync.test.mjs'];
const dir=fs.mkdtempSync('tmp/source-')+'/';
for(const f of [...files,...helpers]) {
  if (!/\.(?:html|js|json|md|cjs|mjs|css)$/.test(f)) {assertLocalBinary(f);continue;}
  write(dir+f,readSite(f));
}
// The model page generator checks download and image paths for existence.
// Keep the build isolated from the working site and never ship these placeholders.
for(const f of [...files,...entries]) if (!fs.existsSync(dir+f)) write(dir+f,'');
// Correct the malformed Vietnamese tag in the desktop copy of the 2.2.1 release.
const history=JSON.parse(read(dir+'0_Home/version-history.json').replaceAll('\x60[Cải Log Analyzer V2.2.1','\x60[Cải tiến]\x60 Log Analyzer V2.2.1'));
for(const [locale,notes] of Object.entries(JSON.parse(read('history.json')))) {
  const items=history.locales[locale].versionHistory.sections[0].versions;
  const tag=note=>note.replace(/^(\[[^\]]+\])/,'\x60$1\x60');
  for(const [title,lines] of [['Ver 26.12.22',notes.slice(0,3)],['Ver 26.12.27',notes.slice(3)]]){
    const same=items.find(v=>v.title===title);
    if(same)same.items.push(...lines.map(tag));
    else items.push({title,items:lines.map(tag)});
  }
  items.sort((a,b)=>b.title.localeCompare(a.title));
}
write(dir+'0_Home/version-history.json',JSON.stringify(history,null,2));
cp.execFileSync(process.execPath,['tools/build-version-history.cjs'],{cwd:dir,stdio:'inherit'});
cp.execFileSync(process.execPath,['--test','tests/fast/version-history-sync.test.mjs'],{cwd:dir,stdio:'inherit'});
write('tmp/source.json',JSON.stringify({dir,files}));
async function generate(){
  for(const row of rows) {
    const f='../'+row.file;
    const hash=row.hash && !fs.existsSync(f) ? row.hash : await digest(f);
    if(row.hash && row.hash!==hash) throw Error('Release hash mismatch: '+row.file);
    row.hash=hash;
    // GitHub Pages serves LF, including STEP text checked out as CRLF on Windows.
    if (/\.(stp|dxf)$/i.test(f)) {
      const bytes=fs.readFileSync(f);
      let n=0;
      for(let i=0;i<bytes.length;i++) if(bytes[i]!==13 || bytes[i+1]!==10) bytes[n++]=bytes[i];
      row.lf=crypto.createHash('sha256').update(bytes.subarray(0,n)).digest('hex');
    }
    row.embedded=row.file.includes('/CADLightweight/');
  }
  write('tmp/rows.json',JSON.stringify(rows,null,2));
  write('tmp/catalog.tsv',rows.map(r=>[r.group,r.file,r.size,r.hash,r.lf||'-',r.embedded?'embedded':r.url].join('\t')).join('\n'));
}
generate().catch(e=>{ console.error(e); process.exitCode=1; });
