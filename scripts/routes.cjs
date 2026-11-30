// Public URLs are independent of the HTML files used to render them.
const routes = {
  '/':'index.html',
  '/dashboard':'frontend/pages/dashboard.html',
  '/profile':'frontend/pages/profile.html',
  '/jobs':'frontend/pages/search.html',
  '/skill-analysis':'frontend/pages/skill-analysis.html',
  '/login':'frontend/pages/login.html',
  '/register':'frontend/pages/register.html',
  '/reset-password':'frontend/pages/reset-password.html',
  '/admin':'frontend/pages/admin-dashboard.html',
  '/admin/jobs':'frontend/pages/admin-jobs.html',
  '/admin/imports':'frontend/pages/admin-imports.html',
  '/admin/users':'frontend/pages/admin-users.html',
  '/evaluation':'frontend/pages/evaluation-runner.html'
};
const aliases = Object.fromEntries(Object.entries(routes).map(([url,file])=>['/'+file,url]));
for (const [url,file] of Object.entries(routes)) {
  if(url!=='/') aliases['/'+file.split('/').pop()]=url;
}
aliases['/search']='/jobs';
function resolveRoute(pathname) {
  const normalized = pathname !== '/' ? pathname.replace(/\/+$/,'') : pathname;
  if (Object.hasOwn(aliases,normalized)) return {redirect:aliases[normalized]};
  if (Object.hasOwn(routes,normalized)) return normalized===pathname ? {file:routes[normalized]} : {redirect:normalized};
  return null;
}
module.exports={routes,resolveRoute};
