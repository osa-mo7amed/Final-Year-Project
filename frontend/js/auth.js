// ============================================================================
// InternMatch — Auth Module (auth.js)
// Implements FR-1 (Register), FR-2 (Login), FR-9 (Logout)
// Enforces client-side validation for usability, while Supabase Auth and
// PostgreSQL triggers handle identity, password hashing, and role isolation.
// ============================================================================

function showAlert(el, message, type = 'error') {
  el.textContent = message;
  el.className = `alert-toast alert-toast--${type} is-visible`;
}

function hideAlert(el) {
  el.className = 'alert-toast';
}

function setLoading(btn, isLoading, label) {
  btn.disabled = isLoading;
  btn.textContent = isLoading ? 'Please wait…' : label;
}

const AUTH_CONNECTION_MESSAGE = 'The account service could not be reached. Check your internet connection and try again. Try again later if the problem continues.';

function isAuthConnectionError(error) {
  return error?.name === 'AuthRetryableFetchError' ||
    /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(error?.message || '');
}

// ----------------------------------------------------------------------------
// FR-1: Register Account (Figure 4.4)
// Captures: Full name, email, password, confirm password, field of study, role.
// ----------------------------------------------------------------------------
async function handleRegister(event) {
  event.preventDefault();
  const form = event.target;
  const alertBox = document.getElementById('form-alert');
  const submitBtn = document.getElementById('submit-btn');
  if (submitBtn.disabled) return;
  hideAlert(alertBox);

  const fullName = form.fullName.value.trim();
  const email = form.email.value.trim().toLowerCase();
  const password = form.password.value;
  const confirmPassword = form.confirmPassword.value;
  const role = form.academicStatus.value; // 'Student' or 'Graduate'
  const fieldOfStudy = form.fieldOfStudy ? form.fieldOfStudy.value.trim() : '';

  // Validation
  if (!fullName || fullName.length < 2) {
    return showAlert(alertBox, 'Please enter your full name.', 'error');
  }
  if (/[<>]/.test(fullName)) {
    return showAlert(alertBox, 'Enter your name without < or > characters.', 'error');
  }
  if (!fieldOfStudy || /[<>]/.test(fieldOfStudy)) {
    return showAlert(alertBox, 'Enter your field of study without < or > characters.', 'error');
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return showAlert(alertBox, 'Please enter a valid university or personal email address.', 'error');
  }
  if (password.length < 8) {
    return showAlert(alertBox, 'Use at least 8 characters for your password.', 'error');
  }
  if (password !== confirmPassword) {
    return showAlert(alertBox, 'Passwords do not match. Enter the same password in both fields.', 'error');
  }
  if (!['Student','Graduate'].includes(role)) {
    return showAlert(alertBox, 'Please select your current academic status.', 'error');
  }

  setLoading(submitBtn, true, 'Create account');

  try {
  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: new URL('/frontend/pages/profile.html', location.href).href,
      data: {
        full_name: fullName,
        role: role,
        field_of_study: fieldOfStudy
      }
    }
  });

  setLoading(submitBtn, false, 'Create account');

  if (error) {
    if (isAuthConnectionError(error)) {
      return showAlert(alertBox, AUTH_CONNECTION_MESSAGE, 'error');
    }
    if (error.message.toLowerCase().includes('already registered') || error.message.toLowerCase().includes('user already exists')) {
      return showAlert(alertBox, 'This email is already registered. Please sign in instead.', 'error');
    }
    return showAlert(alertBox, 'Your account could not be created. Check your details and try again later.', 'error');
  }

  // Supabase email enumeration defense: if the email already exists,
  // signUp() succeeds with an empty identities array to avoid leaking user presence.
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return showAlert(alertBox, 'This email is already registered. Please sign in instead.', 'error');
  }

  showAlert(alertBox, data.session ? 'Account created. You can now sign in.' : 'Registration submitted. Check your email for a verification link before signing in.', 'success');
  form.reset();
  setTimeout(() => {
    window.location.href = '/login';
  }, 2500);
  } catch (err) {
    showAlert(alertBox, AUTH_CONNECTION_MESSAGE);
  } finally { setLoading(submitBtn, false, 'Create account'); }

}

// ----------------------------------------------------------------------------
// FR-2: Login (Figure 4.3)
// Generic anti-enumeration error message on failure.
// ----------------------------------------------------------------------------
async function handleLogin(event) {
  event.preventDefault();
  const form = event.target;
  const alertBox = document.getElementById('form-alert');
  const submitBtn = document.getElementById('submit-btn');
  if (submitBtn.disabled) return;
  hideAlert(alertBox);

  const email = form.email.value.trim().toLowerCase();
  const password = form.password.value;

  if (!email || !password) {
    return showAlert(alertBox, 'Please enter both your email address and password.', 'error');
  }

  setLoading(submitBtn, true, 'Signing in…');

  try {
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });

  if (error) {
    setLoading(submitBtn, false, 'Sign in');
    if (isAuthConnectionError(error)) {
      return showAlert(alertBox, AUTH_CONNECTION_MESSAGE, 'error');
    }
    return showAlert(alertBox, 'Unable to sign in. Check your email and password, and verify your email if needed.', 'error');
  }

  // Fetch role and account status
  const { data: userRow, error: userError } = await supabaseClient
    .from('users')
    .select('role, account_status')
    .eq('id', data.user.id)
    .maybeSingle();

  if (userError) {
    return showAlert(alertBox, AUTH_CONNECTION_MESSAGE);
  }
  if (!userRow) {
    await supabaseClient.auth.signOut({scope:'local'});
    setLoading(submitBtn, false, 'Sign in');
    return showAlert(alertBox, 'Your account details could not be loaded. Try signing in again.');
  }

  setLoading(submitBtn, false, 'Sign in');

  if (userRow.account_status !== 'Active' || !resolveEffectiveRole(userRow)) {
    await supabaseClient.auth.signOut();
    return showAlert(alertBox, 'This account is inactive and cannot sign in.', 'error');
  }

  // Helper to resolve effective user role from public.users
  const effectiveRole = resolveEffectiveRole(userRow, data.user);

  // Role-based routing: Admin -> admin-dashboard.html (Figure 4.3 / TC-2.2), Student -> dashboard.html
  window.location.href = effectiveRole === 'Admin' ? '/admin' : '/dashboard';
  } catch (err) {
    showAlert(alertBox, AUTH_CONNECTION_MESSAGE);
  } finally { setLoading(submitBtn, false, 'Sign in'); }

}

// ----------------------------------------------------------------------------
// Helper: Resolve effective user role from the database role only
// ----------------------------------------------------------------------------
function resolveEffectiveRole(userRow) {
  return ['Student','Graduate','Admin'].includes(userRow?.role) ? userRow.role : null;
}

// ----------------------------------------------------------------------------
// FR-9: Log Out
// ----------------------------------------------------------------------------
async function handleLogout() {
  try {
    const {error} = await supabaseClient.auth.signOut();
    if (error) throw error;
    window.location.replace('/login');
  } catch { alert('You could not be signed out. Try again before leaving this device.'); }
}

// ----------------------------------------------------------------------------
// Route Guard for Protected Pages
// ----------------------------------------------------------------------------
async function requireAuth(requiredRole = null) {
  try {
  const {data:{session},error} = await supabaseClient.auth.getSession();
  if (error) { window.location.replace('/login?reason=service'); return null; }
  if (!session) { window.location.replace('/login'); return null; }
  const {data:userRow,error:userError} = await supabaseClient.from('users')
    .select('role,full_name,account_status').eq('id',session.user.id).maybeSingle();
  if (userError) {window.location.replace('/login?reason=service');return null;}
  if (!userRow || userRow.account_status !== 'Active' || !resolveEffectiveRole(userRow)) {
    await supabaseClient.auth.signOut({scope:'local'});
    window.location.replace('/login?reason=account'); return null;
  }
  if (requiredRole && userRow.role !== requiredRole) {window.location.replace('/dashboard');return null;}
  return {session,profile:userRow};
  } catch {
    window.location.replace('/login?reason=service');
    return null;
  }
}

// Public entry points should resume an existing session, not ask for credentials again.
// The SDK restores/refreshes storage; database status and role still gate navigation.
async function resumeSavedSession() {
  const button = document.getElementById('submit-btn');
  if (button) button.disabled = true;
  try {
    const {data:{session},error} = await supabaseClient.auth.getSession();
    if (error) throw error;
    if (!session) return;
    const {data:row,error:accountError} = await supabaseClient.from('users')
      .select('role,account_status').eq('id',session.user.id).maybeSingle();
    if (accountError) throw accountError;
    if (!row || row.account_status !== 'Active' || !resolveEffectiveRole(row)) {
      await supabaseClient.auth.signOut({scope:'local'});
      const box = document.getElementById('form-alert');
      if (box) showAlert(box,'This account is unavailable and cannot sign in.');
      return;
    }
    window.location.replace((row.role === 'Admin' ? '/admin' : '/dashboard'));
  } catch {
    const box = document.getElementById('form-alert');
    if (box) showAlert(box,AUTH_CONNECTION_MESSAGE);
    // Leave stored credentials intact so reopening/retrying can recover after an outage.
  } finally {
    if (button) button.disabled = false;
  }
}

window.addEventListener('pageshow', e => { if (e.persisted && !/login|register/.test(location.pathname)) location.reload(); });
