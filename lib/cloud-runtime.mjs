import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
import {createRemoteStore} from './cloud-domain/store.mjs';
import {migrateStudentNumberCorrectionReason} from './cloud-domain/student-number-corrections.mjs';
import {studentSnapshot} from './cloud-snapshot.mjs';
import {postgresDriver} from './postgres-driver.mjs';
import {HELPFULNESS_DDL} from './community.mjs';
import {AppError,ADMIN_EMAIL,ROLES,TAGS,REVIEWS} from './store.mjs';
import {OFFICIAL_ROSTER_DDL,OFFICIAL_ROSTER_MIGRATION} from './official-roster.mjs';
import {PROJECT_VERSION_LINK_COLUMNS,PROJECT_VERSION_LINKS_MIGRATION} from './project-migration.mjs';
import {COURSE_SCHEDULE_COLUMNS,COURSE_SCHEDULE_MIGRATION} from './course-schedule.mjs';
import {CORRECTION_DDL,CORRECTION_PENDING_INDEX,CORRECTION_HISTORY_INDEX,CORRECTION_APPROVAL_INDEX,STUDENT_NUMBER_CORRECTION_MIGRATION} from './student-number-corrections.mjs';
const key=Symbol.for('pro-chamgyeon.postgres');
const hash=s=>createHash('sha256').update(s).digest('hex');
export const isCloud=()=>process.env.APP_MODE==='cloud'||process.env.VERCEL==='1';
export function cloudConfigured(){return Boolean(process.env.ADMIN_EMAIL?.trim()&&process.env.PGHOST&&process.env.PGPASSWORD&&process.env.PGUSER&&process.env.SUPABASE_URL&&process.env.SUPABASE_PUBLISHABLE_KEY&&process.env.APP_ORIGIN);}
function context(){
 if(!globalThis[key]){
  if(!cloudConfigured())throw new AppError('운영 환경 연결을 준비 중입니다. 담당 교수에게 문의해 주세요.',503);
  pg.types.setTypeParser(20,value=>Number(value));
  const pool=new pg.Pool({host:process.env.PGHOST,port:Number(process.env.PGPORT||6543),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE||'postgres',ssl:process.env.PGSSL_CA?{ca:process.env.PGSSL_CA,rejectUnauthorized:true}:{rejectUnauthorized:true},max:6,idleTimeoutMillis:10000,connectionTimeoutMillis:10000});
  globalThis[key]={pool,ready:null};
 }
 return globalThis[key];
}
export async function migrateCloudProjects(client){
   await client.query("DO $$ DECLARE r record; BEGIN FOR r IN SELECT conname FROM pg_constraint WHERE conrelid='projects'::regclass AND contype='u' AND pg_get_constraintdef(oid)='UNIQUE (course_id, owner_id)' LOOP EXECUTE format('ALTER TABLE projects DROP CONSTRAINT %I',r.conname); END LOOP; END $$");
   await client.query('CREATE INDEX IF NOT EXISTS projects_owner ON projects(course_id,owner_id,updated_at)');
   await client.query("INSERT INTO schema_migrations VALUES('20261119-multiple-projects',$1) ON CONFLICT DO NOTHING",[Date.now()]);
}
async function protectPrivateTable(client,table,policy){
 await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
 await client.query(`REVOKE ALL ON ${table} FROM PUBLIC,anon,authenticated`);
 await client.query(`DO $$ BEGIN
   IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='course_app_backup_reader') THEN
     GRANT SELECT ON ${table} TO course_app_backup_reader;
     IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname=current_schema()
       AND tablename='${table}' AND policyname='${policy}') THEN
       CREATE POLICY ${policy} ON ${table} FOR SELECT TO course_app_backup_reader USING (true);
     END IF;
   END IF;
 END $$`);
}
export async function migrateCloudOfficialRoster(client){
 await client.query(OFFICIAL_ROSTER_DDL);
 await protectPrivateTable(client,'course_official_roster','official_roster_backup_read');
 await client.query('INSERT INTO schema_migrations VALUES($1,$2) ON CONFLICT DO NOTHING',[OFFICIAL_ROSTER_MIGRATION,Date.now()]);
}
export async function migrateCloudStudentNumberCorrections(client){
 for(const statement of [CORRECTION_DDL,CORRECTION_PENDING_INDEX,CORRECTION_HISTORY_INDEX,CORRECTION_APPROVAL_INDEX])await client.query(statement.replaceAll('INTEGER','BIGINT'));
 await protectPrivateTable(client,'student_number_corrections','student_number_corrections_backup_read');
 await client.query('INSERT INTO schema_migrations VALUES($1,$2) ON CONFLICT DO NOTHING',[STUDENT_NUMBER_CORRECTION_MIGRATION,Date.now()]);
}
export async function migrateCloudProjectVersionLinks(client){
 for(const column of PROJECT_VERSION_LINK_COLUMNS)await client.query(`ALTER TABLE versions ADD COLUMN IF NOT EXISTS ${column} TEXT NOT NULL DEFAULT ''`);
 await client.query('INSERT INTO schema_migrations VALUES($1,$2) ON CONFLICT DO NOTHING',[PROJECT_VERSION_LINKS_MIGRATION,Date.now()]);
}
export async function migrateCloudCourseSchedule(client){
 for(const column of COURSE_SCHEDULE_COLUMNS)await client.query(`ALTER TABLE courses ADD COLUMN IF NOT EXISTS ${column}`);
 await client.query('INSERT INTO schema_migrations VALUES($1,$2) ON CONFLICT DO NOTHING',[COURSE_SCHEDULE_MIGRATION,Date.now()]);
}
async function prepare(){
 const state=context();
 if(!state.ready)state.ready=(async()=>{
  const client=await state.pool.connect();
  try{
   const historyExists=async()=>(await client.query("SELECT to_regclass('course_workspace.schema_migrations') present")).rows[0].present;
   const migrated=async id=>(await client.query('SELECT 1 FROM course_workspace.schema_migrations WHERE id=$1',[id])).rowCount;
   if(await historyExists()&&await migrated(PROJECT_VERSION_LINKS_MIGRATION)&&await migrated(COURSE_SCHEDULE_MIGRATION))return;
   await client.query('BEGIN');
   await client.query("SELECT pg_advisory_xact_lock(hashtext('course_workspace_schema_v1'))");
   if(await historyExists()&&await migrated('20261126-project-reading')){
    await client.query('SET LOCAL search_path TO course_workspace,public');
    if(!await migrated('20261127-feedback-helpful')){
     await client.query(HELPFULNESS_DDL);
     await client.query('ALTER TABLE feedback_helpful ENABLE ROW LEVEL SECURITY;REVOKE ALL ON feedback_helpful FROM PUBLIC,anon,authenticated');
     await client.query("INSERT INTO schema_migrations VALUES('20261127-feedback-helpful',$1) ON CONFLICT DO NOTHING",[Date.now()]);
    }
    if(!await migrated(OFFICIAL_ROSTER_MIGRATION))await migrateCloudOfficialRoster(client);
    if(!await migrated(STUDENT_NUMBER_CORRECTION_MIGRATION))await migrateCloudStudentNumberCorrections(client);
    await migrateStudentNumberCorrectionReason(postgresDriver(client,{externalTransaction:true}));
    if(!await migrated(PROJECT_VERSION_LINKS_MIGRATION))await migrateCloudProjectVersionLinks(client);
    if(!await migrated(COURSE_SCHEDULE_MIGRATION))await migrateCloudCourseSchedule(client);
    await client.query('COMMIT');
    return;
   }
   await client.query('CREATE SCHEMA IF NOT EXISTS course_workspace;SET search_path TO course_workspace,public');
   await createRemoteStore(postgresDriver(client,{externalTransaction:true}),{initialize:true,seed:false});
   await client.query("ALTER TABLE profiles ADD COLUMN IF NOT EXISTS mail_default BIGINT NOT NULL DEFAULT 1;ALTER TABLE profiles ADD COLUMN IF NOT EXISTS language TEXT NOT NULL DEFAULT 'ko'");
   await migrateCloudProjects(client);
   await client.query('REVOKE ALL ON SCHEMA course_workspace FROM PUBLIC,anon,authenticated');
   await client.query("DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='course_workspace' LOOP EXECUTE format('ALTER TABLE course_workspace.%I ENABLE ROW LEVEL SECURITY',t.tablename); EXECUTE format('REVOKE ALL ON course_workspace.%I FROM PUBLIC,anon,authenticated',t.tablename); END LOOP; END $$");
   await migrateCloudOfficialRoster(client);
   await migrateCloudStudentNumberCorrections(client);
   await migrateCloudProjectVersionLinks(client);
   if(process.env.MAIL_TRANSPORT==='smtp'&&process.env.APP_ORIGIN){
    const cron=await client.query("SELECT to_regclass('cron.job') present");
    if(cron.rows[0].present&&(await client.query("SELECT 1 FROM cron.job WHERE jobname='course-workspace-mail'")).rowCount)
     await client.query("SELECT cron.schedule('course-workspace-mail','* * * * *',$1)",[mailScheduleCommand(new URL(process.env.APP_ORIGIN).origin)]);
   }
   await client.query("INSERT INTO schema_migrations VALUES('20261126-project-reading',$1),('20261127-feedback-helpful',$1) ON CONFLICT DO NOTHING",[Date.now()]);
   await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
 })().catch(error=>{state.ready=null;throw error;});
 await state.ready;
}
// Keep expected join rejections inside the request transaction so the
// already-recorded attempt commits. Unexpected failures still roll back.
export async function attemptCourseJoin(store,user,code){
 try{return {result:await store.join(user,code)};}
 catch(error){if(error instanceof AppError)return {error};throw error;}
}

export async function withCloudStore(fn){
 await prepare();const client=await context().pool.connect();
 try{
  await client.query('BEGIN');
  await client.query('SET LOCAL search_path TO course_workspace,public');
  const driver=postgresDriver(client,{externalTransaction:true}),core=await createRemoteStore(driver,{initialize:false,seed:false});
  const store=Object.assign({},core);
  store.login=async()=>{throw new AppError('체험 계정 로그인은 운영 사이트에서 사용할 수 없습니다.',403);};
  store.mutate=async(user,...args)=>{await driver.setActor(user.id);return core.mutate(user,...args);};
  store.createCourse=async(user,...args)=>{await driver.setActor(user.id);return core.createCourse(user,...args);};
  store.replaceOfficialRoster=async(user,...args)=>{await driver.setActor(user.id);return core.replaceOfficialRoster(user,...args);};
  store.requestStudentNumberCorrection=async(user,...args)=>{await driver.setActor(user.id);return core.requestStudentNumberCorrection(user,...args);};
  store.reviewStudentNumberCorrection=async(user,body)=>{
   await driver.setActor(user.id);await core.admin(user,body.courseId);
   const request=await core.one('SELECT user_id FROM student_number_corrections WHERE id=? AND course_id=?',body.correctionId,body.courseId);
   if(request)await driver.setActor(request.user_id);
   return core.reviewStudentNumberCorrection(user,body);
  };
  store.reserveMail=async(...args)=>{await driver.setActor('mail-budget');return core.reserveMail(...args);};
  store.claimNotification=async(id)=>{await driver.setActor(`mail:${id}`);return core.claimNotification(id);};
  store.claimDigest=async(recipient,course,...args)=>{await driver.setActor(`digest:${recipient}:${course}`);return core.claimDigest(recipient,course,...args);};
  store.verifiedLogin=async identity=>{
   if(!identity?.id||!identity?.email||!identity.email_confirmed_at)throw new AppError('확인된 Google 계정으로 로그인해 주세요.',403);
   const email=identity.email.toLowerCase(),role=email===ADMIN_EMAIL.toLowerCase()?'admin':'student';
   await core.run('INSERT INTO profiles(id,email,role) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET email=EXCLUDED.email,role=EXCLUDED.role',identity.id,email,role);
   const token=randomBytes(32).toString('hex'),csrf=randomBytes(24).toString('hex');
   await core.run('DELETE FROM sessions WHERE expires_at<?',Date.now());
   await core.run('INSERT INTO sessions(token_hash,user_id,csrf,expires_at) VALUES(?,?,?,?)',hash(token),identity.id,csrf,Date.now()+12*3600000);
   return{token};
  };
  store.snapshot=async(user,courseId,projectId,version,history,includeAdminDetails)=>{
   if(user?.role==='student')return studentSnapshot(client,user,courseId,projectId,version,history);
   if(!user)return{localMode:false,accounts:[],roles:ROLES,tags:TAGS,reviews:REVIEWS,authReady:true,mailMode:process.env.MAIL_TRANSPORT||'preview'};
   const courses=await core.all('SELECT c.id,c.name,c.term FROM courses c JOIN memberships m ON m.course_id=c.id WHERE m.user_id=? AND m.active=1 ORDER BY c.name',user.id);
   if(!courses.length){const p=await core.one('SELECT student_number,mail_default FROM profiles WHERE id=?',user.id);return{localMode:false,accounts:[],roles:ROLES,tags:TAGS,reviews:REVIEWS,authReady:true,needsOnboarding:user.role==='student'&&!p.student_number,needsCourse:true,me:{nickname:user.role==='admin'?'담당 교수':'새로운 학우',role:user.role,mailEnabled:Boolean(p.mail_default),studentNumber:p.student_number,email:user.email,localKey:user.id,csrf:user.csrf},courses:[]};}
   const result=await core.snapshot(user,courseId,projectId,version,history,includeAdminDetails);return{...result,localMode:false,accounts:[],authReady:true,mailMode:process.env.MAIL_TRANSPORT||'preview'};
  };
  store.saveLanguage=async(user,...args)=>{await driver.setActor(user.id);return core.saveLanguage(user,...args);};
  store.saveStudentNumber=async(user,body)=>{
   await driver.setActor(user.id);
   const first=typeof body.mailEnabled==='boolean'&&await core.one('SELECT 1 FROM profiles WHERE id=? AND student_number IS NULL',user.id);
   const result=await core.saveStudentNumber(user,body);
   if(first)await core.run('UPDATE profiles SET mail_default=? WHERE id=?',+body.mailEnabled,user.id);
   return result;
  };
  store.join=async(user,code)=>{await driver.setActor(user.id);await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`join:${String(code).trim().toUpperCase()}`]);const result=await core.join(user,code),profile=await core.one('SELECT mail_default FROM profiles WHERE id=?',user.id);await core.run('UPDATE memberships SET mail_enabled=? WHERE user_id=? AND course_id=? AND consent_at IS NULL',profile.mail_default,user.id,result.courseId);return result;};
  const result=await fn(store);await client.query('COMMIT');return result;
 }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}

export function mailScheduleCommand(origin){
 return `DO $job$ BEGIN IF coalesce((SELECT next_at FROM course_workspace.mail_policy_state WHERE id='sender'),0)<=(extract(epoch from now())*1000)::bigint AND EXISTS(SELECT 1 FROM course_workspace.notifications WHERE status='pending' AND attempts<4 AND due_at<=(extract(epoch from now())*1000)::bigint) THEN PERFORM net.http_post(url:='${origin}/api/jobs/mail',headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='course-workspace-mail-job' LIMIT 1)),body:='{}'::jsonb,timeout_milliseconds:=55000); END IF; END $job$;`;
}

export async function configureMailSchedule(){
 if(!process.env.MAIL_JOB_SECRET||process.env.MAIL_TRANSPORT!=='smtp')throw new AppError('메일 설정을 먼저 완료해 주세요.',409);
 await prepare();const client=await context().pool.connect();let stage='extensions';
 try{
  await client.query('CREATE EXTENSION IF NOT EXISTS pg_cron');
  await client.query('CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions');
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext('course-workspace-mail-setup'))");
  stage='vault';
  const previous=await client.query('SELECT id FROM vault.secrets WHERE name=$1',['course-workspace-mail-job']);
  if(previous.rows.length)await client.query('SELECT vault.update_secret($1,$2,$3,$4)',[previous.rows[0].id,process.env.MAIL_JOB_SECRET,'course-workspace-mail-job','Course workspace scheduled mail authentication']);
  else await client.query('SELECT vault.create_secret($1,$2,$3)',[process.env.MAIL_JOB_SECRET,'course-workspace-mail-job','Course workspace scheduled mail authentication']);
  const origin=new URL(process.env.APP_ORIGIN).origin;
  if(!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin))throw new Error('Unexpected job origin');
  const command=mailScheduleCommand(origin);
  stage='schedule';
  await client.query("SELECT cron.schedule('course-workspace-mail','* * * * *',$1)",[command]);
  // Do not grant application/browser roles access to queued authorization headers.
  await client.query('REVOKE ALL ON SCHEMA net FROM PUBLIC,anon,authenticated');
  await client.query('REVOKE ALL ON ALL TABLES IN SCHEMA net FROM PUBLIC,anon,authenticated');
  await client.query('COMMIT');return{scheduled:true,checkIntervalMinutes:1,digestMinutes:1};
 }catch(e){e.mailStage=stage;await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
