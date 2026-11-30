const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const {resolveRoute}=require('./routes.cjs');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml'};
try { process.loadEnvFile(path.join(root,'.env')); } catch(e) { if(e.code!=='ENOENT')throw e; }
const {handleJobsApi}=require('../server/jobs/api.cjs');
http.createServer(async (req,res)=>{
  let pathname,url;
  try {url=new URL(req.url,'http://localhost');pathname=decodeURIComponent(url.pathname);} catch {res.writeHead(400).end();return;}
  if(await handleJobsApi(req,res))return;
  const route=resolveRoute(pathname);
  if(route?.redirect) {res.writeHead(308,{Location:route.redirect+url.search,'Cache-Control':'no-store'}).end();return;}
  if(!route && (!/^\/(frontend\/(assets|css|js)\/|evaluation\/)/.test(pathname) || pathname.split('/').some(p=>p.startsWith('.')))) {res.writeHead(404).end();return;}
  const file=path.resolve(root,route?.file || '.'+pathname);
  if(!file.startsWith(root+path.sep)) {res.writeHead(403).end();return;}
  fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data);});
}).listen(Number(process.env.PORT || 8080),'0.0.0.0',()=>console.log('InternMatch: http://0.0.0.0:'+(process.env.PORT || 8080)));
