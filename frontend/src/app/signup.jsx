import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  ScrollView,
  Platform,
  StatusBar,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { signupUser } from '../api/boardApi';
import { useAuth } from '../context/AuthContext';

// 이메일 형식: 아이디@도메인.최상위 (공백 없이, @는 하나, 점 뒤에 최소 1글자)
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export default function SignupScreen() {
  const router = useRouter();
  const { loginSuccess } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [nickname, setNickname] = useState('');
  const [campus, setCampus] = useState('gajwa');
  const [loading, setLoading] = useState(false);

  const handleSignup = async () => {
    if (loading) return;

    if (!email.trim() || !password || !nickname.trim()) {
      Alert.alert('알림', '모든 필수 항목을 입력해주세요.');
      return;
    }
    if (password !== passwordConfirm) {
      Alert.alert('알림', '비밀번호 확인이 일치하지 않습니다.');
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      Alert.alert('알림', '이메일을 example@gmail.com 형식으로 입력해주세요.');
      return;
    }

    try {
      setLoading(true);
      const newUser = await signupUser({
        email: email.trim(),
        password,
        nickname: nickname.trim(),
        campus,
      });
      loginSuccess(newUser);
      Alert.alert('가입 완료', `${newUser.nickname}님 환영합니다!`);
      router.replace('/');
    } catch (err) {
      Alert.alert('회원가입 실패', err.message || '입력 정보를 다시 확인해주세요.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Feather name="chevron-left" size={24} color="#292929" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>회원가입</Text>
        <View style={{ width: 32 }} />
      </View>

      <ScrollView contentContainerStyle={styles.form}>
        <Text style={styles.label}>이메일</Text>
        <TextInput
          style={styles.input}
          placeholder="example@gnu.ac.kr"
          placeholderTextColor="#A6A6A6"
          keyboardType="email-address"
          autoCapitalize="none"
          value={email}
          onChangeText={setEmail}
        />

        <Text style={styles.label}>비밀번호</Text>
        <TextInput
          style={styles.input}
          placeholder="비밀번호 입력"
          placeholderTextColor="#A6A6A6"
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <Text style={styles.label}>비밀번호 확인</Text>
        <TextInput
          style={styles.input}
          placeholder="비밀번호 재입력"
          placeholderTextColor="#A6A6A6"
          secureTextEntry
          value={passwordConfirm}
          onChangeText={setPasswordConfirm}
        />

        <Text style={styles.label}>닉네임 (중복 불가)</Text>
        <TextInput
          style={styles.input}
          placeholder="커뮤니티에서 사용할 닉네임"
          placeholderTextColor="#A6A6A6"
          value={nickname}
          onChangeText={setNickname}
        />

        <Text style={styles.label}>주 캠퍼스</Text>
        <View style={styles.campusRow}>
          <TouchableOpacity
            style={[styles.campusChip, campus === 'gajwa' && styles.campusChipActive]}
            onPress={() => setCampus('gajwa')}
          >
            <Text style={[styles.campusChipText, campus === 'gajwa' && styles.campusChipTextActive]}>
              가좌캠퍼스
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.campusChip, campus === 'chilam' && styles.campusChipActive]}
            onPress={() => setCampus('chilam')}
          >
            <Text style={[styles.campusChipText, campus === 'chilam' && styles.campusChipTextActive]}>
              칠암캠퍼스
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.submitBtn} onPress={handleSignup} disabled={loading}>
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.submitBtnText}>가입하기</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  backBtn: { padding: 4 },
  headerTitle: { fontSize: 16, fontWeight: '700', color: '#292929' },
  form: { padding: 20, paddingBottom: 40 },
  label: { fontSize: 13, fontWeight: '600', color: '#404040', marginBottom: 6, marginTop: 10 },
  input: {
    height: 46,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#292929',
    backgroundColor: '#FAFAFA',
  },
  campusRow: { flexDirection: 'row', gap: 10, marginTop: 4, marginBottom: 24 },
  campusChip: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FAFAFA',
  },
  campusChipActive: { borderColor: '#C62917', backgroundColor: '#FDF2F0' },
  campusChipText: { fontSize: 14, fontWeight: '600', color: '#737373' },
  campusChipTextActive: { color: '#C62917', fontWeight: '700' },
  submitBtn: {
    height: 48,
    backgroundColor: '#C62917',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});