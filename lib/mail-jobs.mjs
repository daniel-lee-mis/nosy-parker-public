import {withCloudStore,isCloud} from './cloud-runtime.mjs';
import {getStore} from './runtime.mjs';
import {deliver,sendClaimed} from './mail.mjs';
const methods=['claimNotification','finishNotification','digestRecipients','claimDigest','reserveMail','mailQuota','completeMail','postponeMail','one','all','run'];
export function mailStore(){if(!isCloud())return getStore();return Object.fromEntries(methods.map(name=>[name,(...args)=>withCloudStore(s=>s[name](...args))]));}
export async function deliverNotification(id){return deliver(mailStore(),id);}
export async function processMailJobs(store,{send,now=Date.now,budgetMs=43000,concurrency=4}={}){
 const began=now(),result={sent:0,failed:0,deferred:0,groups:0};
 const quota=await store.mailQuota(now());
 if(quota.nextAt>now()){await store.run("UPDATE mail_policy_state SET next_at=CASE WHEN next_at>? THEN next_at ELSE ? END WHERE id='sender'",quota.nextAt,quota.nextAt);return{...result,deferred:1};}
 const urgent=await store.all("SELECT id FROM notifications WHERE status='pending' AND type<>'feedback' AND attempts<4 AND due_at<=? ORDER BY due_at,created_at LIMIT 10",now());
 const recipients=await store.digestRecipients(now());
 const queue=[...urgent.map(n=>({id:n.id})),...recipients.map(r=>({recipient:r.recipient_id,course:r.course_id}))];
 let cursor=0;
 await Promise.all(Array.from({length:Math.min(concurrency,queue.length)},async()=>{
  while(cursor<queue.length&&now()-began<budgetMs){
   const item=queue[cursor++];
   try{
    let outcome;
    if(item.id)outcome=await deliver(store,item.id,{send,now});
    else{const batch=await store.claimDigest(item.recipient,item.course,now());if(!batch)continue;result.groups++;outcome=await sendClaimed(store,batch,{send,now});}
    if(outcome.sent)result.sent++;if(outcome.failed)result.failed++;if(outcome.deferred)result.deferred++;
   }catch{result.failed++;}
  }
 }));
 return result;
}
export async function runMailJobs(){return processMailJobs(mailStore());}
