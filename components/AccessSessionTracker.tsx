'use client';

import { useEffect } from 'react';
import { useFirebaseAuth } from './AuthProvider';
import { isAuthorizedFirebaseUser } from '@/lib/authorized-emails';
import { logoutFirebase } from '@/lib/services/authService';
import { forgetAccessSession, sendAccessHeartbeat } from '@/lib/services/accessService';

const HEARTBEAT_MS = 3 * 60 * 1000;

// ส่ง heartbeat ระหว่างเปิดเว็บ เพื่อแสดงอุปกรณ์ที่ล็อกอินอยู่ และออกจากระบบเมื่อเครื่องนี้ถูกสั่งจากเครื่องอื่น
export function AccessSessionTracker() {
  const { user, loading, isFirebaseActive } = useFirebaseAuth();

  useEffect(() => {
    if (!isFirebaseActive || loading) return;
    if (!user) {
      // ออกจากระบบไม่ว่าทางไหน (รวมถึง token ถูกยกเลิก) ล็อกอินครั้งต่อไปจะได้ session ใหม่
      forgetAccessSession();
      return;
    }
    if (!isAuthorizedFirebaseUser(user)) return;

    let stopped = false;
    const beat = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      try {
        if (await sendAccessHeartbeat(user)) {
          stopped = true;
          window.alert('อุปกรณ์นี้ถูกสั่งออกจากระบบจากอุปกรณ์อื่น');
          await logoutFirebase();
        }
      } catch (error) {
        console.warn('Access heartbeat failed:', error);
      }
    };

    // รอให้คำขอ login (ถ้าเพิ่งล็อกอิน) ไปถึงก่อน จะได้ไม่นับการเข้าใช้งานซ้ำ
    const first = window.setTimeout(() => void beat(), 5000);
    const timer = window.setInterval(() => void beat(), HEARTBEAT_MS);
    const onVisible = () => void beat();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, loading, isFirebaseActive]);

  return null;
}
