import React, { createContext, useContext, useState, useEffect } from 'react';
import { Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { setApiAuthUser } from '../api/boardApi';
import { setCommonUserId } from '../constants/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const router = useRouter();
  const [user, setUserState] = useState(null);
  const [isGuest, setIsGuest] = useState(false);

  const syncBothApis = (userData) => {
    setApiAuthUser(userData);
    setCommonUserId(userData && userData.id ? userData.id : '');
  };

  const setUser = (updater) => {
    setUserState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      syncBothApis(next);
      return next;
    });
  };

  useEffect(() => {
    syncBothApis(user);
  }, [user]);

  const loginSuccess = (userData) => {
    syncBothApis(userData);
    setUserState(userData);
    setIsGuest(false);
  };

  const continueAsGuest = () => {
    syncBothApis(null);
    setUserState(null);
    setIsGuest(true);
  };

  const logout = () => {
    syncBothApis(null);
    setUserState(null);
    setIsGuest(false);
    router.replace('/login');
  };

  const requireAuth = (featureName) => {
    if (user && user.id) return true;

    const msg = featureName
      ? `${featureName} 기능은 로그인 후 이용할 수 있습니다.`
      : '게스트 모드에서는 제한된 기능입니다. 로그인하시겠습니까?';

    Alert.alert('로그인 필요', msg, [
      { text: '취소', style: 'cancel' },
      { text: '로그인하기', onPress: () => router.push('/login') },
    ]);
    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        setUser,
        isGuest,
        isLoggedIn: Boolean(user && user.id),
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

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth는 AuthProvider 내부에서 사용해야 합니다.');
  }
  return ctx;
};