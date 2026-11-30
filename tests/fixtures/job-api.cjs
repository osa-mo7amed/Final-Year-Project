const {classifyBatch}=require('../../server/jobs/eligibility.cjs');
const catalogue=[{skill_id:1,skill_name:'Python',category:'Technical'},{skill_id:2,skill_name:'SQL',category:'Technical'},{skill_id:3,skill_name:'Communication',category:'Soft'}];
const base={job_id:'fixture-1',job_title:'Software Engineering Internship',employer_name:'Example Labs (synthetic)',job_country:'MY',job_location:'Kuala Lumpur, Malaysia',job_employment_type:'INTERN',job_publisher:'Example careers',job_description:'Requirements:\nPython required.\nCommunication skills required.\nSQL preferred.\nA computing degree and six months availability are required.',job_apply_link:'https://example.com/careers/intern',job_google_link:'https://example.com/careers/intern',job_apply_is_direct:true};
function fixture(){
 const records=[base,{...base,job_id:'fixture-2',job_title:'Graduate Business Analyst',job_employment_type:'FULLTIME',job_description:'Requirements:\nMinimum 2 years experience required.\nSQL preferred.'},{...base,job_id:'fixture-3',job_title:'Senior Software Engineer'},{...base,job_id:'fixture-4',job_title:'Data Science Internship',job_description:'Learn with a mentored project team.'}];
 const candidates=classifyBatch(records,catalogue).map((payload,i)=>({candidate_id:i+1,run_id:1,payload,review_status:'pending',rights_confirmed:false,outcome:null}));
 return {candidates,run:{run_id:1,created_at:new Date().toISOString(),status:'completed',requests:1,counts:{fetched:4,eligible:2,uncertain:1,rejected:1}}};
}
module.exports={fixture,catalogue,base};
