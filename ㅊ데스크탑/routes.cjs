module.exports = function route({request,response,pathname,root,packed,groups,securityHeaders,mimeTypes,resolvePublicFile}) {
const fs=require('node:fs'), path=require('node:path');
if(pathname==='/shared/offline.js'){
  response.writeHead(200,securityHeaders(mimeTypes['.js']));
  return response.end('window.desktopBridgePort='+require('./desktop-bridge.cjs').port+';\nwindow.offlineGroups='+JSON.stringify(groups)+';\n'+fs.readFileSync(path.join(root,'shared/offline.js'),'utf8'));
}
const item=Object.hasOwn(packed,pathname) && packed[pathname];
if(item) {
  response.writeHead(200,{...securityHeaders(mimeTypes[path.extname(pathname)]||'application/octet-stream'),'Content-Length':item[1]});
  if(request.method==='HEAD') return response.end();
  return require('node:stream').pipeline(fs.createReadStream(path.join(root,item[0])),require('node:zlib').createBrotliDecompress(),response,()=>{});
}
if(/^\/6_Document\/Robot_CAD\/[^\\:]*\.(stp|dxf)$/i.test(pathname)){
  const compressed=resolvePublicFile(pathname+'.gz');
  if(compressed){
    response.writeHead(200,securityHeaders('application/octet-stream'));
    if(request.method==='HEAD') return response.end();
    return require('node:stream').pipeline(fs.createReadStream(compressed),require('node:zlib').createGunzip(),response,()=>{});
  }
}

return false;
};
