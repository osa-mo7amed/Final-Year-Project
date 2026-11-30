// Creates an ignored server configuration without copying secrets from chat.
const fs=require('node:fs');
if(fs.existsSync('.env')){console.log('Existing .env preserved. Configure it using .env.example.');process.exit(0);}
const publicConfig=fs.readFileSync('frontend/js/supabase-config.js','utf8');
const url=publicConfig.match(/const SUPABASE_URL = '([^']+)'/)?.[1];
const key=publicConfig.match(/const SUPABASE_ANON_KEY = '([^']+)'/)?.[1];
if(!url||!key)throw new Error('Public Supabase configuration could not be read. Use .env.example.');
fs.writeFileSync('.env',`# Server only. Paste a newly rotated key here; do not share it in chat.\nJSEARCH_API_KEY=\nSUPABASE_URL=${url}\nSUPABASE_ANON_KEY=${key}\nJOBS_PUBLISH_ENABLED=false\n`,{flag:'wx',mode:0o600});
console.log('Created ignored .env with public Supabase configuration and an empty JSEARCH_API_KEY. No API calls made.');
