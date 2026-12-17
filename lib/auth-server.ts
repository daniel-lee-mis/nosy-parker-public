import {createServerClient} from '@supabase/ssr';
import {cookies} from 'next/headers';
export async function authClient(){
 const jar=await cookies();
 return createServerClient(process.env.SUPABASE_URL!,process.env.SUPABASE_PUBLISHABLE_KEY!,{
  cookieOptions:{httpOnly:true,secure:process.env.APP_ORIGIN?.startsWith('https://'),sameSite:'lax',path:'/'},
  cookies:{getAll:()=>jar.getAll(),setAll:values=>{for(const item of values)jar.set(item.name,item.value,item.options);}}
 });
}
