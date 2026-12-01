import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import { useRouter } from 'expo-router';
import { loginUser } from '../api/boardApi';
import { useAuth } from '../context/AuthContext';

export default function LoginScreen() {
  const router = useRouter();
  const { loginSuccess, continueAsGuest } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (loading) return;
    if (!email.trim() || !password) {
      Alert.alert('알림', '이메일과 비밀번호를 모두 입력해주세요.');
      return;
    }

    try {
      setLoading(true);
      const userData = await loginUser({ email: email.trim(), password });
      loginSuccess(userData);
      router.replace('/');
    } catch (err) {
      Alert.alert('로그인 실패', err.message || '로그인 정보를 확인해주세요.');
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = () => {
    continueAsGuest();
    router.replace('/');
  };

  return (
    <View style={styles.screen}>
      <View style={styles.box}>
        <Text style={styles.title}>에타 자취</Text>
        <Text style={styles.subtitle}>자취생활 전반을 쉽게 관리해보세요!</Text>

        <TextInput
          style={styles.input}
          placeholder="이메일 입력"
          placeholderTextColor="#A6A6A6"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
        />

        <TextInput
          style={styles.input}
          placeholder="비밀번호 입력"
          placeholderTextColor="#A6A6A6"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <TouchableOpacity style={styles.loginBtn} onPress={handleLogin} disabled={loading}>
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.loginBtnText}>로그인</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity style={styles.signupBtn} onPress={() => router.push('/signup')}>
          <Text style={styles.signupBtnText}>회원가입</Text>
        </TouchableOpacity>
{/* 
        <View style={styles.dividerRow}>
          <View style={styles.divider} />
          <Text style={styles.dividerText}>또는</Text>
          <View style={styles.divider} />
        </View>

        <TouchableOpacity style={styles.guestBtn} onPress={handleGuest}>
          <Text style={styles.guestBtnText}>게스트로 사용하기</Text>
        </TouchableOpacity> */}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'android' ? 4 : 4,
  },
  box: { width: '100%' },
  title: { fontSize: 24, fontWeight: '800', color: '#292929', marginBottom: 6 },
  subtitle: { fontSize: 13, color: '#737373', marginBottom: 28 },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#292929',
    marginBottom: 12,
    backgroundColor: '#FAFAFA',
  },
  loginBtn: {
    height: 48,
    backgroundColor: '#C62917',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  loginBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  signupBtn: {
    height: 48,
    borderWidth: 1,
    borderColor: '#C62917',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  signupBtnText: { color: '#C62917', fontSize: 15, fontWeight: '700' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 20 },
  divider: { flex: 1, height: 1, backgroundColor: '#EEEEEE' },
  dividerText: { marginHorizontal: 10, fontSize: 12, color: '#A6A6A6' },
  guestBtn: {
    height: 46,
    backgroundColor: '#F5F5F5',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestBtnText: { color: '#595959', fontSize: 14, fontWeight: '600' },
});