// Same 25 situations × four angles in each category, adapted into English and Chinese.
const contexts=[
['Dorm laundry alerts','宿舍洗衣机提醒','a start/finish QR button','开始／结束使用二维码按钮','laundry left inside after a cycle','洗完后衣物未及时取出'],
['30-minute study meetups','课间三十分钟学习小组','two available times and one study goal','两个可选时间和一条学习目标','a last-minute cancellation','开始前临时取消'],
['Campus cafeteria queues','食堂排队信息','a queue count in groups of five with a timestamp','以五人为单位的人数和确认时间','a ten-minute-old queue estimate','排队信息已过时十分钟'],
['Finding empty classrooms','寻找空教室','the official timetable plus an on-site check','官方课表和现场确认信息','an unlisted makeup class','临时补课未列入课表'],
['Group project scheduling','小组作业时间协调','three candidate times and required attendees','三个候选时间和必到成员','a member unavailable at every proposed time','某位成员在所有候选时间都无法参加'],
['Library seat breaks','图书馆暂离座位提醒','an expected return time','预计返回时间','a dead phone battery preventing check-in','手机没电而无法确认返回'],
['Used textbook exchanges','二手教材交易','edition, annotation level and meeting time','教材版本、笔记情况和交易时间','two editions with the same course title','课程相同但教材版本不同'],
['Recipes for leftover ingredients','剩余食材菜谱','three ingredients and available cooking tools','三种食材和可用厨具','an allergy-triggering ingredient in a recipe','推荐菜谱包含过敏食材'],
['Campus shuttle crowding','校园班车拥挤度','three crowding levels and the check time','三级拥挤度及确认时间','the last shuttle leaving before the user arrives','用户到达前末班车已经出发'],
['Parcel locker alerts','快递柜到件提醒','a private pickup code instead of a shipping label photo','使用私密取件码而非面单照片','a parcel delivered to someone with the same name','同名收件人导致误投'],
['Preparing for a clinic visit','就医前信息准备','the last phone confirmation and registration closing time','最近电话确认时间和挂号截止时间','a clinic still open after registration has closed','诊所仍营业但已停止挂号'],
['Campus parking guidance','校园停车指引','full/available status and an update time','是否已满及更新时间','another car taking the suggested space first','其他车辆先占用了推荐车位'],
['A buddy for the first club meeting','社团初次见面伙伴','preferred activity and meeting time','感兴趣的活动及见面时间','repeated no-shows','反复失约'],
['Finding a running partner','寻找跑步伙伴','distance, pace and daylight hours','距离、配速及白天时段','one runner going much faster than agreed','一方配速远快于约定'],
['Assignment deadline tracking','作业截止日期管理','the original announcement link and deadline','原始公告链接和截止时间','an instructor changing the due date','教师修改了截止日期'],
['Presentation rehearsal feedback','演讲排练反馈','a three-minute recording and one question','三分钟录音和一个问题','a student refusing external recording sharing','学生不愿将录音对外共享'],
['Borrowing umbrellas','共享雨伞借还','checkout time and expected return date','借出时间和预计归还日期','an umbrella returned broken','雨伞损坏后被归还'],
['Cafe seats with outlets','咖啡店插座座位','outlet availability and a check time','插座情况及确认时间','a cafe changing its laptop policy','店家更改了笔记本电脑使用规定'],
['Campus lost and found','校园失物招领','pickup location and only part of the identifying details','拾获地点及部分物品特征','someone falsely claiming an item','非失主冒领物品'],
['Student discount listings','学生优惠汇总','discount terms, expiry and shop confirmation date','优惠条件、期限及店铺确认日期','an offer photo differing from the actual conditions','优惠照片与实际条件不一致'],
['Accessible campus routes','校园无障碍路线','verified ramp and lift access','现场确认的坡道及电梯信息','construction blocking a normally accessible path','施工阻断了常用无障碍路线'],
['Shared pet-care notes','共同照顾宠物记录','the last feeding time and responsible carer','上次喂食时间和负责人','both carers assuming the other fed the pet','两人都以为对方已经喂食'],
['Subscription spending','订阅支出管理','manually entered payment dates and prices','手动输入的付款日期和金额','a free trial ending before the expected billing date','免费试用到期日与预计扣费日不同'],
['Finding the latest group file','寻找团队最新文件','one current link and a short change note','唯一的最新链接和简短修改说明','simultaneous edits overwriting each other','同时编辑时相互覆盖'],
['Quiet study places','安静学习地点推荐','noise level, cost and last checked date','噪声、费用及最近确认日期','seats disappearing during exam season','考试期间座位骤减']
];
export const LOCALE_STARTERS={
 en:{'아이디어 제안':['I suggest testing [small feature] with [target users] first. I noticed [specific problem], and we could check [observable change].','Could [suggestion] be added to [feature or screen]? It may help in [specific situation] because [reason].'],'허점·질문':['How would [feature] work if [specific situation] occurred? I am concerned about [reason]. What would you check first?','Could [target user] still use it in [exceptional situation]? Explaining [question] would help me understand the idea.'],'기타':['The part that stands out to me is [specific part], because of [experience or reason]. Next, I would like to hear about [next question].','I experienced a similar problem in [situation]. I currently use [alternative], so I would like to understand [difference].']},
 zh:{'아이디어 제안':['建议先面向 [目标用户] 测试 [小功能]。我观察到 [具体不便]，可以通过 [可观察的变化] 来验证效果。','能否在 [功能或页面] 中增加 [建议]？在 [具体情况] 下，这可能因为 [理由] 而有所帮助。'],'허점·질문':['如果出现 [具体情况]，[功能] 将如何运行？我担心 [原因]，希望先明确 [待验证事项]。','当 [目标用户] 遇到 [特殊情况] 时，还能使用吗？如果能解释 [疑问]，会更容易理解这个创意。'],'기타':['这个创意中，让我印象深刻的是 [具体部分]。因为 [经历或理由]，下一步还想了解 [期待看到的内容]。','我在 [经历过的情况] 中也遇到类似不便，目前使用 [现有替代方案]，想进一步了解本项目的 [差异]。']}
};
const en={
 '아이디어 제안':[(c,f,r)=>`For ${c}, I would first test ${f} with three users for one week. Record successful uses and ask whether the feature helped before building more.`,(c,f,r)=>`For ${c}, show when ${f} was last confirmed. That would help users judge the information when there is ${r}.`,(c,f,r)=>`For ${c}, let a new user try ${f} before requiring an account. Ask for only the information needed for that first task.`,(c,f,r)=>`For ${c}, add a simple fallback for ${r}. Explain who can confirm the information and compare how often users need help before and after the change.`],
 '허점·질문':[(c,f,r)=>`In ${c}, what happens if there is ${r}? Who can correct the information, and what message will the user see?`,(c,f,r)=>`For ${c}, who checks whether ${f} matches reality? Could you record failed attempts in a small trial before adding more features?`,(c,f,r)=>`For ${c}, are there access or privacy conditions around ${f}? I would like to know what users must be told before their first use.`,(c,f,r)=>`In ${c}, what appears when nobody has supplied information for ${f}? Would users see an example, a warning, or another way to complete the task?`],
 '기타':[(c,f,r)=>`In ${c}, ${f} looks most useful to me. I would return if this one piece of information were reliable, even without many other features.`,(c,f,r)=>`${c} may suit some users better than others. Describing a user likely to face ${r} would help clarify the intended audience.`,(c,f,r)=>`Before building ${c}, ask three intended users how they currently handle ${f}. Comparing their existing workaround could reveal a useful difference.`,(c,f,r)=>`In the next version of ${c}, I would like to see what you learned from ${r}, rather than just a longer feature list. Even an unsuccessful test would be useful to discuss.`]
};
const zh={
 '아이디어 제안':[(c,f,r)=>`关于“${c}”，可以先请三位用户试用“${f}”一周。记录成功使用的次数，确认是否有帮助后再增加功能。`,(c,f,r)=>`建议在“${c}”中显示“${f}”的最近确认时间。遇到“${r}”时，用户就能判断信息是否过时。`,(c,f,r)=>`“${c}”能否先让新用户体验“${f}”，再要求注册？首次只收集完成当前任务所必需的信息。`,(c,f,r)=>`建议为“${c}”中的“${r}”设置简单的备用方案，说明由谁确认信息，并比较改进前后用户求助的次数。`],
 '허점·질문':[(c,f,r)=>`使用“${c}”时，如果出现“${r}”，将如何处理？谁可以修改信息，用户会看到什么提示？`,(c,f,r)=>`在“${c}”中，由谁确认“${f}”与实际情况一致？增加功能前，能否先通过小规模试用记录失败次数？`,(c,f,r)=>`“${c}”的“${f}”是否涉及使用资格或隐私条件？希望了解首次使用前应告知用户的内容。`,(c,f,r)=>`在“${c}”中，如果还没有人填写“${f}”，页面会显示什么？是示例、警告，还是完成任务的其他途径？`],
 '기타':[(c,f,r)=>`在“${c}”中，我觉得“${f}”最有价值。即使功能不多，只要这项信息可靠，我也愿意再次使用。`,(c,f,r)=>`“${c}”可能更适合某些人。若能描述容易遇到“${r}”的用户，会更清楚项目的目标对象。`,(c,f,r)=>`制作“${c}”之前，可以先问三位目标用户现在如何处理“${f}”。比较现有替代方案，有助于找到真正的差异。`,(c,f,r)=>`在“${c}”的下一版中，比起增加功能，我更想了解您从“${r}”中学到了什么。即使试验没有成功，也值得继续讨论。`]
};
export function localizeExample(example,language){
 if(language!=='en'&&language!=='zh')return example;
 const [i,j]=example.id.split('-').map(Number),row=contexts[i],offset=language==='en'?0:1,context=row[offset],feature=row[2+offset],risk=row[4+offset];
 return{...example,context,content:(language==='en'?en:zh)[example.tag][j](context,feature,risk),starter:LOCALE_STARTERS[language][example.tag][j%2],tip:context};
}
