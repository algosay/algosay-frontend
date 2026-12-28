// Import the functions you need from the SDKs you need
import { openUsageHelp } from './usageHelp'; // [USAGE_HELP_V3]
import { initializeApp } from "firebase/app";
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword,
  sendPasswordResetEmail // 🚨 NEW: Import for Forgot Password
} from "firebase/auth";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp, updateDoc, increment, collection, addDoc, getDocs, deleteDoc, writeBatch } from "firebase/firestore";

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAGXRxKdt8TTsBvZOJ5JOMeI6GlWW58FAw",
  authDomain: "algosay-2026.firebaseapp.com",
  projectId: "algosay-2026",
  storageBucket: "algosay-2026.firebasestorage.app",
  messagingSenderId: "645522510011",
  appId: "1:645522510011:web:65dfbef887d4a520c8599e"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

// [RUNLOG_V1] send the login token with backtest calls
const RUN_API = process.env.REACT_APP_API_URL || 'https://api.algosay.com';
const plainFetch = window.fetch.bind(window);
window.fetch = async (url, opts) => {
  if (typeof url === 'string' && auth.currentUser && /\/(run_strategy|parse_strategy|bulk_fast_async|bulk\/tweak)/.test(url)
      && (url.startsWith(RUN_API) || /\/\/(localhost|127\.0\.0\.1)/.test(url))) {
    try {
      const token = await auth.currentUser.getIdToken();
      opts = { ...(opts || {}), headers: { ...((opts && opts.headers) || {}), Authorization: 'Bearer ' + token } };
    } catch (e) { /* run without the token */ }
  }
  const res = await plainFetch(url, opts);
  if ([401, 402, 429].includes(res.status) && typeof url === 'string' && url.startsWith(RUN_API) && Date.now() - lastNotice > 15000) {
    res.clone().json().then((j) => { if (j.detail) { lastNotice = Date.now(); window.alert(j.detail); } }).catch(() => {});
  }
  return res;
};
let lastNotice = 0;

// Initialize Firestore Database
export const db = getFirestore(app);

// Google Sign-In Function
export const signInWithGoogle = async () => {
  try {
    const res = await signInWithPopup(auth, googleProvider);
    const user = res.user;
    await createUserProfile(user, user.displayName || "Google User", "");
    return user;
  } catch (error) {
    console.error("Error signing in with Google:", error.code, error.message);
    throw error;
  }
};

// Email/Password Sign Up Function with Name and Mobile
export const registerNewUser = async (email, password, name, mobile) => {
  try {
    const userCredential = await createUserWithEmailAndPassword(auth, email, password);
    const user = userCredential.user;
    
    await createUserProfile(user, name, mobile);
    
    return user;
  } catch (error) {
    console.error("Sign Up Error:", error.code, error.message);
    throw error;
  }
};

// Email/Password Login Function
export const loginUser = async (email, password) => {
  try {
    const userCredential = await signInWithEmailAndPassword(auth, email, password);
    await createUserProfile(userCredential.user);
    return userCredential;
  } catch (error) {
    console.error("Login Error:", error.code, error.message);
    throw error;
  }
};

// 🚨 NEW: Forgot Password Function 🚨
export const resetPassword = async (email) => {
  try {
    await sendPasswordResetEmail(auth, email);
    return true;
  } catch (error) {
    console.error("Password Reset Error:", error.code, error.message);
    throw error;
  }
};

// Create User Profile in Database with 10 Free Credits, Name, and Mobile
export const createUserProfile = async (user, name = "", mobile = "") => {
  if (!user) return;
  
  const userRef = doc(db, "users", user.uid);
  const userSnap = await getDoc(userRef);

  if (!userSnap.exists()) {
    try {
      await setDoc(userRef, {
        uid: user.uid,
        name: name,
        mobile: mobile,
        email: user.email,
        credits: 10,
        createdAt: serverTimestamp(),
        lastLogin: serverTimestamp()
      });
      console.log("New user profile created with Name, Mobile and 10 free credits!");
    } catch (error) {
      console.error("Error creating user profile:", error);
    }
  } else {
    try {
      await setDoc(userRef, { lastLogin: serverTimestamp() }, { merge: true });
    } catch (error) {
      console.error("Error updating login time:", error);
    }
  }
};

// Get Real-time User Credits
export const getUserCredits = async (uid) => {
  try {
    const userRef = doc(db, "users", uid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      return userSnap.data().credits;
    }
    return 0;
  } catch (error) {
    console.error("Error fetching credits:", error);
    return 0;
  }
};

// Deduct 1 Credit when Backtest Runs
// [CREDIT_SERVER_V1] the server takes the credit now; the browser writes nothing
export const deductUserCredit = async () => true;

// Save User Strategy to Firestore
export const saveUserStrategy = async (uid, strategyName, strategyData) => {
  try {
    const strategiesRef = collection(db, "users", uid, "saved_strategies");
    const docRef = await addDoc(strategiesRef, {
      name: strategyName,
      data: strategyData,
      createdAt: serverTimestamp()
    });
    return { success: true, id: docRef.id };
  } catch (error) {
    console.error("Error saving strategy:", error);
    return { success: false, error: error.message };
  }
};

// Get All Saved Strategies for User
export const getUserStrategies = async (uid) => {
  try {
    const strategiesRef = collection(db, "users", uid, "saved_strategies");
    const snapshot = await getDocs(strategiesRef);
    const strategies = [];
    snapshot.forEach((doc) => {
      { const d0 = doc.data(); if (d0 && d0.data && d0.data.source === 'bulk_check') return; strategies.push({ id: doc.id, _coll: 'saved_strategies', ...d0 }); }
    });
    return strategies;
  } catch (error) {
    console.error("Error fetching strategies:", error);
    return [];
  }
};

// Delete Saved Strategy for User
export const deleteUserStrategy = async (strategyId) => {
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("User not logged in");

    const strategyRef = doc(db, "users", user.uid, "saved_strategies", strategyId);
    await deleteDoc(strategyRef);
    
    return { success: true };
  } catch (error) {
    console.error("Error deleting strategy:", error);
    return { success: false, error: error.message };
  }
};

// Get Common Default Strategies for all users
export const getDefaultStrategies = async () => {
  try {
    const defaultRef = collection(db, "default_strategies");
    const snapshot = await getDocs(defaultRef);
    const defaults = [];
    snapshot.forEach((doc) => {
      defaults.push({ id: doc.id, ...doc.data() });
    });
    return defaults;
  } catch (error) {
    console.error("Error fetching default strategies:", error);
    return [];
  }
};

// [MULTIDEL_BULKLIB_V1] Bulk Check strategies live in their own collection, not in My strategies
export const saveBulkStrategy = async (uid, strategyName, strategyData, folder) => { /* [BULKFOLDER_V2] */
  try {
    const ref = await addDoc(collection(db, "users", uid, "bulk_strategies"), { name: strategyName, folder: String(folder || '').slice(0, 50), data: strategyData, createdAt: serverTimestamp() });
    return { success: true, id: ref.id };
  } catch (error) {
    console.error("Error saving bulk strategy:", error);
    return { success: false, error: error.message };
  }
};

export const getBulkStrategies = async (uid) => {
  const out = [];
  try {
    const s1 = await getDocs(collection(db, "users", uid, "bulk_strategies"));
    s1.forEach((d) => out.push({ id: d.id, _coll: "bulk_strategies", ...d.data() }));
  } catch (error) {
    console.error("Error fetching bulk strategies:", error);
  }
  try {
    const s2 = await getDocs(collection(db, "users", uid, "saved_strategies"));
    s2.forEach((d) => { const x = d.data(); if (x && x.data && x.data.source === "bulk_check") out.push({ id: d.id, _coll: "saved_strategies", ...x }); });
  } catch (error) {
    console.error("Error fetching old bulk strategies:", error);
  }
  out.sort((a, b) => ((b.createdAt && b.createdAt.seconds) || 0) - ((a.createdAt && a.createdAt.seconds) || 0));
  return out;
};

export const deleteStrategiesMany = async (uid, items) => {
  try {
    const list = (items || []).filter((s) => s && s.id && !s.isDefault);
    for (let i = 0; i < list.length; i += 400) {
      const b = writeBatch(db);
      list.slice(i, i + 400).forEach((s) => b.delete(doc(db, "users", uid, s._coll === "bulk_strategies" ? "bulk_strategies" : "saved_strategies", s.id)));
      await b.commit();
    }
    return { success: true, count: list.length };
  } catch (error) {
    console.error("Error deleting strategies:", error);
    return { success: false, error: error.message };
  }
};

// [USAGE_BADGE_V1] Unlimited users see how much of today's limit is used
// [USAGE_HEADER_V2] small badge inside the top header
const usageBox = document.createElement('span');
usageBox.style.cssText = 'display:none;white-space:nowrap;padding:4px 10px;border-radius:999px;'
  + 'border:1px solid rgba(255,255,255,.2);color:#cbd5e1;font:600 11px ui-monospace,monospace';
let lastUsage = null;
usageBox.style.cursor = 'pointer';
usageBox.onclick = () => openUsageHelp(lastUsage);
const placeUsage = () => {
  const slot = document.getElementById('usage-slot');
  if (slot && usageBox.parentNode !== slot) slot.appendChild(usageBox);
};
const showUsage = async () => {
  try {
    if (!auth.currentUser) { usageBox.style.display = 'none'; return; }
    if (document.hidden) return;
    const token = await auth.currentUser.getIdToken();
    const r = await fetch(RUN_API + '/my_usage', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
    const u = await r.json();
    if (!r.ok) { usageBox.style.display = 'none'; return; }
    lastUsage = u;
    if (!u.limited) {
      usageBox.textContent = '\u26a1 Fast lane ?';
      usageBox.title = 'What are Fast lane and AI?';
      usageBox.style.display = 'inline-block';
      placeUsage();
      return;
    }
    const small = window.innerWidth < 640;
    usageBox.textContent = (small ? '' : 'AI ') + u.ai + '/' + u.ai_max + ' \u00b7 ' + (small ? '' : 'Fast ') + u.fast + '/' + u.fast_max;
    usageBox.title = 'Click to see what Fast lane and AI mean';
    usageBox.style.display = 'inline-block';
    placeUsage();
  } catch (e) { /* the badge is optional */ }
};
auth.onAuthStateChanged(showUsage);
setInterval(placeUsage, 1000);
setInterval(showUsage, 20000);
