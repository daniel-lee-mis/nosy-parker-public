// One-time source edit helper. Source literals, never student content, become translation calls.
import ts from 'typescript';
import {readFileSync,writeFileSync} from 'node:fs';
const keys=new Set(),ko=s=>/[가-힣]/.test(s),quote=JSON.stringify;
for(const name of ['workspace','enrollment','moderation','privacy/page']){
 const path=`app/${name}.tsx`;let source=readFileSync(path,'utf8');if(source.includes('import {useI18n,'))throw Error('UI was already localized; do not rerun this one-time helper');
 if(name==='workspace')source=source.replace(/^const shortDate = .*\r?\n/m,'');
 if(name==='privacy/page')source="'use client';\n"+source.replace(/^export const metadata=.*\r?\n/m,'');
 const file=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),edits=[];
 const edit=(node,text)=>edits.push([node.getStart(file),node.end,text]);
 const uiAncestor=node=>{for(let p=node.parent;p;p=p.parent)if(ts.isJsxExpression(p))return true;return false;};
 const excluded=node=>{for(let p=node.parent;p&&!ts.isJsxExpression(p);p=p.parent)if(ts.isCallExpression(p)&&/randomExample|setTag|chooseTag/.test(p.expression.getText(file)))return true;return false;};
 function walk(node){
  if(ts.isFunctionDeclaration(node)&&node.name&&/^[A-Z]/.test(node.name.text)&&node.body)edits.push([node.body.getStart(file)+1,node.body.getStart(file)+1,' const {t,language,date:shortDate}=useI18n();']);
  if(ts.isJsxText(node)&&ko(node.text)){const text=node.text.trim();keys.add(text);edit(node,`${/^\s/.test(node.text)?' ':''}{t(${quote(text)})}${/\s$/.test(node.text)?' ':''}`);return;}
  if(ts.isJsxAttribute(node)&&node.initializer&&ts.isStringLiteral(node.initializer)&&ko(node.initializer.text)&&['title','placeholder','aria-label','label','button'].includes(node.name.getText(file))){keys.add(node.initializer.text);edit(node.initializer,`{t(${quote(node.initializer.text)})}`);return;}
  if(ts.isTemplateExpression(node)&&uiAncestor(node)&&ko(node.getText(file))){let key=node.head.text;const params=[];node.templateSpans.forEach((span,i)=>{key+=`{${i}}`+span.literal.text;let exp=span.expression.getText(file);exp=exp.replace(/'([^'\n]*[가-힣][^'\n]*)'/g,(_,text)=>{keys.add(text);return`t(${quote(text)})`;});params.push(`${i}:${exp}`);});if(ko(key)){keys.add(key);edit(node,`t(${quote(key)},{${params.join(',')}})`);return;}}
  if(ts.isStringLiteral(node)&&ko(node.text)&&uiAncestor(node)&&!excluded(node)&&!ts.isJsxAttribute(node.parent)){keys.add(node.text);edit(node,`t(${quote(node.text)})`);return;}
  ts.forEachChild(node,walk);
 }
 walk(file);for(const [start,end,text] of edits.sort((a,b)=>b[0]-a[0]))source=source.slice(0,start)+text+source.slice(end);
 source=source.replace(/('use client';\r?\n)/,"$1import {useI18n,LanguageSwitcher} from '"+(name==='privacy/page'?'../i18n':'./i18n')+"';\n");
 writeFileSync(path,source);
}
writeFileSync('artifacts/i18n-ui-keys.json',JSON.stringify([...keys],null,2));console.log(`Localized ${keys.size} source strings.`);
