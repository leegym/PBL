// 글 쓰기 화면

import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, StyleSheet, TouchableOpacity, KeyboardAvoidingView, Platform, ActivityIndicator, ScrollView, Image, Alert} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { createPost, BOARDS } from '../api/boardApi';
import { useAuth } from '../context/AuthContext';
import { boardCampusNotice } from '../constants/boardCampus';



const MAX_IMAGE = 5;

// allowedBoardId: 글 쓸 수 있는 캠퍼스 게시판 (내 집 정보 기준, 모르면 null → 둘 다 고를 수 있음)
export default function Write_Screen({ initialBoardId = 'gajwa', allowedBoardId = null, onSuccess, onCancel }) {
  // 통합게시판을 제외한 가좌동, 칠암동 게시판 목록
  const regionBoards = BOARDS.filter((b) => b.id !== 'all' && b.id !== 'listing');

  const { user, requireAuth } = useAuth();
  const [boardId, setBoardId] = useState(initialBoardId);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [selectedImages, setSelectedImages] = useState([]);

  // 게시판 작성 유효성 확인
  const formValid = Boolean(title.trim() && content.trim());

  useEffect(() => {
    if (initialBoardId && initialBoardId !== 'all') {
      setBoardId(initialBoardId);
    }
  }, [initialBoardId]);

  // 글 쓸 수 있는 게시판이 정해져 있으면 그 게시판으로
  const targetBoardId = allowedBoardId || boardId;

  // 이미지 업로드 모듈 확인
  const pickImagehandle = async () => {
  let ImagePicker;
  try {
    ImagePicker = require('expo-image-picker');
  } catch (err) {
    Alert.alert('알림', '이미지 모듈 없음.');
    return;
  }

  if (selectedImages.length >= MAX_IMAGE) {
    setErrorMsg(`사진은 최대 ${MAX_IMAGE}장까지 첨부할 수 있습니다.`);
    return;
  }

  // 이미지 접근 권한 받기
  const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permissionResult.granted) {
    Alert.alert('권한 필요', '사진을 첨부하려면 갤러리 접근 권한필요.');
    return;
  }

  const remainCount = MAX_IMAGE - selectedImages.length;

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true, 
    selectionLimit: remainCount,
    quality: 0.8,
  });

  // 선택한 이미지가 MAX_IMAGE를 초과한 경우
  if (!result.canceled && result.assets) {
    const combined = [...selectedImages, ...result.assets];
    if (combined.length > MAX_IMAGE) {
      setErrorMsg(`최대 ${MAX_IMAGE}장까지만 선택할 수 있어 나머지 초과분은 삭제`);
    } else if (errorMsg) {
      setErrorMsg('');
    }
    setSelectedImages(combined.slice(0, MAX_IMAGE));
  }
  };

  const removeImagehandle = (indexToRemove) => {
    setSelectedImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    if (errorMsg) setErrorMsg('');
  };

  const submithandle = async () => {
    if (isSubmitting) return;

    if (!title.trim()) return setErrorMsg('제목을 입력해주세요.');
    if (!content.trim()) return setErrorMsg('내용을 입력해주세요.');

    try {
      setErrorMsg('');
      setIsSubmitting(true);

      await createPost({
        user_id : user.id,
        campus: targetBoardId,
        post_type: 'free',
        title: title.trim(),
        content: content.trim(),
        images: selectedImages, 
        is_anonymous: isAnonymous
      });

      if (onSuccess) onSuccess();
    } catch (error) {
      console.error('글 작성 오류:', error);
      setErrorMsg(error.message || '글 작성 중 문제가 발생.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={onCancel}
          style={styles.closeButton}
          hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
        >
          <Feather name="x" size={24} color="#292929" />
        </TouchableOpacity>

        <Text style={styles.headerTitle}>글 쓰기</Text>

        <TouchableOpacity
          style={[
            styles.submitButton,
            !formValid && styles.submitButtonInactive,
          ]}
          onPress={submithandle}
          activeOpacity={0.7}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.submitButtonText}>완료</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* 미입력 시 안내 배너 */}
      {errorMsg ? (
        <View style={styles.errorBanner}>
          <Feather name="alert-circle" size={14} color="#C62917" />
          <Text style={styles.errorText}> {errorMsg}</Text>
        </View>
      ) : null}

      {/* 입력 폼 */}
      <ScrollView style={styles.formContainer} keyboardShouldPersistTaps="handled">
        {/* 가좌동 / 칠암동 지역 선택 */}
        <View style={styles.campusSelector}>
          <Text style={styles.campusLabel}>게시판 선택</Text>
          <View style={styles.campusGroup}>
            {regionBoards.map((board) => {
              const isSelected = targetBoardId === board.id;
              const isLocked = Boolean(allowedBoardId) && board.id !== allowedBoardId; // 내 집 정보 캠퍼스가 아닌 게시판
              return (
                <TouchableOpacity
                  key={board.id}
                  style={[styles.regionChip, isSelected && styles.regionChipSelected, isLocked && styles.regionChipLocked]}
                  onPress={() => {
                    if (isLocked) {
                      Alert.alert('글을 쓸 수 없어요', boardCampusNotice(allowedBoardId));
                      return;
                    }
                    setBoardId(board.id);
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[
                      styles.regionChipText,
                      isSelected && styles.regionChipTextSelected,
                    ]}
                  >
                    {board.region || board.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <TextInput
          style={styles.titleInput}
          placeholder="제목을 입력해주세요."
          placeholderTextColor="#A6A6A6"
          value={title}
          onChangeText={setTitle}
          maxLength={100}
        />

        <TextInput
          style={styles.contentInput}
          placeholder="친구들과 자유롭게 얘기해보세요."
          placeholderTextColor="#A6A6A6"
          value={content}
          onChangeText={(text) => {
            setContent(text);
            if (errorMsg) setErrorMsg('');
          }}
          multiline
          textAlignVertical="top"
        />

        {selectedImages.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.imagePreviewScroll}
            contentContainerStyle={styles.imagePreviewContainer}
          >
            {selectedImages.map((img, index) => (
              <View key={`${img.uri}-${index}`} style={styles.previewWrapper}>
                <Image source={{ uri: img.uri }} style={styles.previewImage} />
                <TouchableOpacity
                  style={styles.removeImageBtn}
                  onPress={() => removeImagehandle(index)}
                >
                  <Feather name="x" size={12} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        )}
      </ScrollView>

      {/* 하단 툴바 */}
      <View style={styles.bottomBar}>
        <View style={styles.toolIcons}>
          <TouchableOpacity style={styles.cameraBtn} onPress={pickImagehandle}>
            <Feather
              name="camera"
              size={20}
              color={selectedImages.length >= MAX_IMAGE ? '#CCCCCC' : '#737373'}
            />
            <Text style={styles.imageCountText}>
              {selectedImages.length}/{MAX_IMAGE}
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.anonymousToggle}
          activeOpacity={0.7}
          onPress={() => setIsAnonymous(!isAnonymous)}
        >
          <View style={[styles.checkbox, isAnonymous && styles.checkboxChecked]}>
            {isAnonymous && <Feather name="check" size={12} color="#FFFFFF" />}
          </View>
          <Text style={[styles.anonymousText, isAnonymous && styles.anonymousTextActive]}>
            익명
          </Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    zIndex: 10,
  },
  closeButton: { padding: 4 },
  headerTitle: { fontSize: 16, fontWeight: '700', color: '#292929' },
  submitButton: {
    backgroundColor: '#C62917',
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 16,
    minWidth: 56,
    alignItems: 'center',
  },
  submitButtonInactive: {
    backgroundColor: '#E0948B',
  },
  submitButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FDF2F0',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F5C6C0',
  },
  errorText: { color: '#C62917', fontSize: 12, fontWeight: '600' },
  formContainer: { flex: 1, paddingHorizontal: 16 },
  campusSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  campusLabel: { fontSize: 14, fontWeight: '600', color: '#737373' },
  campusGroup: { flexDirection: 'row', gap: 8 },
  regionChip: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 16,
    backgroundColor: '#F5F5F5',
  },
  regionChipSelected: { backgroundColor: '#C62917' },
  regionChipLocked: { opacity: 0.4 },
  regionChipText: { fontSize: 13, fontWeight: '600', color: '#737373' },
  regionChipTextSelected: { color: '#FFFFFF' },
  titleInput: {
    fontSize: 16,
    fontWeight: '600',
    color: '#292929',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  contentInput: {
    fontSize: 15,
    color: '#292929',
    lineHeight: 22,
    paddingTop: 16,
    minHeight: 180,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F2F2F2',
    backgroundColor: '#FFFFFF',
  },
  toolIcons: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  iconBtn: { padding: 4 },
  anonymousToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#A6A6A6',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxChecked: { backgroundColor: '#C62917', borderColor: '#C62917' },
  anonymousText: { fontSize: 13, fontWeight: '600', color: '#A6A6A6' },
  anonymousTextActive: { color: '#C62917' },
  imagePreviewScroll: {
    marginTop: 16,
    marginBottom: 24,
  },
  imagePreviewContainer: {
    gap: 10,
    paddingRight: 16,
  },
  previewWrapper: {
    position: 'relative',
    width: 84,
    height: 84,
  },
  previewImage: {
    width: 84,
    height: 84,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E6E6E6',
  },
  removeImageBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 4,
  },
  imageCountText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#737373',
  },
});