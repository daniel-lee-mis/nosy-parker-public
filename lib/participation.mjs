/**
 * @template {{status:string,feedbackCount:number,projects:unknown[]}} T
 * @param {T[]} rows
 * @param {number} [rosterCount]
 */
export function participationTargets(rows,rosterCount=0){
 const enrolled=rows.filter(row=>row.status==='active');
 const activeCount=enrolled.length;
 const populationSize=rosterCount>0?rosterCount:activeCount;
 const recorded=rosterCount>0?rows:enrolled;
 const totalFeedback=recorded.reduce((sum,row)=>sum+row.feedbackCount,0);
 const targets=enrolled.map(row=>({
  ...row,
  missingProject:row.projects.length===0,
  belowAverage:row.feedbackCount*populationSize<totalFeedback
 })).filter(row=>row.missingProject||row.belowAverage);
 return {activeCount,average:populationSize?totalFeedback/populationSize:null,targets};
}

/** @param {number[]} counts @param {number} rosterCount */
function summarizeCounts(counts,rosterCount){
 const unlinked=Array.from({length:rosterCount-counts.length},()=>0);
 const sorted=[...unlinked,...counts].sort((a,b)=>a-b);
 const size=sorted.length;
 const average=sorted.reduce((sum,count)=>sum+count,0)/size;
 const variance=sorted.reduce((sum,count)=>sum+(count-average)**2,0)/size;
 const middle=Math.floor(size/2);
 const median=size%2===0?(sorted[middle-1]+sorted[middle])/2:sorted[middle];
 return {average,stdDev:Math.sqrt(variance),min:sorted[0],max:sorted[size-1],median};
}

/**
 * @param {({feedbackCount:number} & ({projects:unknown[]}|{projectCount:number}))[]} rows Roster activity counts.
 * @param {number} rosterCount Total official enrollment, including students without a linked account.
 */
export function summarizeRosterActivity(rows,rosterCount){
 if(!(rosterCount>0))return null;
 return {
  projects:summarizeCounts(rows.map(row=>'projectCount' in row?row.projectCount:row.projects.length),rosterCount),
  feedback:summarizeCounts(rows.map(row=>row.feedbackCount),rosterCount),
 };
}
