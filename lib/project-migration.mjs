export const PROJECTS_MIGRATION='20261119-multiple-projects';
export const PROJECT_VERSION_LINKS_MIGRATION='20261203-project-version-links';
export const PROJECT_VERSION_LINK_COLUMNS=['mvp_url','github_url'];

export function migrateLocalProjectVersionLinks(db){
 if(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get(PROJECT_VERSION_LINKS_MIGRATION))return;
 db.exec('BEGIN IMMEDIATE');
 try{
  const existing=new Set(db.prepare('PRAGMA table_info(versions)').all().map(column=>column.name));
  for(const column of PROJECT_VERSION_LINK_COLUMNS){
   if(!existing.has(column))db.exec(`ALTER TABLE versions ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
  db.prepare('INSERT OR IGNORE INTO schema_migrations VALUES(?,?)').run(PROJECT_VERSION_LINKS_MIGRATION,Date.now());
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
}

export function migrateLocalProjects(db){
 migrateLocalProjectOwnership(db);
 migrateLocalProjectVersionLinks(db);
}

// SQLite cannot DROP a UNIQUE table constraint. Copy rows while keeping all IDs.
// PostgreSQL removes only that constraint in cloud-runtime.mjs instead.
function migrateLocalProjectOwnership(db){
 if(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get(PROJECTS_MIGRATION))return;
 const indexes=db.prepare('PRAGMA index_list(projects)').all();
 const unique=indexes.some(i=>i.unique&&db.prepare(`PRAGMA index_info("${i.name.replaceAll('"','""')}")`).all().map(c=>c.name).join(',')==='course_id,owner_id');
 if(unique){
  const schema=db.prepare("SELECT sql FROM sqlite_schema WHERE type='table' AND name='projects'").get().sql;
  const replacement=schema.replace(/^CREATE TABLE(?: IF NOT EXISTS)?\s+(?:"projects"|projects)/i,'CREATE TABLE projects_multi').replace(/,\s*UNIQUE\s*\(\s*course_id\s*,\s*owner_id\s*\)/i,'');
  if(replacement===schema||/UNIQUE\s*\(\s*course_id\s*,\s*owner_id\s*\)/i.test(replacement))throw Error('Unexpected projects schema');
  const related=db.prepare("SELECT sql FROM sqlite_schema WHERE tbl_name='projects' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
  db.exec('PRAGMA foreign_keys=OFF;BEGIN IMMEDIATE');
  try{
   db.exec(`${replacement};
   INSERT INTO projects_multi SELECT * FROM projects;
   DROP TABLE projects;
   ALTER TABLE projects_multi RENAME TO projects;
   ${related.map(r=>r.sql+';').join('\n')}
   CREATE INDEX IF NOT EXISTS projects_course ON projects(course_id,archived,hidden,updated_at);`);
   if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Project migration foreign key validation failed');
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error;}finally{db.exec('PRAGMA foreign_keys=ON');}
 }
 db.exec('CREATE INDEX IF NOT EXISTS projects_owner ON projects(course_id,owner_id,updated_at)');
 if(!db.prepare('PRAGMA table_info(profiles)').all().some(c=>c.name==='language'))db.exec("ALTER TABLE profiles ADD COLUMN language TEXT NOT NULL DEFAULT 'ko'");
 db.prepare('INSERT INTO schema_migrations VALUES(?,?)').run(PROJECTS_MIGRATION,Date.now());
}
