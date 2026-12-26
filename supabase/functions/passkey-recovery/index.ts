import {createHandler} from './handler.ts';
Deno.serve(createHandler({url:Deno.env.get('SUPABASE_URL')||'',key:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',origins:['https://tappay-seeker.vercel.app']}));
