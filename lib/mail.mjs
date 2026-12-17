import {AppError,MAIL_FROM} from './store.mjs';
import {safeMailMessage} from './mail-content.mjs';
const transportKey=Symbol.for('nosy-parker.smtp');

export async function transmit(payload,id){
 const mode=process.env.MAIL_TRANSPORT||'preview';
 const message=safeMailMessage(payload,MAIL_FROM);
 if(mode==='preview')return{status:'preview',providerId:null};
 if(mode!=='smtp'||process.env.MAIL_ENABLE_LIVE!=='true'||!process.env.SMTP_HOST||!process.env.SMTP_USER||!process.env.SMTP_PASSWORD){const e=new Error('SMTP not configured');e.deliveryState='failed';e.safeMessage='실제 발송 설정을 확인해 주세요.';throw e;}
 try{
  if(!globalThis[transportKey]){const{default:nodemailer}=await import('nodemailer');const port=Number(process.env.SMTP_PORT||465);
   globalThis[transportKey]=nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:port!==465,pool:true,maxConnections:4,maxMessages:50,maxRequeues:0,rateDelta:1000,rateLimit:4,auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD},connectionTimeout:5000,greetingTimeout:5000,socketTimeout:8000});
  }
  const messageDomain=URL.parse(process.env.APP_ORIGIN||'')?.hostname||'example.test';
  const result=await globalThis[transportKey].sendMail({...message,messageId:`<mail-${id}@${messageDomain}>`});
  if(result.accepted?.length!==1){const e=new Error('SMTP rejected recipient');e.responseCode=550;throw e;}
  return{status:'provider_accepted',providerId:result.messageId};
 }catch(error){
  error.deliveryState=Number(error.responseCode)>=400?'failed':'unknown';
  error.quotaExceeded=/daily|quota|sending limit|too many.{0,30}messages|5\.4\.5/i.test(error.response||'');
  error.safeMessage=Number(error.responseCode)>=400?`SMTP 거절 (${error.responseCode})`:'전송 결과 확인 필요: 네트워크 중단 또는 타임아웃';throw error;
 }
}

export async function sendClaimed(store,batch,{send=transmit,now=Date.now}={}){
 const reservation=await store.reserveMail(now());
 if(!reservation.allowed){await store.postponeMail(batch.ids,null,reservation.retryAt,'발송 예산 또는 제공자 대기 중 · 자동 재개',false,false,now());return{deferred:true};}
 let sent;
 try{sent=await send(batch.payload,batch.ids[0]);}
 catch(error){
  const code=Number(error.responseCode),attempts=batch.attempts||1;
  // A definite SMTP rejection is safe to retry. An uncertain transport failure is not.
  if(code>=400&&code<500&&attempts<4||error.quotaExceeded&&attempts<4){
   const wait=error.quotaExceeded?86400000:Math.min(3600000,60000*5**(attempts-1));
   await store.postponeMail(batch.ids,reservation.id,now()+wait,error.quotaExceeded?'Gmail 발송 제한 · 24시간 후 자동 재개':`SMTP 일시 거절 (${code}) · 자동 재시도 대기`,true,Boolean(error.quotaExceeded),now());return{deferred:true};
  }
  await store.completeMail(batch.ids,reservation.id,error.deliveryState||'unknown',null,error.safeMessage||'메일 발송 결과 확인 필요',now());return{failed:true};
 }
 // Once SMTP accepts, a DB failure must leave the lease in place; never resend blindly.
 await store.completeMail(batch.ids,reservation.id,sent.status,sent.providerId,null,now());
 return{sent:true,preview:sent.status==='preview'};
}
export async function deliver(store,id,options){
 const item=await store.claimNotification(id);
 if(!item)return{message:'이미 처리했거나 예약 대기 중인 알림입니다.'};
 if(item.blocked)throw new AppError('발송 중이거나 이전 발송 결과를 먼저 확인해야 합니다.',409);
 const result=await sendClaimed(store,{ids:[id],payload:item.payload,attempts:item.attempts+1},options);
 if(result.failed)throw new AppError('메일 전송을 완료하지 못했어요. 댓글은 저장되어 있습니다.',502);
 return{...result,message:result.deferred?'메일은 대기열에 보관하고 자동으로 다시 확인합니다.':result.preview?'메일 미리보기를 준비했어요. 외부 발송은 하지 않았어요.':'메일 서버가 요청을 수락했어요. 실제 수신 여부는 별도 확인이 필요해요.'};
}
export async function previewPending(store,feedbackId){
 for(const item of await store.all("SELECT id FROM notifications WHERE type='feedback' AND feedback_id=? AND status='pending'",feedbackId))try{await deliver(store,item.id);}catch{}
}
