// All production scores and explanations come from the same PostgreSQL RPC.
async function fetchRecommendations(userId) {
  const start = performance.now();
  const {data,error} = await supabaseClient.rpc('calculate_recommendations_for_user', {p_user_id:userId});
  const elapsed = performance.now()-start;
  if (error) throw new Error('Recommendations could not be loaded. Reload the page to try again.');
  window.internmatchLastRecommendationMs = elapsed;
  return (data || []).map(job => ({...job,
    match_score: job.match_score == null ? null : Number(job.match_score),
    skills:[...(job.matched_skills || []),...(job.missing_skills || [])]})).sort(compareAssessments);
}

// Presentation only: scores remain authoritative in PostgreSQL.
function assessmentView(job) {
  const matched = job.matched_skills || [];
  const skills = [...matched, ...(job.missing_skills || [])];
  const required = skills.filter(s => s.is_required).length;
  const preferred = skills.length - required;
  const mr = matched.filter(s => s.is_required).length;
  const mp = matched.length - mr;
  const insufficient = skills.length === 0 || job.match_score == null;
  return {
    insufficient,
    label: insufficient ? 'Insufficient requirements to assess'
      : `${Number(job.match_score).toFixed(2)}% compatibility${required === 0 ? ' — Limited assessment (preferred skills only)' : ''}`,
    counts: `Required: ${mr}/${required} matched${required === 0 ? ' (not listed; unknown)' : ''}. Preferred: ${mp}/${preferred} matched${preferred === 0 ? ' (not listed; unknown)' : ''}.`,
    gapMessage: insufficient ? 'Skill gaps are unknown because no skill requirements are listed for comparison. Review the employer listing.'
      : required === 0 ? 'Only preferred skills were assessed. Required skills and their gaps are unknown. Review the employer listing.'
      : 'All listed skills are in your profile. Other requirements and experience are not assessed. Review the employer listing.'
  };
}

function compareAssessments(a, b) {
  const av = assessmentView(a), bv = assessmentView(b);
  return Number(av.insufficient) - Number(bv.insufficient)
    || (av.insufficient ? 0 : b.match_score - a.match_score);
}
