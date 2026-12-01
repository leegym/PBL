import React, { useEffect } from 'react';
import { View, StyleSheet, Platform, StatusBar } from 'react-native';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import Write_Screen from '../../components/Write_Screen';
import { useAuth } from '../../context/AuthContext';

export default function WriteScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { user, requireAuth } = useAuth();

  const rawCampus = Array.isArray(params.campus) ? params.campus[0] : params.campus;
  const initialBoardId =
    rawCampus && rawCampus !== 'all' ? rawCampus : (user && user.campus) || 'gajwa';

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  useEffect(() => {
    if (!user || !user.id) {
      requireAuth('게시글 작성');
      handleClose();
    }
  }, []);

  if (!user || !user.id) return null;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <Write_Screen
        initialBoardId={initialBoardId}
        onSuccess={handleClose}
        onCancel={handleClose}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44,
  },
});