import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {authClient} from '../../../lib/auth-server';
import {cloudConfigured,withCloudStore} from '../../../lib/cloud-runtime.mjs';
export const runtime='nodejs';
export async function GET(request:NextRequest){
 const origin=process.env.APP_ORIGIN||request.nextUrl.origin;
 if(!cloudConfigured())return NextResponse.json({error:'운영 인증 환경이 준비되지 않았습니다.'},{status:503});
 try{
  const code=request.nextUrl.searchParams.get('code');if(!code)throw new Error('Missing code');
  const auth=await authClient(),exchange=await auth.auth.exchangeCodeForSession(code);if(exchange.error)throw new Error('Code exchange failed');
  const {data,error}=await auth.auth.getUser();if(error||!data.user?.email_confirmed_at)throw new Error('Identity verification failed');
  const login=await withCloudStore((store:any)=>store.verifiedLogin(data.user));
  const jar=await cookies(),next=jar.get('chamgyeon_return_to')?.value||'/';
  const safeNext=next.startsWith('/')&&!next.startsWith('//')&&!next.includes('\\')?next:'/';
  const response=NextResponse.redirect(`${origin}${safeNext}`);
  response.cookies.set('chamgyeon_session',login.token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:12*3600});
  response.cookies.delete('chamgyeon_return_to');
  await auth.auth.signOut({scope:'local'});
  return response;
 }catch{return NextResponse.redirect(`${origin}/?auth_error=callback`);}
}
