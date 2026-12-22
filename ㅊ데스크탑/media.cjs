// Build removable media from the verified files on the developer PC.
const fs = require('node:fs');
const path = require('node:path');
const {digest} = require('./catalog.cjs');

async function main() {
  const [destination,...groups]=process.argv.slice(2);
  const available=['docs','cad','software','debug'];
  if(!destination || !groups.length || groups.some(g=>!available.includes(g))) {
    throw Error('사용법: node media.cjs E:\\InoRobot docs cad software debug');
  }
  const root=path.resolve(destination);
  if(fs.existsSync(root) && fs.readdirSync(root).length) throw Error('비어 있는 대상 폴더를 지정하세요.');
  const version=fs.readFileSync(path.join(__dirname,'tmp/version.cs'),'utf8').match(/Version="([^"]+)"/)[1];
  const installer='InoRobotAssistant-'+version+'-Setup.exe';
  const rows=require('./tmp/rows.json').filter(r=>groups.includes(r.group)&&!r.embedded);
  for(const r of rows) {
    const dest=path.join(root,'OfflineData',r.file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(path.join(__dirname,'..',r.file),dest,fs.constants.COPYFILE_EXCL);
    if(await digest(dest)!==r.hash) throw Error('원본 파일과 버전이 다릅니다. '+r.file);
  }
  fs.copyFileSync(path.join(__dirname,'dist',installer),path.join(root,installer),fs.constants.COPYFILE_EXCL);
  console.log('설치 파일과 선택 자료 '+rows.length+'개를 복사했습니다. '+root);
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
