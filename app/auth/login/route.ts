import {NextRequest,NextResponse} from 'next/server';
import {cookies} from 'next/headers';
import {authClient} from '../../../lib/auth-server';
import {cloudConfigured,isCloud} from '../../../lib/cloud-runtime.mjs';
export const runtime='nodejs';
export async function GET(request:NextRequest){
 if(!isCloud()||!cloudConfigured())return NextResponse.json({error:'Google 로그인 연결을 준비 중입니다.'},{status:503});
 const origin=process.env.APP_ORIGIN!;
 const next=request.nextUrl.searchParams.get('next')||'/';
 const safeNext=next.startsWith('/')&&!next.startsWith('//')&&!next.includes('\\')?next:'/';
 (await cookies()).set('chamgyeon_return_to',safeNext,{httpOnly:true,secure:origin.startsWith('https:'),sameSite:'lax',path:'/',maxAge:600});
 const auth=await authClient();
 const {data,error}=await auth.auth.signInWithOAuth({provider:'google',options:{redirectTo:`${origin}/auth/callback`,queryParams:{prompt:'select_account'}}});
 if(error||!data.url)return NextResponse.redirect(`${origin}/?auth_error=login`);
 return NextResponse.redirect(data.url);
}
