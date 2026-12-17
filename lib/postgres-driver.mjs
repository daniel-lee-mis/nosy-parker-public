// Only server-authenticated code can access this private schema.
function normalize(value){if(typeof value==='bigint')return Number(value);if(Array.isArray(value))return value.map(normalize);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,normalize(v)]));return value;}
export function postgresDriver(client,{externalTransaction=false}={}){
 let actor=null;
 function translate(sql){
  let q=sql.replace(/PRAGMA\s+[^;]+;?/gi,'').replace(/\bINTEGER\b/gi,'BIGINT').replace(/BEGIN IMMEDIATE/gi,'BEGIN');
  if(/INSERT OR IGNORE INTO/i.test(q))q=q.replace(/INSERT OR IGNORE INTO/i,'INSERT INTO')+' ON CONFLICT DO NOTHING';
  if(/INSERT OR REPLACE INTO rate_limits/i.test(q))q=q.replace(/INSERT OR REPLACE INTO/i,'INSERT INTO')+' ON CONFLICT(bucket) DO UPDATE SET start_at=EXCLUDED.start_at,count=EXCLUDED.count';
  q=q.replace(/\bstudentNumber\b/g,'"studentNumber"');
  let i=0;return q.replace(/\?/g,()=>`$${++i}`);
 }
 async function query(sql,args=[]){
  const table=/^PRAGMA table_info\((\w+)\)/i.exec(sql.trim());
  const result=table?await client.query('SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1',[table[1]]):await client.query(translate(sql),args);
  return {rows:normalize(result.rows||[]),changes:result.rowCount??result.affectedRows??0};
 }
 return {setActor:async id=>{actor=id;if(externalTransaction)await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`chamgyeon:${actor}`]);},exec:async sql=>{const q=translate(sql).trim();if(externalTransaction&&/^(BEGIN|COMMIT|ROLLBACK)$/i.test(q))return;if(q){const result=await(client.exec?client.exec(q):client.query(q));if(actor&&/^BEGIN$/i.test(q))await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`chamgyeon:${actor}`]);return result;}},prepare:sql=>({get:async(...args)=>(await query(sql,args)).rows[0],all:async(...args)=>(await query(sql,args)).rows,run:async(...args)=>({changes:(await query(sql,args)).changes})}),close:async()=>{}};
}
