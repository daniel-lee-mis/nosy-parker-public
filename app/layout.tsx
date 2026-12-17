import type { Metadata } from 'next';
import {cookies} from 'next/headers';
import {LanguageProvider,type Language} from './i18n';
import './globals.css';
import './dark.css';
import './refinements.css';
export const metadata: Metadata = { title: '프로참견러 | 아이디어가 자라는 작업실', description: '서로의 개인 프로젝트에 새로운 관점을 더하고, 피드백으로 생각을 발전시키는 작업실' };
export default async function Layout({ children }: { children: React.ReactNode }) {const saved=(await cookies()).get('nosy_language')?.value;const language:Language=saved==='en'||saved==='zh'?saved:'ko';return <html lang={language==='zh'?'zh-CN':language} data-theme="dark"><body><LanguageProvider initial={language} initialPreference={['ko','en','zh'].includes(saved||'')}>{children}</LanguageProvider></body></html>; }
