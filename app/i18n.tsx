'use client';
import {createContext,useContext,useCallback,useMemo,useState,useEffect,type ReactNode} from 'react';
import {translate} from '../lib/translations.mjs';
export type Language='ko'|'en'|'zh';
const locales={ko:'ko-KR',en:'en-US',zh:'zh-CN'};
const Context=createContext<{language:Language;hasPreference:boolean;setLanguage:(l:Language)=>void;t:(s:string,p?:Record<string,any>)=>string;date:(n:number)=>string}|null>(null);
export function LanguageProvider({children,initial='ko',initialPreference=false}:{children:ReactNode;initial?:Language;initialPreference?:boolean}){
 const [language,set]=useState<Language>(initial);
 const [hasPreference,setPreference]=useState(initialPreference);
 useEffect(()=>{document.documentElement.lang=locales[language];document.title=location.pathname.startsWith('/privacy')?translate('프로참견러 개인정보 안내',language):language==='ko'?'프로참견러 | 아이디어가 자라는 작업실':language==='en'?'Nosy Parker | Where ideas grow':'Nosy Parker | 让创意成长';},[language]);
 const setLanguage=useCallback((next:Language)=>{set(next);setPreference(true);document.documentElement.lang=locales[next];document.cookie=`nosy_language=${next}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol==='https:'?'; Secure':''}`;},[]);
 const value=useMemo(()=>({language,hasPreference,setLanguage,t:(s:string,p?:Record<string,any>)=>translate(s,language,p),date:(n:number)=>new Intl.DateTimeFormat(locales[language],{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'}).format(n)}),[language,hasPreference,setLanguage]);
 return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useI18n(){const value=useContext(Context);if(!value)throw Error('Language provider missing');return value;}
export function LanguageSwitcher({onChange}:{onChange?:(l:Language)=>void}){
 const {language,setLanguage}=useI18n();
 return <div className="language-switcher" role="group" aria-label="Language / 언어 / 语言">{([['ko','한국어'],['en','English'],['zh','中文']] as const).map(([code,label])=><button type="button" key={code} lang={locales[code]} aria-pressed={language===code} onClick={()=>{setLanguage(code);onChange?.(code);}}>{label}</button>)}</div>;
}
