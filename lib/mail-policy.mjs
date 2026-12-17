import {randomUUID} from 'node:crypto';
export const MAIL_DAILY_LIMIT=400;
export const MAIL_WINDOW_MS=24*60*60*1000;

export function migrateMailPolicy(db){
 if(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get('20261117-class-mail-policy'))return;
 db.exec(`CREATE TABLE IF NOT EXISTS mail_attempts(id TEXT PRIMARY KEY,reserved_at INTEGER NOT NULL,status TEXT NOT NULL,updated_at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS mail_attempt_time ON mail_attempts(reserved_at);
 CREATE TABLE IF NOT EXISTS mail_policy_state(id TEXT PRIMARY KEY,next_at INTEGER NOT NULL DEFAULT 0);`);
 db.prepare("INSERT OR IGNORE INTO mail_policy_state VALUES('sender',0)").run();
 db.prepare("INSERT OR IGNORE INTO mail_attempts(id,reserved_at,status,updated_at) SELECT 'legacy:'||coalesce(provider_id,id),max(updated_at),'accepted',max(updated_at) FROM notifications WHERE status IN ('provider_accepted','unknown','processing') GROUP BY coalesce(provider_id,id)").run();
 db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run('20261117-class-mail-policy',Date.now());
}

export function createMailPolicy({one,run,transaction,check}){
 function mailQuota(now=Date.now()){
  const usage=one("SELECT count(*) used,min(reserved_at) oldest FROM mail_attempts WHERE reserved_at>? AND status<>'preview'",now-MAIL_WINDOW_MS);
  const paused=one("SELECT next_at FROM mail_policy_state WHERE id='sender'")?.next_at||0;
  return{limit:MAIL_DAILY_LIMIT,used:usage.used,remaining:Math.max(0,MAIL_DAILY_LIMIT-usage.used),nextAt:Math.max(paused,usage.used>=MAIL_DAILY_LIMIT?usage.oldest+MAIL_WINDOW_MS+1000:0)};
 }
 function reserveMail(now=Date.now()){
  return transaction(()=>{
   const quota=mailQuota(now);if(quota.nextAt>now)return{allowed:false,retryAt:quota.nextAt};
   const id=randomUUID();run("INSERT INTO mail_attempts VALUES(?,?,'reserved',?)",id,now,now);
   return{allowed:true,id};
  });
 }
 function completeMail(ids,reservation,status,providerId=null,error=null,now=Date.now()){
  check(['preview','provider_accepted','failed','unknown'].includes(status),'메일 상태 오류');
  return transaction(()=>{
   run(`UPDATE notifications SET status=?,provider_id=?,last_error=?,updated_at=? WHERE status='processing' AND id IN (${ids.map(()=>'?').join(',')})`,status,providerId,error,now,...ids);
   if(reservation)run('UPDATE mail_attempts SET status=?,updated_at=? WHERE id=?',status,now,reservation);
  });
 }
 function postponeMail(ids,reservation,retryAt,error,attempted=false,pauseSender=false,now=Date.now()){
  return transaction(()=>{
   run(`UPDATE notifications SET status='pending',due_at=?,last_error=?,updated_at=?,first_attempt_at=CASE WHEN attempts<=1 AND ?=0 THEN NULL ELSE first_attempt_at END,attempts=CASE WHEN ?=0 AND attempts>0 THEN attempts-1 ELSE attempts END WHERE status='processing' AND id IN (${ids.map(()=>'?').join(',')})`,retryAt,error,now,+attempted,+attempted,...ids);
   if(reservation)run("UPDATE mail_attempts SET status='rejected',updated_at=? WHERE id=?",now,reservation);
   if(pauseSender)run("UPDATE mail_policy_state SET next_at=CASE WHEN next_at>? THEN next_at ELSE ? END WHERE id='sender'",retryAt,retryAt);
  });
 }
 return{mailQuota,reserveMail,completeMail,postponeMail};
}
