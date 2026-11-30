// Offline only: no credentials, network calls, or database writes.
const fs=require('node:fs'),path=require('node:path');
const {fixture}=require('../tests/fixtures/job-api.cjs');
const out=path.resolve('tmp/job-api-preview.json');fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,JSON.stringify({environment:'SYNTHETIC OFFLINE PREVIEW — NOT REAL VACANCIES',...fixture()},null,2)+'\n');
console.log(out);
