import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithPopup,
  GoogleAuthProvider,
  linkWithPopup,
  signOut,
  updateProfile,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken as getAppCheckToken,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js';

import { getUiTranslation, LANGUAGE_META } from './languages.js';
import { filterClientFallbackMarkets } from './mandi-fallback.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

let toastTimer;
let currentUser = null;
let authResolved = false;
let recognition = null;
let recorder = null;
let recordChunks = [];
let activeAudio = null;
let activeAudioUrl = null;
let selectedCropPhoto = null;
let photoPreviewUrl = '';
let authModalMode = 'signin';

const get = (k, d) => {
  try {
    return JSON.parse(localStorage.getItem('ff_' + k)) ?? d;
  } catch {
    return d;
  }
};
function putLocal(k, v) {
  localStorage.setItem('ff_' + k, JSON.stringify(v));
}

function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3400);
}

function showError(error) {
  console.error(error);
  toast(error?.message || 'Something went wrong. Please try again.');
}

// ---------- Firebase & Auth State ----------
const config = window.FARMA_FIREBASE_CONFIG || {};
const hasFirebase = Boolean(
  config.apiKey
  && !config.apiKey.startsWith('PASTE_')
  && config.projectId
  && !config.projectId.startsWith('PASTE_')
  && config.appId
  && !config.appId.startsWith('PASTE_')
);
const localParams = new URLSearchParams(location.search);
const localTestMode = ['localhost', '127.0.0.1'].includes(location.hostname)
  && (localParams.get('localTest') === '1' || localParams.get('appCheckDebug') === '1');
const firebaseDisabledByParam = localParams.get('firebase') === '0';

// Default guest mode on when Firebase config is missing or explicitly in ?localTest=1 first visit
if (localStorage.getItem('ff_guest_mode') === null && (!hasFirebase || localTestMode || firebaseDisabledByParam)) {
  localStorage.setItem('ff_guest_mode', '1');
}

function isGuestMode() {
  return localStorage.getItem('ff_guest_mode') === '1';
}

function setGuestMode(enabled) {
  localStorage.setItem('ff_guest_mode', enabled ? '1' : '0');
  updateAuthUI();
}

let auth = null;
let db = null;
let appCheck = null;
let firebaseApp = null;
let firestoreIssue = '';
const firebaseEnabled = Boolean(hasFirebase && !firebaseDisabledByParam);

function updateFirebaseStatus(message) {
  const status = $('.privacy');
  if (status) status.textContent = '🔒 ' + message;
}

if (firebaseEnabled) {
  try {
    firebaseApp = initializeApp(config);
    auth = getAuth(firebaseApp);
    setPersistence(auth, browserLocalPersistence).catch((e) => console.warn('Auth persistence warning:', e));
    try {
      db = initializeFirestore(firebaseApp, {
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache(),
      });
    } catch (cacheError) {
      console.warn('Persistent Firestore cache unavailable; using memory cache', cacheError);
      db = getFirestore(firebaseApp);
    }

    const enterpriseKey = config.recaptchaEnterpriseSiteKey && !config.recaptchaEnterpriseSiteKey.startsWith('PASTE_')
      ? config.recaptchaEnterpriseSiteKey
      : null;
    if (enterpriseKey) {
      try {
        appCheck = initializeAppCheck(firebaseApp, {
          provider: new ReCaptchaEnterpriseProvider(enterpriseKey),
          isTokenAutoRefreshEnabled: true,
        });
      } catch (e) {
        console.warn('App Check init skipped:', e.message);
      }
    }
  } catch (e) {
    console.error('Firebase initialization failed:', e);
    updateFirebaseStatus('Firebase unavailable; Demo / Guest Mode active locally.');
  }
}

function mapAuthError(err) {
  const code = err?.code || '';
  const map = {
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/user-not-found': 'No account found with this email. Switch to "Create account".',
    'auth/wrong-password': 'Incorrect password. Please try again or reset it.',
    'auth/invalid-credential': 'Email or password is incorrect. Please check and try again.',
    'auth/email-already-in-use': 'An account already exists with this email. Try signing in instead.',
    'auth/weak-password': 'Password must be at least 6 characters long.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
    'auth/network-request-failed': 'Network error. Check your internet or use Demo / Guest Mode.',
    'auth/popup-closed-by-user': 'Google sign-in popup was closed before completing.',
    'auth/popup-blocked': 'Browser blocked the Google sign-in popup. Please allow popups and try again.',
    'auth/unauthorized-domain': 'This domain is not yet authorized in Firebase Auth Console. You can use Demo / Guest Mode locally.',
    'auth/operation-not-allowed': 'This sign-in provider is not enabled in Firebase Console yet.',
  };
  return map[code] || err?.message || 'Authentication failed. Please try again.';
}

function canAccessPrivateData() {
  return Boolean((currentUser && !currentUser.isAnonymous) || isGuestMode());
}

function updateAuthUI() {
  const signedInReal = Boolean(currentUser && !currentUser.isAnonymous);
  const guest = isGuestMode();

  const authPill = $('#authPillBtn');
  const sessionBadge = $('#sessionBadge');
  const title = $('#authSummaryTitle');
  const text = $('#authSummaryText');
  const openAuthBtn = $('#openAuthBtn');
  const guestToggleBtn = $('#guestToggleBtn');
  const signOutBtn = $('#signOutBtn');
  const accountBtn = $('#accountBtn');
  const gate = $('#farmAuthGate');
  const formCard = $('#farmFormCard');
  const profileBtn = $('#profileBtn');

  if (signedInReal) {
    const label = currentUser.displayName || currentUser.email || 'Signed in';
    if (authPill) authPill.textContent = label.split('@')[0];
    if (sessionBadge) {
      sessionBadge.textContent = 'Signed in · Cloud sync';
      sessionBadge.className = 'badge live';
    }
    if (title) title.textContent = `Signed in as ${label}`;
    if (text) text.textContent = firestoreIssue || 'Your farm profile, tasks, and crop reports sync across devices.';
    if (openAuthBtn) openAuthBtn.classList.add('hidden');
    if (guestToggleBtn) guestToggleBtn.classList.add('hidden');
    if (signOutBtn) signOutBtn.classList.remove('hidden');
    if (accountBtn) accountBtn.classList.add('hidden');
    if (gate) gate.classList.add('hidden');
    if (formCard) formCard.classList.remove('hidden');
    if (profileBtn) profileBtn.title = `Signed in: ${label}`;
  } else if (guest) {
    if (authPill) authPill.textContent = 'Guest Mode';
    if (sessionBadge) {
      sessionBadge.textContent = 'Demo / Guest Mode';
      sessionBadge.className = 'badge warn';
    }
    if (title) title.textContent = 'Demo / Guest Farmer Mode active';
    if (text) text.textContent = 'Data is stored safely on this device. Sign in anytime to enable cloud sync.';
    if (openAuthBtn) openAuthBtn.classList.remove('hidden');
    if (guestToggleBtn) {
      guestToggleBtn.classList.remove('hidden');
      guestToggleBtn.textContent = 'Exit Guest Mode';
    }
    if (signOutBtn) signOutBtn.classList.add('hidden');
    if (accountBtn) accountBtn.classList.remove('hidden');
    if (gate) gate.classList.add('hidden');
    if (formCard) formCard.classList.remove('hidden');
    if (profileBtn) profileBtn.title = 'Demo / Guest Farmer Mode';
  } else {
    if (authPill) authPill.textContent = 'Sign in';
    if (sessionBadge) {
      sessionBadge.textContent = 'Signed out';
      sessionBadge.className = 'badge muted';
    }
    if (title) title.textContent = 'Sign in to sync or manage your farm';
    if (text) text.textContent = 'Use Email/Password or Google Sign-In, or enable Demo / Guest Farmer Mode for offline testing.';
    if (openAuthBtn) openAuthBtn.classList.remove('hidden');
    if (guestToggleBtn) {
      guestToggleBtn.classList.remove('hidden');
      guestToggleBtn.textContent = 'Enable Guest Mode';
    }
    if (signOutBtn) signOutBtn.classList.add('hidden');
    if (accountBtn) accountBtn.classList.remove('hidden');
    if (gate) gate.classList.remove('hidden');
    if (formCard) formCard.classList.add('hidden');
    if (profileBtn) profileBtn.title = 'Sign in to Farma-Friendly';
  }
}

const pathFor = (name) => doc(db, 'users', currentUser.uid, 'appData', name);

async function saveCloud(name, data) {
  if (!currentUser || currentUser.isAnonymous || !db) return;
  await setDoc(pathFor(name), { ...data, updatedAt: serverTimestamp() }, { merge: true });
}

async function loadCloudData() {
  if (!currentUser || currentUser.isAnonymous || !db) return false;
  let complete = true;
  firestoreIssue = '';
  const names = ['profile', 'tasks', 'reports'];
  await Promise.all(names.map(async (name) => {
    if (localStorage.getItem('ff_pending_' + name)) {
      complete = false;
      void flushLocalData([name]);
      return;
    }
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore timed out')), 6000));
      const snap = await Promise.race([getDoc(pathFor(name)), timeout]);
      if (snap.exists()) {
        const data = snap.data();
        if (name === 'profile') putLocal(name, data.value || {});
        else putLocal(name, Array.isArray(data.value) ? data.value : []);
      }
    } catch (e) {
      complete = false;
      firestoreIssue = e.code === 'permission-denied'
        ? 'Cloud sync blocked by Firestore rules; saved locally on this device.'
        : 'Cloud sync offline; saved locally on this device.';
      console.warn('Firestore sync issue for ' + name, e);
    }
  }));
  const profile = get('profile', {});
  fillProfile(profile);
  renderGreeting(profile);
  renderTasks();
  return complete;
}

async function flushLocalData(names = ['profile', 'tasks', 'reports']) {
  if (!currentUser || currentUser.isAnonymous || !db) return;
  for (const name of names) {
    if (!localStorage.getItem('ff_pending_' + name)) continue;
    try {
      await saveCloud(name, { value: get(name, name === 'profile' ? {} : []) });
      localStorage.removeItem('ff_pending_' + name);
      updateFirebaseStatus('Signed in. Farm data synced with Firestore.');
    } catch (e) {
      console.warn('Firestore sync pending for ' + name, e);
      updateFirebaseStatus('Signed in; sync pending (' + (e.message || 'offline') + ').');
    }
  }
}

async function persist(name, data) {
  putLocal(name, data);
  if (!firebaseEnabled || !currentUser || currentUser.isAnonymous) return false;
  localStorage.setItem('ff_pending_' + name, '1');
  if (db) {
    void flushLocalData([name]);
    return true;
  }
  return false;
}

if (auth) {
  onAuthStateChanged(auth, async (user) => {
    currentUser = user && !user.isAnonymous ? user : null;
    authResolved = true;
    if (currentUser) {
      setGuestMode(false);
      const synced = await loadCloudData();
      updateFirebaseStatus(synced
        ? 'Signed in. Farm data syncs with Firestore.'
        : firestoreIssue || 'Signed in. Changes are saved locally and sync when online.');
      if (currentUser.displayName && !get('profile', {}).name) {
        const p = { ...get('profile', {}), name: currentUser.displayName };
        putLocal('profile', p);
        fillProfile(p);
        renderGreeting(p);
      }
    } else {
      updateFirebaseStatus(isGuestMode()
        ? 'Demo / Guest Farmer Mode: farm records stay on this device.'
        : 'Sign in to sync farm records across devices.');
    }
    updateAuthUI();
  });
} else {
  authResolved = true;
  updateFirebaseStatus('Firebase config not active; Demo / Guest Mode saves records locally.');
  updateAuthUI();
}

window.addEventListener('online', () => {
  if (firebaseEnabled && currentUser) void flushLocalData();
});

// ---------- Auth Modal Logic ----------
const authModal = $('#authModal');

function setAuthModalMode(mode) {
  authModalMode = mode;
  const isSignUp = mode === 'signup';
  $('#authTabSignIn').classList.toggle('active', !isSignUp);
  $('#authTabSignUp').classList.toggle('active', isSignUp);
  $('#authNameWrap').classList.toggle('hidden', !isSignUp);
  $('#authModalTitle').textContent = isSignUp ? 'Create your farmer account' : 'Sign in to your farm';
  $('#authSubmitBtn').textContent = isSignUp ? 'Create account' : 'Sign in with Email';
  $('#authPassword').autocomplete = isSignUp ? 'new-password' : 'current-password';
  setAuthError('');
}

function setAuthError(msg) {
  const box = $('#authError');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.classList.add('hidden');
  } else {
    box.textContent = msg;
    box.classList.remove('hidden');
  }
}

function openAuthDialog(mode = 'signin') {
  setAuthModalMode(mode);
  const envHint = $('#authEnvHint');
  if (envHint) {
    envHint.textContent = firebaseEnabled
      ? 'Firebase Auth is configured. Use Email/Password, Google, or Demo / Guest Mode.'
      : 'Firebase config not detected; use Demo / Guest Mode for full local testing.';
  }
  authModal.showModal();
}

$('#authTabSignIn').onclick = () => setAuthModalMode('signin');
$('#authTabSignUp').onclick = () => setAuthModalMode('signup');
$('#closeAuthModal').onclick = () => authModal.close();
$('#authPillBtn').onclick = () => {
  if (currentUser && !currentUser.isAnonymous) tab('farm');
  else openAuthDialog('signin');
};
$('#openAuthBtn').onclick = () => openAuthDialog('signin');
$('#gateSignInBtn').onclick = () => openAuthDialog('signin');

$('#guestToggleBtn').onclick = () => {
  const next = !isGuestMode();
  setGuestMode(next);
  toast(next ? 'Demo / Guest Farmer Mode enabled' : 'Exited Guest Mode');
};
$('#gateGuestBtn').onclick = () => {
  setGuestMode(true);
  toast('Demo / Guest Farmer Mode enabled');
};
$('#authGuestBtn').onclick = () => {
  setGuestMode(true);
  authModal.close();
  toast('Demo / Guest Farmer Mode enabled for local testing');
};

$('#signOutBtn').onclick = async () => {
  try {
    if (auth && currentUser) await signOut(auth);
    currentUser = null;
    updateAuthUI();
    toast('Signed out');
  } catch (e) {
    showError(e);
  }
};

$('#authModal form').onsubmit = async (e) => {
  e.preventDefault();
  setAuthError('');
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  const name = $('#authName').value.trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setAuthError('Please enter a valid email address.');
    return;
  }
  if (!password || password.length < 6) {
    setAuthError('Password must be at least 6 characters.');
    return;
  }
  if (!firebaseEnabled || !auth) {
    setAuthError('Firebase Auth is unavailable in this environment. Click "Use Demo / Guest Mode" below.');
    return;
  }

  const btn = $('#authSubmitBtn');
  btn.disabled = true;
  try {
    if (authModalMode === 'signup') {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      if (name) {
        await updateProfile(cred.user, { displayName: name }).catch(() => {});
        const p = { ...get('profile', {}), name };
        await persist('profile', p);
        fillProfile(p);
        renderGreeting(p);
      }
      toast('Account created and signed in!');
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      toast('Signed in!');
    }
    authModal.close();
  } catch (err) {
    setAuthError(mapAuthError(err));
  } finally {
    btn.disabled = false;
  }
};

async function handleGoogleSignIn() {
  setAuthError('');
  if (!firebaseEnabled || !auth) {
    const msg = 'Firebase Auth is unavailable here. Use Demo / Guest Mode instead.';
    setAuthError(msg);
    toast(msg);
    return;
  }
  try {
    const provider = new GoogleAuthProvider();
    if (auth.currentUser && auth.currentUser.isAnonymous) {
      try {
        const linked = await linkWithPopup(auth.currentUser, provider);
        currentUser = linked.user;
      } catch (e) {
        if (e.code !== 'auth/credential-already-in-use') throw e;
        const signed = await signInWithPopup(auth, provider);
        currentUser = signed.user;
      }
    } else {
      const signed = await signInWithPopup(auth, provider);
      currentUser = signed.user;
    }
    setGuestMode(false);
    await loadCloudData();
    updateAuthUI();
    if (authModal.open) authModal.close();
    toast('Google account connected!');
  } catch (e) {
    const friendly = mapAuthError(e);
    setAuthError(friendly);
    toast(friendly);
  }
}

$('#authGoogleBtn').onclick = handleGoogleSignIn;
$('#accountBtn').onclick = handleGoogleSignIn;

$('#authResetBtn').onclick = async () => {
  setAuthError('');
  const email = $('#authEmail').value.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setAuthError('Enter your email above first, then tap "Forgot password?".');
    return;
  }
  if (!firebaseEnabled || !auth) {
    setAuthError('Password reset requires Firebase Auth. Use Demo / Guest Mode locally.');
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    toast('Password reset email sent. Check your inbox.');
  } catch (e) {
    setAuthError(mapAuthError(e));
  }
};

// ---------- API Helper ----------
async function api(endpoint, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (localTestMode) headers['X-Farma-Local-Test'] = '1';

  if (currentUser && !currentUser.isAnonymous) {
    headers.Authorization = 'Bearer ' + await currentUser.getIdToken();
    if (appCheck) {
      try {
        headers['X-Firebase-AppCheck'] = (await getAppCheckToken(appCheck, false)).token;
      } catch {
        // Proceed without App Check if debug/enterprise key is not active
      }
    }
  } else {
    // Allow seamless Demo / Guest Farmer API calls
    headers['X-Farma-Guest-Mode'] = '1';
  }

  const response = await fetch('/api/' + endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(result.error || `Service request failed (${response.status})`);
  }
  return result;
}

// ---------- Navigation & Tasks ----------
function tab(name) {
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'panel-' + name));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
$$('.tab').forEach((b) => (b.onclick = () => tab(b.dataset.tab)));
$$('[data-goto]').forEach((b) => (b.onclick = () => tab(b.dataset.goto)));

function renderTasks() {
  const tasks = get('tasks', []);
  const box = $('#tasks');
  box.innerHTML = '';
  if (!tasks.length) {
    box.innerHTML = '<div class="task"><span>🌱</span><div><span class="taskname">Your farm tasks will show here</span><small>Add a reminder for sowing, irrigation or harvest</small></div></div>';
    return;
  }
  tasks.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'task' + (t.done ? ' done' : '');
    row.innerHTML = '<input type="checkbox" ' + (t.done ? 'checked' : '') + ' aria-label="Mark task done"><div><span class="taskname"></span><small></small></div><button class="del" aria-label="Delete task">×</button>';
    row.querySelector('.taskname').textContent = t.name;
    row.querySelector('small').textContent = t.date ? new Date(t.date + 'T00:00:00').toLocaleDateString() : 'No due date';
    row.querySelector('input').onchange = async () => {
      tasks[i].done = !tasks[i].done;
      await persist('tasks', tasks);
      renderTasks();
    };
    row.querySelector('.del').onclick = async () => {
      tasks.splice(i, 1);
      await persist('tasks', tasks);
      renderTasks();
    };
    box.appendChild(row);
  });
}

function fillProfile(profile) {
  for (const [key, id] of Object.entries({
    name: 'farmer',
    district: 'district',
    crop: 'farmCrop',
    land: 'land',
    sowing: 'sowing',
  })) {
    if (profile[key] && $('#' + id)) $('#' + id).value = profile[key];
  }
  if (profile.district && !$('#marketDistrict').value) {
    $('#marketDistrict').value = profile.district.split(',')[0].trim();
  }
  if (profile.crop && !$('#marketCrop').value) {
    $('#marketCrop').value = profile.crop;
  }
}

function renderGreeting(profile) {
  const { strings } = getUiTranslation($('#language').value);
  $('#greeting').textContent = profile.name ? `Hello, ${profile.name} 🌱` : strings.greeting;
}

renderTasks();
const initialProfile = get('profile', {});
fillProfile(initialProfile);
renderGreeting(initialProfile);

$('#editFarm').onclick = () => tab('farm');
$('#profileBtn').onclick = () => {
  if (!canAccessPrivateData()) openAuthDialog('signin');
  else tab('farm');
};

$('#saveFarm').onclick = async () => {
  if (!canAccessPrivateData()) {
    openAuthDialog('signin');
    return;
  }
  const p = {};
  for (const [key, id] of Object.entries({
    name: 'farmer',
    district: 'district',
    crop: 'farmCrop',
    land: 'land',
    sowing: 'sowing',
  })) {
    p[key] = $('#' + id).value.trim();
  }
  const previous = get('profile', {});
  const districtChanged = (p.district || '').toLocaleLowerCase() !== (previous.district || '').toLocaleLowerCase();
  if (!districtChanged && previous.latitude != null) {
    p.latitude = previous.latitude;
    p.longitude = previous.longitude;
    p.weatherPlace = previous.weatherPlace || '';
  }
  const syncQueued = await persist('profile', p);
  renderGreeting(p);
  fillProfile(p);
  toast(syncQueued ? 'Farm profile saved; cloud sync queued' : 'Farm profile saved on this device');
  if (p.district && (districtChanged || p.latitude == null)) {
    loadWeatherQuery(p.district).catch(showWeatherError);
  } else if (p.latitude != null) {
    loadWeatherCoords(Number(p.latitude), Number(p.longitude), p.weatherPlace || p.district).catch(showWeatherError);
  }
};

const modal = $('#modal');
$('#addTask').onclick = () => {
  if (!canAccessPrivateData()) {
    openAuthDialog('signin');
    return;
  }
  modal.showModal();
};
$('#reminderBtn').onclick = () => modal.showModal();
$('#saveTask').onclick = async (e) => {
  e.preventDefault();
  const name = $('#taskInput').value.trim();
  if (!name) {
    toast('Enter a task first');
    return;
  }
  const tasks = get('tasks', []);
  tasks.unshift({
    id: crypto.randomUUID(),
    name,
    date: $('#taskDate').value,
    done: false,
    createdAt: new Date().toISOString(),
  });
  await persist('tasks', tasks);
  renderTasks();
  $('#taskInput').value = '';
  $('#taskDate').value = '';
  modal.close();
  toast('Task saved');
};

// ---------- Regional Weather (Open-Meteo 7-day + Farmer Advisories + PIN/District/GPS) ----------
const WMO_META = {
  0: { label: 'Clear sky', icon: '☀️' },
  1: { label: 'Mostly clear', icon: '🌤️' },
  2: { label: 'Partly cloudy', icon: '⛅' },
  3: { label: 'Overcast', icon: '☁️' },
  45: { label: 'Fog', icon: '🌫️' },
  48: { label: 'Fog', icon: '🌫️' },
  51: { label: 'Light drizzle', icon: '🌦️' },
  53: { label: 'Drizzle', icon: '🌦️' },
  55: { label: 'Heavy drizzle', icon: '🌧️' },
  61: { label: 'Light rain', icon: '🌧️' },
  63: { label: 'Moderate rain', icon: '🌧️' },
  65: { label: 'Heavy rain', icon: '⛈️' },
  80: { label: 'Rain showers', icon: '🌦️' },
  81: { label: 'Moderate showers', icon: '🌧️' },
  82: { label: 'Heavy showers', icon: '⛈️' },
  95: { label: 'Thunderstorm', icon: '⛈️' },
};

function computeLocalAdvisories(d, crop = '') {
  const c = d.current || {};
  const day = d.daily || {};
  const times = day.time || [];
  const days = times.slice(0, 7).map((date, i) => {
    const code = Number(day.weather_code?.[i] ?? c.weather_code ?? 0);
    const meta = WMO_META[code] || { label: 'Forecast', icon: '⛅' };
    return {
      date,
      tempMin: Math.round(Number(day.temperature_2m_min?.[i] ?? c.temperature_2m ?? 0)),
      tempMax: Math.round(Number(day.temperature_2m_max?.[i] ?? c.temperature_2m ?? 0)),
      rainProb: Math.round(Number(day.precipitation_probability_max?.[i] ?? 0)),
      rainMm: Number(Number(day.precipitation_sum?.[i] ?? 0).toFixed(1)),
      windMax: Math.round(Number(day.wind_speed_10m_max?.[i] ?? c.wind_speed_10m ?? 0)),
      condition: meta.label,
      icon: meta.icon,
    };
  });
  const next48RainProb = Math.max(...days.slice(0, 2).map((x) => x.rainProb), 0);
  const next48RainMm = days.slice(0, 2).reduce((s, x) => s + x.rainMm, 0);
  const wind = Math.round(Number(c.wind_speed_10m ?? 0));
  const maxTemp = days[0]?.tempMax ?? Math.round(Number(c.temperature_2m ?? 28));
  const rh = Math.round(Number(c.relative_humidity_2m ?? 50));
  const suffix = crop ? ` for ${crop}` : '';

  const irrigation = (next48RainProb >= 60 || next48RainMm >= 10)
    ? `Skip irrigation${suffix}: ${next48RainProb}% rain chance (${next48RainMm.toFixed(1)} mm in 48h).`
    : (maxTemp >= 36 && rh <= 45)
      ? `Irrigate early morning/evening: high heat (${maxTemp}°C) & dry air (${rh}% RH).`
      : `Normal irrigation${suffix}; check topsoil moisture before watering.`;

  const spray = (wind >= 15 || (days[0]?.windMax ?? 0) >= 18)
    ? `Avoid spraying now: wind ${wind} km/h causes drift.`
    : (next48RainProb >= 45 || (days[0]?.rainMm ?? 0) >= 3)
      ? `Delay foliar sprays: ${next48RainProb}% rain chance in 48h.`
      : 'Good spray window early morning (6–9 AM).';

  const heavy = days.find((x) => x.rainMm >= 20);
  const rainAlert = heavy
    ? `Rain alert (${heavy.date}): ~${heavy.rainMm} mm (${heavy.rainProb}% chance). Protect produce.`
    : 'No heavy storm alerts in the 7-day outlook.';

  return { irrigation, spray, rainAlert, days };
}

function renderWeatherPayload(payload, fallbackLabel = '') {
  const d = payload.data;
  const c = d?.current;
  const daily = d?.daily;
  if (!c || !daily) throw new Error('Incomplete forecast data received.');

  const temp = Math.round(c.temperature_2m);
  const wmo = WMO_META[Number(c.weather_code)] || { label: 'Current conditions', icon: '⛅' };
  const place = payload.place || fallbackLabel;
  const todayRainProb = Math.round(Number(daily.precipitation_probability_max?.[0] ?? 0));

  $('#weatherIcon').textContent = wmo.icon;
  $('#weatherTitle').textContent = (place ? `${place} · ` : '') + `${temp}°C · ${wmo.label}`;
  $('#weatherText').textContent = `Rain chance ${todayRainProb}% · Humidity ${Math.round(c.relative_humidity_2m)}% · Rain ${c.precipitation} mm · Wind ${Math.round(c.wind_speed_10m)} km/h`;

  const adv = payload.farmerFormat || computeLocalAdvisories(d, get('profile', {}).crop || '');
  const alertsBox = $('#weatherAlerts');
  alertsBox.innerHTML = '';
  for (const [icon, text] of [['💧', adv.irrigation], ['💨', adv.spray], ['🌧️', adv.rainAlert]]) {
    const chip = document.createElement('div');
    chip.className = 'alert-chip';
    chip.textContent = `${icon} ${text}`;
    alertsBox.appendChild(chip);
  }
  alertsBox.classList.remove('hidden');

  const forecastBox = $('#weatherForecast');
  forecastBox.innerHTML = '';
  for (const day of (adv.days || []).slice(0, 7)) {
    const pill = document.createElement('div');
    pill.className = 'day-pill';
    const dayName = new Date(day.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' });
    pill.innerHTML = `<strong>${dayName}</strong><span>${day.icon}</span><span>${day.tempMin}–${day.tempMax}°C</span><small>🌧 ${day.rainProb}%</small>`;
    forecastBox.appendChild(pill);
  }
  forecastBox.classList.remove('hidden');

  const statusEl = $('#weatherStatus');
  if (payload.isCachedOffline) {
    statusEl.textContent = 'Cached forecast';
    statusEl.className = 'badge warn';
  } else {
    statusEl.textContent = 'Live 7-day forecast';
    statusEl.className = 'badge live';
  }

  $('#weatherMeta').innerHTML = `Updated ${new Date(payload.fetchedAt || Date.now()).toLocaleTimeString()} · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo</a>`;
  putLocal('last_weather', { ...payload, place });
}

async function fetchOpenMeteoDirect(latitude, longitude, place = '') {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max',
    timezone: 'auto',
    forecast_days: '7',
  }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Open-Meteo returned HTTP ${res.status}`);
  const data = await res.json();
  return {
    data,
    place,
    farmerFormat: computeLocalAdvisories(data, get('profile', {}).crop || ''),
    fetchedAt: new Date().toISOString(),
  };
}

async function loadWeatherCoords(latitude, longitude, place = '') {
  $('#weatherStatus').textContent = 'Loading…';
  $('#weatherStatus').className = 'badge muted';
  const crop = get('profile', {}).crop || '';
  let payload;
  try {
    payload = await api('weather', { latitude, longitude, crop });
    payload.place = place || payload.place;
  } catch {
    payload = await fetchOpenMeteoDirect(latitude, longitude, place);
  }
  renderWeatherPayload(payload, place);
}

async function loadWeatherQuery(query) {
  const clean = String(query || '').trim();
  if (!clean) throw new Error('Enter a district name or 6-digit PIN code.');
  $('#weatherStatus').textContent = `Finding ${clean}…`;
  $('#weatherStatus').className = 'badge muted';
  const crop = get('profile', {}).crop || '';
  let payload;
  try {
    payload = await api('weather', { query: clean, crop });
  } catch {
    // Direct browser fallback for district geocoding if backend isn't running
    let geoQuery = clean.split(',')[0].trim();
    if (/^\d{6}$/.test(clean)) {
      const pinRes = await fetch(`https://api.postalpincode.in/pincode/${clean}`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json()).catch(() => null);
      const po = pinRes?.[0]?.Status === 'Success' ? pinRes[0].PostOffice?.[0] : null;
      if (po?.District) geoQuery = po.District;
    }
    const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
    geoUrl.search = new URLSearchParams({ name: geoQuery, count: '5', language: 'en', countryCode: 'IN', format: 'json' }).toString();
    const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(10000) }).then((r) => r.json());
    const match = geoRes?.results?.[0];
    if (!match) throw new Error(`Could not locate "${clean}" in India.`);
    const place = [match.name, match.admin1].filter(Boolean).join(', ');
    payload = await fetchOpenMeteoDirect(match.latitude, match.longitude, place);
  }
  const lat = payload.data?.latitude;
  const lon = payload.data?.longitude;
  const profile = get('profile', {});
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    profile.latitude = lat;
    profile.longitude = lon;
  }
  if (payload.place) profile.weatherPlace = payload.place;
  await persist('profile', profile);
  renderWeatherPayload(payload, payload.place || clean);
}

function showWeatherError(error) {
  const cached = get('last_weather', null);
  if (cached?.data) {
    renderWeatherPayload({ ...cached, isCachedOffline: true });
    toast('Showing cached weather (' + (error?.message || 'offline') + ')');
    return;
  }
  $('#weatherStatus').textContent = 'Weather unavailable';
  $('#weatherStatus').className = 'badge warn';
  $('#weatherText').textContent = error?.message || 'Could not load forecast. Enter a district or PIN code.';
}

$('#setLocation').onclick = () => {
  $('#locationBox').classList.toggle('hidden');
  if (!$('#locationBox').classList.contains('hidden')) $('#locationQuery').focus();
};

$('#applyLocationBtn').onclick = async () => {
  const q = $('#locationQuery').value.trim();
  if (!q) {
    toast('Enter a district or 6-digit PIN code');
    return;
  }
  try {
    await loadWeatherQuery(q);
    $('#locationBox').classList.add('hidden');
  } catch (e) {
    showWeatherError(e);
    toast(e.message);
  }
};
$('#locationQuery').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#applyLocationBtn').click();
  }
});

$('#useGpsBtn').onclick = () => {
  if (!navigator.geolocation) {
    toast('GPS is not supported in this browser. Enter a district or PIN code.');
    return;
  }
  $('#weatherStatus').textContent = 'Getting GPS…';
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      try {
        const profile = get('profile', {});
        profile.latitude = pos.coords.latitude;
        profile.longitude = pos.coords.longitude;
        await persist('profile', profile);
        await loadWeatherCoords(profile.latitude, profile.longitude, profile.weatherPlace || '');
        $('#locationBox').classList.add('hidden');
      } catch (e) {
        showWeatherError(e);
      }
    },
    (e) => {
      const profile = get('profile', {});
      if (profile.district) {
        loadWeatherQuery(profile.district).catch(showWeatherError);
        toast('GPS unavailable; using saved district.');
      } else {
        $('#weatherStatus').textContent = 'Enter district/PIN';
        $('#weatherText').textContent = e.code === 1
          ? 'Location permission denied. Enter your district or 6-digit PIN above.'
          : 'GPS unavailable. Enter your district or 6-digit PIN above.';
      }
    },
    { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 }
  );
};

{
  const p = get('profile', {});
  if (p.latitude != null && p.longitude != null && Number.isFinite(Number(p.latitude))) {
    loadWeatherCoords(Number(p.latitude), Number(p.longitude), p.weatherPlace || p.district).catch(showWeatherError);
  } else if (p.district) {
    loadWeatherQuery(p.district).catch(showWeatherError);
  }
}

// ---------- 22+ Languages & Voice Assistant (Bhashini + Web Speech + Gemini Multi-turn) ----------
function languageMeta() {
  return LANGUAGE_META[$('#language').value] || LANGUAGE_META.en;
}

function plainSpeechText(text) {
  return String(text || '')
    .replace(/\*\*(.*?)\*\*/gs, '$1')
    .replace(/\*(.*?)\*/gs, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*[-*•]\s*/gm, '')
    .replace(/[*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stopVoice() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  if (recorder?.state === 'recording') recorder.stop();
  if (recognition) {
    try { recognition.stop(); } catch {}
    recognition = null;
  }
  $('#voiceBtn').setAttribute('aria-pressed', 'false');
}

function pickBestBrowserVoice(locale) {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const lower = locale.toLowerCase();
  const prefix = lower.split('-')[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === lower)
    || voices.find((v) => v.lang.toLowerCase().startsWith(prefix + '-'))
    || voices.find((v) => v.lang.toLowerCase() === 'hi-in')
    || voices.find((v) => v.lang.toLowerCase() === 'en-in')
    || voices[0]
  );
}

function speakWithBrowser(text) {
  if (!('speechSynthesis' in window)) return false;
  const clean = plainSpeechText(text);
  if (!clean) return false;
  const locale = languageMeta().locale;
  const runSpeak = () => {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = locale;
    const voice = pickBestBrowserVoice(locale);
    if (voice) u.voice = voice;
    u.rate = 1.02;
    u.pitch = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };
  if (!window.speechSynthesis.getVoices().length) {
    window.speechSynthesis.addEventListener('voiceschanged', runSpeak, { once: true });
  }
  runSpeak();
  return true;
}
  
async function playAnswer(text) {
  const clean = plainSpeechText(text);
  if (!clean) return;

  // Start browser speech immediately instead of waiting for server TTS.
  if (speakWithBrowser(clean)) {
    return;
  }

  // Server-generated audio remains the fallback.
  try {
    const provider = $('#voiceProvider')?.value || 'auto';
    const res = await api('tts', {
      text: clean,
      language: $('#language').value,
      provider
    });

    if (res.audioBase64) {
      const bytes = Uint8Array.from(
        atob(res.audioBase64),
        (c) => c.charCodeAt(0)
      );

      const blob = new Blob([bytes], {
        type: res.mimeType || 'audio/wav'
      });

      if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);

      activeAudioUrl = URL.createObjectURL(blob);
      activeAudio = new Audio(activeAudioUrl);

      activeAudio.onended = () => {
        if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
        activeAudioUrl = null;
        activeAudio = null;
      };

      await activeAudio.play();
      return;
    }
  } catch (e) {
    console.warn('Server TTS failed:', e.message);
  }

  toast('Speech output is unavailable in this browser.');
}


let chatHistory = get('chat_history', []);

function renderChatHistory() {
  const box = $('#voiceAnswer');
  const clearBtn = $('#clearChatBtn');
  if (!chatHistory.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    clearBtn.classList.add('hidden');
    return;
  }
  box.classList.remove('hidden');
  clearBtn.classList.remove('hidden');
  box.innerHTML = '';

  chatHistory.forEach((turn) => {
    const card = document.createElement('div');
    card.className = `chat-msg ${turn.role === 'user' ? 'user' : 'model'}`;

    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const who = document.createElement('strong');
    who.textContent = turn.role === 'user' ? 'You' : 'Farma-Friendly';
    meta.appendChild(who);

    if (turn.role === 'model') {
      const right = document.createElement('span');
      right.className = 'row';
      if (turn.isFallback) {
        const b = document.createElement('span');
        b.className = 'badge warn';
        b.textContent = 'Offline guidance';
        right.appendChild(b);
      } else if (turn.provider) {
        const b = document.createElement('span');
        b.className = 'badge muted';
        b.textContent = turn.provider === 'chatgpt' ? 'ChatGPT' : turn.provider === 'gemini' ? 'Gemini' : turn.provider;
        right.appendChild(b);
      }
      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'textbtn';
      speakBtn.textContent = '🔊 Listen';
      speakBtn.onclick = () => playAnswer(turn.text);
      right.appendChild(speakBtn);
      meta.appendChild(right);
    }

    const body = document.createElement('p');
    body.textContent = turn.text;
    card.append(meta, body);
    box.appendChild(card);
  });
}

renderChatHistory();

$('#clearChatBtn').onclick = () => {
  stopVoice();
  chatHistory = [];
  putLocal('chat_history', []);
  renderChatHistory();
  toast('Chat cleared');
};

async function deliverVoiceQuestion(text, audioBase64 = '', mimeType = 'audio/webm') {
  const btn = $('#askTextBtn');
  const dialectHint = $('#dialectHint').value.trim();
  const profile = get('profile', {});
  const answerBox = $('#voiceAnswer');
  answerBox.classList.remove('hidden');
  btn.disabled = true;

  const pendingNote = document.createElement('div');
  pendingNote.className = 'chat-msg';
  pendingNote.textContent = audioBase64 ? 'Listening & thinking…' : 'Thinking…';
  answerBox.appendChild(pendingNote);

  let result;
  try {
    result = await api('assistant', {
      ...(audioBase64 ? { audioBase64, mimeType } : { text }),
      language: $('#language').value,
      dialectHint,
      provider: $('#voiceProvider')?.value || 'auto',
      history: chatHistory.slice(-8),
      farmContext: {
        district: profile.district || '',
        crop: profile.crop || '',
        land: profile.land || '',
      },
    });
  } catch (e) {
    result = {
      transcript: text || 'Voice question',
      answer: 'Live AI server is offline. General tip: inspect leaves carefully, water early morning if soil is dry, and verify pest treatments with your local KVK.',
      isFallback: true,
    };
    toast('Offline mode: showing local farming tip (' + e.message + ')');
  } finally {
    btn.disabled = false;
  }

  const userMsg = result.transcript || text || 'Voice question';
  chatHistory.push({ role: 'user', text: userMsg });
  chatHistory.push({ role: 'model', text: result.answer, provider: result.provider || '', isFallback: Boolean(result.isFallback) });
  chatHistory = chatHistory.slice(-16);
  putLocal('chat_history', chatHistory);
  renderChatHistory();
  $('#voiceQuestion').value = '';

  if ($('#autoSpeak').checked) {
    void playAnswer(result.answer);
  }
}

$('#askTextBtn').onclick = () => {
  const q = $('#voiceQuestion').value.trim();
  if (!q) {
    toast('Type your question first');
    return;
  }
  stopVoice();
  void deliverVoiceQuestion(q);
};
$('#voiceQuestion').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#askTextBtn').click();
  }
});

async function recordWithMediaRecorder() {
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw new Error('Microphone recording is not supported in this browser. Type your question below.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    recordChunks = [];
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorder.ondataavailable = (e) => {
      if (e.data.size) recordChunks.push(e.data);
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      $('#voiceBtn').setAttribute('aria-pressed', 'false');
      const blob = new Blob(recordChunks, { type: recorder.mimeType || 'audio/webm' });
      if (!blob.size) {
        toast('No audio captured. Please try again.');
        return;
      }
      if (blob.size > 5 * 1024 * 1024) {
        toast('Recording is too long. Keep voice questions under 30 seconds.');
        return;
      }
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('Could not read audio recording.'));
        reader.readAsDataURL(blob);
      });
      await deliverVoiceQuestion('', b64, blob.type || 'audio/webm');
    };
    recorder.start(250);
    $('#voiceBtn').setAttribute('aria-pressed', 'true');
    toast('Listening… tap again when finished');
    setTimeout(() => {
      if (recorder?.state === 'recording') recorder.stop();
    }, 30000);
  } catch (e) {
    showError(e);
  }
}

function startVoiceInput() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    void recordWithMediaRecorder();
    return;
  }
  try {
    recognition = new SpeechRec();
    recognition.lang = languageMeta().locale;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    let finalTranscript = '';

    recognition.onstart = () => {
      $('#voiceBtn').setAttribute('aria-pressed', 'true');
      toast(`Listening (${languageMeta().name})… speak now`);
    };
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += text + ' ';
        else interim += text;
      }
      $('#voiceQuestion').value = (finalTranscript + interim).trim();
    };
    recognition.onerror = (event) => {
      $('#voiceBtn').setAttribute('aria-pressed', 'false');
      recognition = null;
      if (event.error === 'network' || event.error === 'service-not-allowed') {
        toast('Browser speech unavailable; switching to microphone upload…');
        void recordWithMediaRecorder();
      } else if (event.error !== 'aborted') {
        toast(`Mic: ${event.error}. You can also type your question.`);
      }
    };
    recognition.onend = () => {
      $('#voiceBtn').setAttribute('aria-pressed', 'false');
      recognition = null;
      const spoken = $('#voiceQuestion').value.trim();
      if (spoken) void deliverVoiceQuestion(spoken);
    };
    recognition.start();
  } catch {
    void recordWithMediaRecorder();
  }
}

$('#voiceBtn').onclick = () => {
  if (activeAudio || ('speechSynthesis' in window && window.speechSynthesis.speaking)) {
    stopVoice();
    return;
  }
  if (recorder?.state === 'recording') {
    recorder.stop();
    return;
  }
  if (recognition) {
    recognition.stop();
    return;
  }
  startVoiceInput();
};

// ---------- Crop Photo Preview & Multimodal Structured Diagnosis ----------
function clearSelectedPhoto() {
  selectedCropPhoto = null;
  if (photoPreviewUrl) {
    URL.revokeObjectURL(photoPreviewUrl);
    photoPreviewUrl = '';
  }
  $('#photo').value = '';
  $('#photoPreview').src = '';
  $('#photoFileName').textContent = '';
  $('#photoPreviewWrap').classList.add('hidden');
}

$('#clearPhotoBtn').onclick = clearSelectedPhoto;

$('#photo').onchange = (e) => {
  const file = e.target.files?.[0] || null;
  if (!file) {
    clearSelectedPhoto();
    return;
  }
  if (!file.type.startsWith('image/')) {
    clearSelectedPhoto();
    toast('Choose a valid image file (JPEG, PNG, or WebP)');
    return;
  }
  selectedCropPhoto = file;
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = URL.createObjectURL(file);
  $('#photoPreview').src = photoPreviewUrl;
  $('#photoFileName').textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
  $('#photoPreviewWrap').classList.remove('hidden');
  toast('Photo ready. Add crop name and tap "Get safe next steps".');
};

async function encodeCropPhoto(file) {
  const canvas = document.createElement('canvas');
  let width;
  let height;
  let drawSource;
  let cleanup = () => {};

  if (window.createImageBitmap) {
    try {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
      cleanup = () => bitmap.close?.();
    } catch {
      drawSource = null;
    }
  }
  if (!drawSource) {
    const imgUrl = URL.createObjectURL(file);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode this photo. Try a JPEG or PNG image.'));
      el.src = imgUrl;
    });
    width = img.naturalWidth;
    height = img.naturalHeight;
    drawSource = img;
    cleanup = () => URL.revokeObjectURL(imgUrl);
  }

  const scale = Math.min(1, 1280 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d', { alpha: false }).drawImage(drawSource, 0, 0, canvas.width, canvas.height);
  cleanup();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  if (!blob) throw new Error('Could not prepare this photo. Try another image.');
  if (blob.size > 4 * 1024 * 1024) throw new Error('Photo is still over 4 MB after compression.');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read compressed photo.'));
    reader.readAsDataURL(blob);
  });
  return { imageBase64: dataUrl.split(',')[1], mimeType: 'image/jpeg' };
}

function renderStructuredDiagnosis(container, result) {
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'diag-card';

  const s = result.structured || {
    likelyIssue: `Observation for ${result.crop}`,
    confidenceNote: 'Visual assessment only — confirm locally.',
    visibleClues: [],
    organicSteps: [result.analysis || 'Check leaves and soil drainage.'],
    chemicalSteps: ['Confirm chemical options and exact label rates with your KVK.'],
    consultOfficerWhen: ['If symptoms worsen over 2–3 days.'],
  };

  if (result.isFallback) {
    const badge = document.createElement('span');
    badge.className = 'badge warn';
    badge.textContent = result.notice || 'Offline fallback checklist';
    wrap.appendChild(badge);
  }

  const addSection = (title, items) => {
    const sec = document.createElement('div');
    sec.className = 'diag-section';
    const h = document.createElement('h4');
    h.textContent = title;
    sec.appendChild(h);
    if (Array.isArray(items)) {
      const ul = document.createElement('ul');
      items.forEach((txt) => {
        const li = document.createElement('li');
        li.textContent = txt;
        ul.appendChild(li);
      });
      sec.appendChild(ul);
    } else {
      const p = document.createElement('p');
      p.textContent = items;
      sec.appendChild(p);
    }
    wrap.appendChild(sec);
  };

  addSection('🔍 Likely issue / condition', s.likelyIssue);
  addSection('⚠️ Confidence & caution', s.confidenceNote);
  if (s.visibleClues?.length) addSection('👁️ Visible clues', s.visibleClues);
  if (s.organicSteps?.length) addSection('🌿 Organic & cultural next steps', s.organicSteps);
  if (s.chemicalSteps?.length) addSection('🧪 Chemical safety guidance', s.chemicalSteps);
  if (s.consultOfficerWhen?.length) addSection('🏛️ When to consult a local agriculture officer (KVK)', s.consultOfficerWhen);

  const listenBtn = document.createElement('button');
  listenBtn.type = 'button';
  listenBtn.className = 'outline smallbtn';
  listenBtn.textContent = '🔊 Read advice aloud';
  listenBtn.onclick = () => playAnswer(`${s.likelyIssue}. ${s.summary || (s.organicSteps || []).join('. ')}`);
  wrap.appendChild(listenBtn);

  container.appendChild(wrap);
}

$('#adviceBtn').onclick = async () => {
  const crop = $('#crop').value.trim();
  const symptoms = $('#symptom').value.trim();
  if (!crop) {
    toast('Enter the crop name');
    return;
  }
  if (!selectedCropPhoto) {
    toast('Take or select a crop photo first');
    return;
  }
  const button = $('#adviceBtn');
  const out = $('#advice');
  button.disabled = true;
  button.textContent = 'Analyzing photo…';
  out.classList.remove('hidden');
  out.textContent = 'Preparing photo & checking symptoms…';

  try {
    const image = await encodeCropPhoto(selectedCropPhoto);
    let result;
    try {
      result = await api('diagnose', {
        crop,
        symptoms,
        language: $('#language').value,
        dialectHint: $('#dialectHint').value.trim(),
        ...image,
      });
    } catch (apiErr) {
      result = {
        crop,
        symptoms,
        isFallback: true,
        notice: `Offline fallback (${apiErr.message})`,
        structured: {
          likelyIssue: `Possible foliar/pest stress on ${crop}`,
          confidenceNote: 'Backend unreachable; showing offline safety checklist.',
          visibleClues: [symptoms || 'Photo captured locally; inspect undersides of leaves in daylight.'],
          organicSteps: ['Remove severely affected leaves and avoid overhead irrigation.', 'Use neem-based spray per label if sucking pests are visible.'],
          chemicalSteps: ['Do not spray unverified chemical mixtures; consult your local KVK for exact crop-stage dosage.'],
          consultOfficerWhen: ['If over 15% of plants show spreading spots, wilting, or stem damage.'],
          summary: `Offline safety checklist for ${crop}.`,
        },
        createdAt: new Date().toISOString(),
      };
    }

    renderStructuredDiagnosis(out, result);
    const reports = get('reports', []);
    reports.unshift({
      crop,
      symptoms,
      analysis: result.structured?.likelyIssue || result.analysis,
      date: result.createdAt,
    });
    await persist('reports', reports.slice(0, 50));
  } catch (e) {
    out.textContent = e.message;
    showError(e);
  } finally {
    button.disabled = false;
    button.textContent = 'Get safe next steps';
  }
};

// ---------- Live Crop / Mandi Prices (State, District/Mandi, Crop + Caching & Fallback Badge) ----------
$('#marketBtn').onclick = async () => {
  const crop = $('#marketCrop').value.trim();
  const state = $('#marketState').value.trim();
  const district = $('#marketDistrict').value.trim() || (get('profile', {}).district || '');
  const qty = Number($('#qty').value);
  const cost = Number($('#cost').value || 0);

  if (!crop || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0) {
    toast('Enter a crop, positive quantity (quintals), and non-negative cost');
    return;
  }

  const button = $('#marketBtn');
  const out = $('#marketResult');
  const statusBadge = $('#marketStatus');
  button.disabled = true;
  button.textContent = 'Checking mandi prices…';
  out.classList.remove('hidden');
  out.textContent = 'Fetching daily mandi records…';

  try {
    let result;
    try {
      result = await api('markets', { commodity: crop, state, district });
    } catch (apiErr) {
      const records = filterClientFallbackMarkets(crop, state, district);
      result = {
        records,
        total: records.length,
        source: 'Offline sample mandi dataset',
        isFallback: true,
        cacheHit: false,
        fetchedAt: new Date().toISOString(),
        notice: `Backend unreachable (${apiErr.message}); showing sample fallback rates.`,
      };
    }

    const updatedTime = new Date(result.fetchedAt || Date.now()).toLocaleDateString();
    if (result.isFallback) {
      statusBadge.textContent = `Sample fallback · Last updated ${updatedTime}`;
      statusBadge.className = 'badge warn';
    } else if (result.cacheHit) {
      statusBadge.textContent = `${result.records.length} cached records · ${new Date(result.fetchedAt).toLocaleTimeString()}`;
      statusBadge.className = 'badge muted';
    } else {
      statusBadge.textContent = `Live AGMARKNET · ${result.records.length} records`;
      statusBadge.className = 'badge live';
    }

    out.replaceChildren();
    if (result.notice) {
      const notice = document.createElement('div');
      notice.className = 'alert-chip';
      notice.textContent = 'ℹ️ ' + result.notice;
      out.appendChild(notice);
    }

    if (!result.records.length) {
      out.appendChild(document.createTextNode('No matching records found. Clear the district/state filter and try again.'));
      return;
    }

    const intro = document.createElement('p');
    intro.textContent = `Source: ${result.source} · Net return = modal price × ${qty} qtl − ₹${cost.toLocaleString('en-IN')}.`;
    out.appendChild(intro);

    for (const r of result.records.slice(0, 12)) {
      const row = document.createElement('div');
      row.className = 'market-row';
      const title = document.createElement('b');
      title.textContent = `${r.market}, ${r.district}, ${r.state}`;
      const details = document.createElement('small');
      details.textContent = `${r.commodity}${r.variety ? ` · ${r.variety}` : ''}${r.grade ? ` · ${r.grade}` : ''} · ${r.arrivalDate} · Min ₹${r.minPrice} / Max ₹${r.maxPrice} / Modal ₹${r.modalPrice}/qtl`;
      const net = document.createElement('strong');
      net.textContent = `Estimated net: ₹${Math.round(r.modalPrice * qty - cost).toLocaleString('en-IN')}`;
      row.append(title, details, net);
      out.appendChild(row);
    }

    const foot = document.createElement('small');
    foot.textContent = 'Wholesale daily rates vary by moisture, grade, and arrival lot. Verify locally before dispatch.';
    out.appendChild(foot);
  } catch (e) {
    out.textContent = e.message;
    showError(e);
  } finally {
    button.disabled = false;
    button.textContent = 'Compare net return';
  }
};

// ---------- Language Switching (All 22 Official Languages + Dialects) ----------
function applyLanguageSelection(langCode) {
  const { meta, strings } = getUiTranslation(langCode);
  document.documentElement.lang = meta.locale;
  document.documentElement.dir = meta.rtl ? 'rtl' : 'ltr';

  const profile = get('profile', {});
  $('#greeting').textContent = profile.name ? `Hello, ${profile.name} 🌱` : strings.greeting;
  $('#subtitle').textContent = strings.subtitle;
  const tabLabels = [strings.today, strings.crops, strings.markets, strings.farm];
  $$('.tab span').forEach((el, i) => {
    if (tabLabels[i]) el.textContent = tabLabels[i];
  });
  $('.feature.voice b').textContent = strings.ask;
  $('#voiceSubtext').textContent = strings.askHint;
  $('#voiceQuestionLabel').textContent = strings.typeLabel;
  $('#askTextBtn').textContent = strings.askBtn;

  // Auto-populate dialect hint if user picked a regional dialect from the dropdown
  if (meta.parent && !$('#dialectHint').value.trim()) {
    $('#dialectHint').value = meta.name;
  }
}

$('#language').onchange = (e) => {
  const val = e.target.value;
  putLocal('language', val);
  applyLanguageSelection(val);
};

const savedLang = get('language', 'en');
$('#language').value = LANGUAGE_META[savedLang] ? savedLang : 'en';
applyLanguageSelection($('#language').value);

// ---------- PWA Install & Service Worker ----------
let installPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#install').classList.remove('hidden');
});
$('#install').onclick = async () => {
  if (installPrompt) {
    installPrompt.prompt();
    installPrompt = null;
  }
};
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration skipped:', e));
}
