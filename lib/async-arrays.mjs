export const asyncMap=(items,fn)=>Promise.all(items.map(fn));
export async function asyncFilter(items,fn){const results=await Promise.all(items.map(fn));return items.filter((_,i)=>results[i]);}
export async function asyncSome(items,fn){for(let i=0;i<items.length;i++)if(await fn(items[i],i,items))return true;return false;}
export async function asyncForEach(items,fn){for(let i=0;i<items.length;i++)await fn(items[i],i,items);}
