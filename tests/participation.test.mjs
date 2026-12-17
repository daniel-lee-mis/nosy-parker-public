import test from 'node:test';
import assert from 'node:assert/strict';
import {participationTargets,summarizeRosterActivity} from '../lib/participation.mjs';

const student=(nickname,feedbackCount,projects,status='active')=>({nickname,status,feedbackCount,projects});

test('encouragement uses current student average including zero and preserves either reason',()=>{
 const project={id:'project'};
 const {activeCount,average,targets}=participationTargets([
  student('both',0,[]),
  student('feedback only',1,[project]),
  student('at average',2,[project]),
  student('project only',5,[]),
  student('suspended',100,[],'suspended'),
  student('withdrawn',100,[],'left')
 ]);
 assert.equal(activeCount,4);
 assert.equal(average,2);
 assert.deepEqual(targets.map(({nickname,missingProject,belowAverage})=>[nickname,missingProject,belowAverage]),[
  ['both',true,true],['feedback only',false,true],['project only',true,false]
 ]);
});

test('a zero average flags only missing projects and an empty roster has no average',()=>{
 assert.deepEqual(participationTargets([]),{activeCount:0,average:null,targets:[]});
 const {average,targets}=participationTargets([student('registered',0,[{id:'project'}]),student('unregistered',0,[])]);
 assert.equal(average,0);
 assert.deepEqual(targets.map(row=>[row.nickname,row.missingProject,row.belowAverage]),[['unregistered',true,false]]);
});

test('official average includes unlinked zeroes and inactive recorded feedback but targets only active accounts',()=>{
 const project={id:'project'};
 const rows=[
  student('below',0,[project]),
  student('at average',3,[project]),
  student('no project',4,[]),
  student('inactive',8,[],'suspended'),
 ];
 const {activeCount,average,targets}=participationTargets(rows,5);
 assert.equal(activeCount,3);
 assert.equal(average,3);
 assert.deepEqual(targets.map(({nickname,missingProject,belowAverage})=>[nickname,missingProject,belowAverage]),[
  ['below',false,true],['no project',true,false],
 ]);
 assert.deepEqual(participationTargets([],5),{activeCount:0,average:0,targets:[]});
 assert.deepEqual(participationTargets(rows,0),participationTargets(rows));
});

test('official activity distribution uses population deviation, central median and unlinked zeroes',()=>{
 const project={id:'project'};
 const matched=[student('active',6,[project,project,project]),student('inactive',2,[project],'left')];
 assert.deepEqual(summarizeRosterActivity(matched,4),{
  projects:{average:1,stdDev:Math.sqrt(1.5),min:0,max:3,median:0.5},
  feedback:{average:2,stdDev:Math.sqrt(6),min:0,max:6,median:1},
 });
 assert.equal(summarizeRosterActivity(matched,3).feedback.median,2);
 assert.deepEqual(summarizeRosterActivity([],4).projects,{average:0,stdDev:0,min:0,max:0,median:0});
 assert.equal(summarizeRosterActivity(matched,0),null);
});
