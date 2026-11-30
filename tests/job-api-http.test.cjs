const {test}=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {handleJobsApi}=require('../server/jobs/api.cjs');
async function call({method='GET',url='/api/job-imports',token,fetchImpl}){
 const req=Readable.from([]);Object.assign(req,{url,method,headers:token?{authorization:'Bearer '+token}:{}});
 let code,body;const res={writeHead(c){code=c;return res;},end(text){body=JSON.parse(text);}};
 await handleJobsApi(req,res,{fetchImpl});return {code,body};
}
test('API rejects unauthenticated and non-admin sessions before provider access, without leaking secrets',async()=>{
 assert.equal((await call({fetchImpl:()=>assert.fail('must not fetch')})).code,401);
 const old={url:process.env.SUPABASE_URL,key:process.env.SUPABASE_ANON_KEY};process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_ANON_KEY='public-test';
 try{
  const visited=[];const result=await call({token:'private-user-token',fetchImpl:async url=>{visited.push(url.pathname);return Response.json(url.pathname==='/auth/v1/user'?{id:'student',user_metadata:{role:'Admin'}}:false);}});
  assert.equal(result.code,403);assert.deepEqual(visited,['/auth/v1/user','/rest/v1/rpc/is_admin']);assert.ok(!JSON.stringify(result).includes('private-user-token'));
  const failure=await call({token:'test',fetchImpl:async()=>{throw new Error('secret-header-dump');}});assert.equal(failure.body.error,'database_unavailable');
 }finally{if(old.url===undefined)delete process.env.SUPABASE_URL;else process.env.SUPABASE_URL=old.url;if(old.key===undefined)delete process.env.SUPABASE_ANON_KEY;else process.env.SUPABASE_ANON_KEY=old.key;}
});
