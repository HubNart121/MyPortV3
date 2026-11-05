import {
  signInWithPopup,
  signOut as firebaseSignOut,
  User,
} from 'firebase/auth';
import { auth, googleProvider, isFirebaseConfigured } from '../firebase';
import { isAuthorizedFirebaseUser } from '../authorized-emails';
import { recordAccessLogout, recordDeniedLogin, sendAccessHeartbeat } from './accessService';

// บันทึกการเข้าถึงต้องไม่ทำให้ล็อกอิน/ออกจากระบบล้มเหลว
async function bestEffort(task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.warn('Access log failed:', error);
  }
}

async function requireAllowedUser(user: User): Promise<User> {
  if (isAuthorizedFirebaseUser(user)) {
    await bestEffort(() => sendAccessHeartbeat(user, true));
    return user;
  }
  await bestEffort(() => recordDeniedLogin(user));
  if (auth) await firebaseSignOut(auth);
  throw new Error('บัญชีนี้ไม่ได้รับอนุญาตให้เข้าใช้งานระบบ');
}

export async function loginWithGoogle(): Promise<User | null> {
  if (!isFirebaseConfigured || !auth) {
    throw new Error('Firebase Auth ยังไม่ได้ตั้งค่าใน environment variables');
  }
  const result = await signInWithPopup(auth, googleProvider);
  return requireAllowedUser(result.user);
}

export async function logoutFirebase(): Promise<void> {
  if (auth) {
    const user = auth.currentUser;
    if (user && isAuthorizedFirebaseUser(user)) await bestEffort(() => recordAccessLogout(user));
    await firebaseSignOut(auth);
  }
}
