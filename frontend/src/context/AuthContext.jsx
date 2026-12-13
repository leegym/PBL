import React, { createContext, useContext, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setCommonUserId } from '../constants/api';
import { setApiAuthUser, fetchMe } from '../api/boardApi';

const AuthContext = createContext(null);

const USER_STORAGE_KEY = '@eta_auth_user';
const GUEST_STORAGE_KEY = '@eta_auth_guest';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isGuest, setIsGuest] = useState(false);
  const [authReady, setAuthReady] = useState(false);

  // 앱 실행 시 저장된 세션 자동 복원
  useEffect(() => {
    async function restoreSession() {
      try {
        const savedUser = await AsyncStorage.getItem(USER_STORAGE_KEY);
        const savedGuest = await AsyncStorage.getItem(GUEST_STORAGE_KEY);

        if (savedUser) {
          const parsed = JSON.parse(savedUser);
          const actualUser = parsed?.user || parsed;
          setUser(actualUser);
          setIsGuest(false);
          setCommonUserId(actualUser?.id);
          // 스크랩·좋아요 목록을 DB 기준으로 맞춤 (서버가 꺼져 있어도 저장된 정보로 계속 사용)
          if (actualUser?.id) {
            fetchMe(actualUser.id)
              .then((fresh) => setUser((prev) => (prev && prev.id === fresh.id ? { ...prev, ...fresh } : prev)))
              .catch((e) => {
                // 다른 기기에서 탈퇴한 계정이면 로그아웃
                if (e.status === 404) logout();
                else console.log('회원 정보 새로고침 실패:', e.message);
              });
          }
        } else if (savedGuest === 'true') {
          setUser(null);
          setIsGuest(true);
          setCommonUserId('');
        }
      } catch (e) {
        console.log('세션 복원 실패:', e);
      } finally {
        setAuthReady(true);
      }
    }

    restoreSession();
  }, []);

  // 회원 정보가 바뀔 때마다(스크랩·좋아요 등) API 모듈에 알리고 기기에도 저장
  useEffect(() => {
    setApiAuthUser(user);
    if (user && user.id) {
      AsyncStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user)).catch((e) =>
        console.log('세션 저장 실패:', e)
      );
    }
  }, [user]);

  const loginSuccess = async (userData) => {
    const actualUser = userData?.user || userData;
    setUser(actualUser);
    setIsGuest(false);
    setCommonUserId(actualUser?.id);
    try {
      await AsyncStorage.setItem(USER_STORAGE_KEY, JSON.stringify(userData));
      await AsyncStorage.removeItem(GUEST_STORAGE_KEY);
    } catch (e) {
      console.log('세션 저장 실패:', e);
    }
  };

  const continueAsGuest = async () => {
    setUser(null);
    setIsGuest(true);
    setCommonUserId('');
    try {
      await AsyncStorage.setItem(GUEST_STORAGE_KEY, 'true');
      await AsyncStorage.removeItem(USER_STORAGE_KEY);
    } catch (e) {
      console.log('게스트 저장 실패:', e);
    }
  };

  const logout = async () => {
    setUser(null);
    setIsGuest(false);
    setCommonUserId('');
    try {
      await AsyncStorage.multiRemove([USER_STORAGE_KEY, GUEST_STORAGE_KEY]);
    } catch (e) {
      console.log('세션 삭제 실패:', e);
    }
  };

  const isLoggedIn = Boolean(user);

  // 로그인이 필요한 기능 막기: 로그인했으면 true, 아니면 안내창 띄우고 false
  const requireAuth = (featureName) => {
    if (user && user.id) return true;

    const msg = featureName
      ? `${featureName} 기능은 로그인 후 이용할 수 있습니다.`
      : '게스트 모드에서는 제한된 기능입니다. 로그인하시겠습니까?';

    Alert.alert('로그인 필요', msg, [
      { text: '취소', style: 'cancel' },
      // 게스트 상태를 풀면 _layout이 로그인 화면으로 보냄
      { text: '로그인하기', onPress: () => { logout(); } },
    ]);
    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        isLoggedIn,
        isGuest,
        authReady,
        loginSuccess,
        continueAsGuest,
        logout,
        requireAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}