// Recipient identity comes from the project owner, never from a stored SMTP header.
export function feedbackMailPayload(rows,from){
 const to=rows[0]?.mail_to;
 if(!to||rows.some(r=>r.mail_to!==to||r.recipient_id!==rows[0].recipient_id||r.course_id!==rows[0].course_id))throw new Error('Mixed mail recipients');
 const saved=JSON.parse(rows[0].payload);
 const origin=new URL(process.env.APP_ORIGIN||saved.text.match(/피드백 보고 답변하기: (https?:\/\/\S+)/)?.[1]||'http://localhost:3112').origin;
 const lang=['en','zh'].includes(rows[0].mail_language)?rows[0].mail_language:'ko';
 if(lang!=='ko'){
  const tags=lang==='en'?{'아이디어 제안':'Idea suggestion','허점·질문':'Gaps / questions','기타':'Other'}:{'아이디어 제안':'创意建议','허점·질문':'漏洞／提问','기타':'其他'};
  return{from,to,subject:lang==='en'?`[Nosy Parker] ${rows.length} new feedback comment(s)`:`[Nosy Parker] 收到 ${rows.length} 条新反馈`,text:rows.map(r=>{
   const link=`${origin}/?course=${encodeURIComponent(r.course_id)}&project=${encodeURIComponent(r.mail_project_id)}&version=${r.mail_version}#feedback-${r.feedback_id}`,settings=`${origin}/?course=${encodeURIComponent(r.course_id)}&view=settings`;
   return lang==='en'?`Project: ${r.mail_title} · v${r.mail_version}\nAnonymous nickname: ${r.mail_nickname}\nType: ${tags[r.mail_tag]||r.mail_tag}\n\n${r.mail_content}\n\nRead feedback and reply: ${link}\n\nOnly the anonymous nickname is shown. Personal information written in the comment itself may still appear. Replies to this email are not posted to the site. Content reflects the time of sending; check the site for updates.\nNotification settings: ${settings}`:`项目：${r.mail_title} · v${r.mail_version}\n匿名昵称：${r.mail_nickname}\n类型：${tags[r.mail_tag]||r.mail_tag}\n\n${r.mail_content}\n\n查看反馈并回复：${link}\n\n邮件仅显示匿名昵称，但评论中自行填写的个人信息仍可能显示。回复此邮件不会发布到网站。正文为发送时的内容，最新情况请在网站查看。\n通知设置：${settings}`;
  }).join('\n\n──────────\n\n')};
 }
 return{from,to,subject:`[프로참견러] 새 피드백 ${rows.length}개가 도착했어요`,text:rows.map(r=>{
  const link=`${origin}/?course=${encodeURIComponent(r.course_id)}&project=${encodeURIComponent(r.mail_project_id)}&version=${r.mail_version}#feedback-${r.feedback_id}`;
  return`프로젝트: ${r.mail_title} · v${r.mail_version}\n익명 닉네임: ${r.mail_nickname}\n종류: ${r.mail_tag}\n\n${r.mail_content}\n\n피드백 보고 답변하기: ${link}\n\n이 메일에는 익명 닉네임만 표시됩니다. 본문에 직접 적은 개인정보는 포함될 수 있습니다.\n이 메일에 회신한 내용은 사이트에 등록되지 않습니다.\n발송 시점의 내용이며 최신 내용은 사이트에서 확인해 주세요.\n알림 설정: ${origin}/?course=${encodeURIComponent(r.course_id)}&view=settings`;
 }).join('\n\n──────────\n\n')};
}

export const PROJECT_REGISTRATION_REMINDER_MAIL='project-registration-reminder';

const registrationReminder={
 ko:{subject:'[프로참견러] 개인 프로젝트 등록 안내',
  text:'안녕하세요. 수업에서 다룰 개인 프로젝트를 프로참견러에 등록해 주세요. 내 프로젝트에서 새 프로젝트를 등록하면 동료들에게 피드백을 받을 수 있습니다. 등록에 도움이 필요하면 이 메일에 회신해 주세요.'},
 en:{subject:'[Nosy Parker] Register your individual project',
  text:'Please register your individual class project on Nosy Parker. Open My Projects and add a project to start receiving feedback from classmates. If you need help registering, please reply to this email.'},
 zh:{subject:'[Nosy Parker] 请登记个人项目',
  text:'请在 Nosy Parker 登记你的课程个人项目。打开“我的项目”并添加项目，就可以收到同学的反馈。如需登记帮助，请回复此邮件。'},
};

export function projectRegistrationReminderPayload({from,to,replyTo,language,origin,courseId}){
 const template=registrationReminder[language==='en'||language==='zh'?language:'ko'];
 const link=new URL('/',origin);
 link.searchParams.set('course',courseId);
 link.searchParams.set('view','mine');
 return {from,to,replyTo,subject:template.subject,text:`${template.text}\n\n${link}`};
}

export function safeMailMessage(payload,from){
 const single=value=>typeof value==='string'&&/^[^\s@,;<>"\r\n]+@[^\s@,;<>"\r\n]+\.[^\s@,;<>"\r\n]+$/.test(value);
 if(!single(payload?.to)||!single(from)||typeof payload.text!=='string'||typeof payload.subject!=='string'||/[\r\n]/.test(payload.subject)){
  const error=new Error('Invalid single-recipient mail');error.deliveryState='failed';error.safeMessage='메일 주소 또는 형식 확인 필요';throw error;
 }
 // Deliberately exclude cc/bcc, arbitrary envelopes, headers, attachments and HTML.
 return{from,to:payload.to,...(single(payload.replyTo)?{replyTo:payload.replyTo}:{}),subject:payload.subject.slice(0,240),text:payload.text,
  envelope:{from,to:[payload.to]},disableFileAccess:true,disableUrlAccess:true};
}
