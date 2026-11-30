'use strict';
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
class ImportError extends Error { constructor(code){super(code);this.code=code;} }
async function boundedBody(response) {
  if(!response.body)throw new ImportError('malformed_provider_response');
  const reader=response.body.getReader(),chunks=[];let bytes=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
    if(bytes>2_000_000){await reader.cancel();throw new ImportError('malformed_provider_response');}chunks.push(Buffer.from(value));}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{reader.releaseLock();}
}
async function searchJobs({key,config,fetchImpl=fetch,reserve=async()=>{},wait=sleep}) {
  if (!key) throw new ImportError('missing_api_key');
  const records=[],cursors=new Set(); let requests=0, pages=0, status='completed', error=null;
  try {
    for (const country of config.countries) for (const query of config.queries) {
      let cursor=null;
      for (let page=0;page<config.maxPages;page++) {
        const url=new URL('https://api.openwebninja.com/jsearch/search-v2');
        url.search=new URLSearchParams({query:`${query} in ${country.name}`,country:country.code,num_pages:'1',date_posted:'month'});
        if(cursor)url.searchParams.set('cursor',cursor);
        let body;
        for(let attempt=0;attempt<3;attempt++) {
          if(requests>=config.maxRequestsPerRun) throw new ImportError('run_request_budget_exhausted');
          await reserve(); requests++;
          let response;
          try { response=await fetchImpl(url,{headers:{'x-api-key':key},signal:AbortSignal.timeout(12000),redirect:'error'}); }
          catch { if(attempt<2){await wait(500*2**attempt);continue;} throw new ImportError('provider_timeout_or_network_error'); }
          if(response.status===429 || response.status>=500) {
            if(attempt===2)throw new ImportError(response.status===429?'provider_rate_limited':'provider_unavailable');
            const header=response.headers.get('retry-after');
            const delay=header?(Number.isFinite(Number(header))?Number(header)*1000:Date.parse(header)-Date.now()):500*2**attempt;
            if(!Number.isFinite(delay)||delay>10000)throw new ImportError('provider_retry_later');
            await wait(Math.max(delay,500));continue;
          }
          if(!response.ok)throw new ImportError(response.status===401||response.status===403?'provider_credentials_rejected':'provider_http_error');
          try { body=await boundedBody(response); }
          catch {throw new ImportError('malformed_provider_response');}
          break;
        }
        if(body?.status!=='OK'||!body.data||!Array.isArray(body.data.jobs)||body.data.jobs.length>100)throw new ImportError('malformed_provider_response');
        if(body.data.cursor!=null && typeof body.data.cursor!=='string')throw new ImportError('malformed_provider_cursor');
        records.push(...body.data.jobs); pages++;
        cursor=body.data.cursor||null;
        if(!cursor)break;
        const cursorKey=`${country.code}|${query}|${cursor}`;
        if(cursors.has(cursorKey))throw new ImportError('repeated_provider_cursor');
        cursors.add(cursorKey);
        if(page===config.maxPages-1)status='bounded';
      }
    }
  } catch(e){status=pages?'partial':'failed';error=e instanceof ImportError?e.code:'import_failed';}
  return {status,error,records,requests,pages};
}
module.exports={searchJobs,ImportError};
