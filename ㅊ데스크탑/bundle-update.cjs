const fs=require('node:fs');
const read=f=>fs.readFileSync('update-ui/'+f,'utf8');
const css=read('update.css')+'\n#update-status{position:fixed;right:12px;bottom:10px;z-index:2147483647;background-color:#f2f6f9;box-shadow:0 1px 6px #20394b33}';
const script=read('labels.js').replace('export const','const')+'\n'+read('update.js')
  .replace(/^import .*$/m,'').replace('export function','function').replace('document.getElementById','root.getElementById');
fs.writeFileSync('tmp/update.js',read('host.js')
  .replace('/*UI*/',()=>script)
  .replace("/*PANEL*/''",()=>JSON.stringify('<style>'+css+'</style>'+read('update.html'))));
