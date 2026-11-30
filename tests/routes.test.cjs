const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs');
const {routes}=require('../scripts/routes.cjs');
let server;
const origin='http://127.0.0.1:8086';
before(async()=>{
 server=require('node:child_process').spawn(process.execPath,['scripts/serve.cjs'],{env:{...process.env,PORT:'8086'},windowsHide:true});
 await new Promise((resolve,reject)=>{server.stdout.once('data',resolve);server.once('error',reject);server.once('exit',code=>reject(Error('Server exited '+code)));});
});
after(()=>server?.kill());
test('all clean routes render directly with working root-relative assets and navigation',async()=>{
 for(const [route,file] of Object.entries(routes)){
  const response=await fetch(origin+route);assert.equal(response.status,200,route);
  const html=await response.text();assert.equal(html,fs.readFileSync(file,'utf8'));
  for(const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)){
   const value=match[1];if(/^https?:/.test(value))continue;
   assert.ok(value.startsWith('/'),`${file}: ${value} must be root-relative`);
   const linked=await fetch(new URL(value,origin));assert.equal(linked.status,200,`${file}: ${value}`);
  }
 }
});
test('legacy bookmarks and trailing slashes redirect once and preserve query strings',async()=>{
 for(const [route,file]of Object.entries(routes)){
  for(const legacy of ['/'+file,...(route==='/'?[]:[route+'/'])]){
   const response=await fetch(origin+legacy+'?job_id=34&reason=service',{redirect:'manual'});
   assert.equal(response.status,308,legacy);
   assert.equal(response.headers.get('location'),route+'?job_id=34&reason=service');
  }
 }
 assert.equal((await fetch(origin+'/search',{redirect:'manual'})).headers.get('location'),'/jobs');
});
test('unknown URLs and private repository files return 404',async()=>{
 for(const path of ['/unknown','/dashboard/missing','/frontend/pages/missing.html','/.git/config','/db/008_saved_jobs.sql','/scripts/serve.cjs','/frontend/../db/001_schema.sql']){
  assert.equal((await fetch(origin+path)).status,404,path);
 }
});
