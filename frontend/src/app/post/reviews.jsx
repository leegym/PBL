import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, TouchableOpacity, ActivityIndicator, Image, ScrollView, Modal, Dimensions, Pressable, Alert, Platform, StatusBar,KeyboardAvoidingView, TextInput} from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { fetchBuildingReviews, toggleReviewLike, checkReviewPermission, createBuildingReview, deleteBuildingReview } from '../../api/boardApi';
import { useAuth } from '../../context/AuthContext';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

const MAX_IMAGE = 5;


export default function BuildingReviewsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const {user,setUser,requireAuth} = useAuth();

  const buildingKey = Array.isArray(params.buildingKey) ? params.buildingKey[0] : params.buildingKey;
  const buildingName = Array.isArray(params.buildingName) ? params.buildingName[0] : params.buildingName || '일반원룸';
  const buildingAddress = Array.isArray(params.buildingAddress)? params.buildingAddress[0]: params.buildingAddress || '';
  const rawAddress = Array.isArray(params.rawAddress)? params.rawAddress[0] : params.rawAddress || params.buildingAddress ;

  const headerPlaceTitle =
    buildingName && buildingAddress
      ? `${buildingName}(${buildingAddress})`
      : buildingName || buildingAddress || '건물 리뷰';

  const [loading, setLoading] = useState(true);
  const [avgRating, setAvgRating] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);
  const [reviews, setReviews] = useState([]);

  // 작성권한 확인 및 리뷰
  const [checkingPermission, setcheckingPermission] = useState(false);
  const [writeModalVisible, setWriteModalVisible] = useState(false);
  const [rating, setRating] = useState(5);
  const [content, setContent] = useState('');
  const [selectedImages, setSelectedImages] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  // 첨부 사진 확대 모달 상태
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerImages, setViewerImages] = useState([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  const loadReviews = async () => {
    if (!buildingKey) {
      setLoading(false);
      return;
    }
    try {
      const data = await fetchBuildingReviews(buildingKey);
      setAvgRating(data.avgRating);
      setReviewCount(data.reviewCount);
      setReviews(data.reviews);
    } catch (err) {
      Alert.alert('오류', '리뷰 목록을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReviews();
  }, [buildingKey]);

  const handleWrite = async() =>{
    if (!requireAuth('건물 리뷰 작성')) return;
    if(checkingPermission) return;
    try{
      setcheckingPermission(true);
      const result = await checkReviewPermission(rawAddress,user.id);

      if(!result.canWrite) {
        Alert.alert('리뷰 작성 불가', result.message || '해당 주소로 된 계약서가 필요합니다.');
        return ;
      }
      setWriteModalVisible(true);
    }catch(err){
      Alert.alert('오류','리뷰 작성중 오류 발생');
    }finally{
      setcheckingPermission(false);
    }
  }

  const imageHandle = async () => {
    let ImagePicker;
    try {
      ImagePicker = require('expo-image-picker');
    } catch (err) {
      Alert.alert('알림', '이미지 모듈을 찾을 수 없음');
      return;
    }

    if (selectedImages.length >= MAX_IMAGE) {
      Alert.alert('알림', `사진은 최대 ${MAX_IMAGE}장까지 첨부할 수 있음`);
      return;
    }

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('권한 필요', '갤러리 접근 권한이 필요');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: MAX_IMAGE - selectedImages.length,
      quality: 0.8,
    });

    if (!result.canceled && result.assets) {
      setSelectedImages((prev) => [...prev, ...result.assets].slice(0, MAX_IMAGE));
    }
  };

  const removeSelectedImage = (targetIdx) => {
    setSelectedImages((prev) => prev.filter((_, idx) => idx !== targetIdx));
  };

  const handleSubmitReview = async () => {
    if (!requireAuth('건물 리뷰 작성')) return;
    if (submitting) return;
    if (!content.trim()) {
      Alert.alert('알림', '리뷰 내용을 입력해주세요.');
      return;
    }

    try {
      setSubmitting(true);
      await createBuildingReview({building_key: buildingKey,building_name: buildingName,building_address: buildingAddress,target_address: rawAddress, user_id: user.id,rating,content,images: selectedImages});
      setContent('');
      setRating(5);
      setSelectedImages([]);
      setWriteModalVisible(false);
      await loadReviews();
    } catch (err) {
      Alert.alert('작성 실패', err.message || '해당 주소로 된 계약서가 필요');
    } finally {
      setSubmitting(false);
    }
  };
  
  const handleLike = async (reviewId) => {
    if (!requireAuth('리뷰 좋아요')) return;
    try {
      const res = await toggleReviewLike(reviewId,user.id);
      setReviews((prev) =>
        prev.map((r) => (r.id === reviewId ? { ...r, like_count: res.like_count } : r))
      );
      if (res && Array.isArray(res.liked_review_ids)) {
        setUser((prev) => (prev ? { ...prev, liked_review_ids: res.liked_review_ids } : prev));
      }
    } catch (err) {
      Alert.alert('오류', err.message || '좋아요 처리에 실패했습니다.');
    }
  };

  const handleDeleteReview = (reviewId) => {
    if (!requireAuth('리뷰 삭제')) return;

    Alert.alert('리뷰 삭제', '작성한 리뷰를 삭제하시겠습니까?', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteBuildingReview(reviewId, user.id);
            setUser((prev) =>
              prev
                ? {
                    ...prev,
                    liked_review_ids: (prev.liked_review_ids || []).filter(
                      (rid) => Number(rid) !== Number(reviewId)
                    ),
                  }
                : prev
            );
            await loadReviews();
          } catch (err) {
            Alert.alert('오류', err.message || '리뷰 삭제에 실패했습니다.');
          }
        },
      },
    ]);
  };

  const openImageViewer = (images, index) => {
    setViewerImages(images);
    setViewerIndex(index);
    setViewerVisible(true);
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Feather name="chevron-left" size={24} color="#292929" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          건물 리뷰
        </Text>
        <TouchableOpacity onPress={handleWrite} style = {styles.wrtieButton} disabled = {checkingPermission}>
        {checkingPermission ? (
          <ActivityIndicator size= "small" color="#C62917"/>
        ):(
          <Text style={styles.writeButtonText}>작성</Text>  
        )}
      </TouchableOpacity>
      </View>

      {/* 건물 정보 및 평균 점수 요약 */}
      <View style={styles.summaryCard}>
        <Text style={styles.placeTitle} numberOfLines={2}>
          {headerPlaceTitle}
        </Text>
        <View style={styles.summaryRatingRow}>
          <Text style={styles.bigScore}>{avgRating.toFixed(1)}</Text>
          <View>
            <View style={styles.starRow}>
              {[1, 2, 3, 4, 5].map((num) => (
                <Text
                  key={num}
                  style={{
                    fontSize: 16,
                    color: num <= Math.round(avgRating) ? '#FFC939' : '#E0E0E0',
                  }}
                >
                  ★
                </Text>
              ))}
            </View>
            <Text style={styles.summaryCount}>총 {reviewCount}개의 건물 리뷰</Text>
          </View>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C62917" />
        </View>
      ) : (
        <FlatList
          data={reviews}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <View style={styles.reviewCard}>
                <View style ={styles.authorHeader}>
                    <Text style={styles.authorNickname}>{item.author}</Text>
                    <Text style={styles.metaText}>{item.createdAt}</Text>
                    <View style={{ flex: 1 }} />
                    {Boolean(user && item.user_id && Number(item.user_id) === Number(user.id)) && (
                      <TouchableOpacity
                        onPress={() => handleDeleteReview(item.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{ padding: 2 }}
                      >
                        <Feather name="trash-2" size={14} color="#A6A6A6" />
                      </TouchableOpacity>
                    )}
                </View>
              {/* 별점(1~5) 및 작성자/작성시간 */}
              <View style={styles.reviewMetaRow}>
                <View style={styles.starRow}>
                  {[1, 2, 3, 4, 5].map((num) => (
                    <Text
                      key={num}
                      style={{
                        fontSize: 14,
                        color: num <= item.rating ? '#FFC939' : '#E0E0E0',
                      }}
                    >
                      ★
                    </Text>
                  ))}
                  <Text style={styles.itemScoreText}>{item.rating}.0</Text>
                </View>
              </View>

              {/* 리뷰 내용 */}
              <Text style={styles.reviewContent}>{item.content}</Text>

              {/* 첨부 사진 */}
              {item.images && item.images.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.imageScroll}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {item.images.map((uri, idx) => (
                    <TouchableOpacity
                      key={`${uri}-${idx}`}
                      activeOpacity={0.9}
                      onPress={() => openImageViewer(item.images, idx)}
                    >
                      <Image source={{ uri }} style={styles.reviewImage} />
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}

              {/* 좋아요 버튼 */}
              <View style={styles.likeRow}>
                <TouchableOpacity
                  style={styles.likeButton}
                  onPress={() => handleLike(item.id)}
                  activeOpacity={0.7}
                >
                  {(() => {
                    const liked = Boolean(
                      user && Array.isArray(user.liked_review_ids) &&
                        user.liked_review_ids.map(Number).includes(Number(item.id))
                    );
                    return (
                      <>
                        <Feather name="thumbs-up" size={13} color={liked ? '#FFFFFF' : '#C62917'} style={liked ? { backgroundColor: '#C62917', borderRadius: 6, padding: 2 } : null} />
                        <Text style={styles.likeButtonText}>{item.like_count}</Text>
                      </>
                    );
                  })()}
                </TouchableOpacity>
              </View>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>등록된 건물 리뷰가 없습니다.</Text>
            </View>
          }
        />
      )}
      <Modal visible = {writeModalVisible} animationType='slide' onRequestClose={() => setWriteModalVisible(false)}>
        <KeyboardAvoidingView style = {styles.modalScreen} behavior= {Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style = {styles.header}>
            <TouchableOpacity onPress={() => setWriteModalVisible(false)} style = {styles.backButton}>
              <Feather name='x' size = {24} color="#292929"/>
            </TouchableOpacity>
            <Text style = {styles.headerTitle}>리뷰 작성</Text>
            <TouchableOpacity onPress={handleSubmitReview} style = {styles.submitButton} disabled = {submitting}>
              {submitting ? (
                <ActivityIndicator size = 'small' color = '#FFFFFF'/>
              ):(
                <Text style = {styles.submitButtonText}>완료</Text>
              )}
            </TouchableOpacity>
          </View>
          <ScrollView style={{ padding: 16 }} keyboardShouldPersistTaps="handled">
            <View style={styles.copiedPlaceBox}>
              <Text style={styles.copiedPlaceLabel}>인증된 계약서 건물 (자동 입력)</Text>
              <Text style={styles.copiedPlaceValue}>{headerPlaceTitle}</Text>
            </View>

            <View style={styles.ratingSelectBox}>
              <Text style={styles.ratingSelectLabel}>평점 선택</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[1, 2, 3, 4, 5].map((num) => (
                  <TouchableOpacity key={num} onPress={() => setRating(num)}>
                    <Text
                      style={{
                        fontSize: 28,
                        color: num <= rating ? '#FFC939' : '#E0E0E0',
                      }}
                    >
                      ★
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <TextInput
              style={styles.modalInput}
              placeholder="방음, 수압, 채광, 벌레 등 실제 거주 후기를 남겨주세요."
              placeholderTextColor="#A6A6A6"
              value={content}
              onChangeText={setContent}
              multiline
              textAlignVertical="top"
            />

            <TouchableOpacity style={styles.photoAttachButton} onPress={imageHandle}>
              <Feather name="camera" size={18} color="#595959" />
              <Text style={styles.photoAttachText}>사진 첨부 ({selectedImages.length}/{MAX_IMAGE})</Text>
            </TouchableOpacity>

            {selectedImages.length > 0 && (
              <ScrollView horizontal contentContainerStyle={{ gap: 10, marginTop: 14 }}>
                {selectedImages.map((img, idx) => (
                  <View key={`${img.uri}-${idx}`} style={styles.previewWrap}>
                    <Image source={{ uri: img.uri }} style={styles.reviewImage} />
                    <TouchableOpacity style={styles.removeImgBtn} onPress={() => removeSelectedImage(idx)}>
                      <Feather name="x" size={12} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      {/* 첨부 사진 전체화면 확대 모달 */}
      <Modal
        visible={viewerVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setViewerVisible(false)}
      >
        <View style={styles.modalBackground}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalCountText}>
              {viewerIndex + 1} / {viewerImages.length}
            </Text>
            <TouchableOpacity
              onPress={() => setViewerVisible(false)}
              style={styles.modalCloseBtn}
            >
              <Feather name="x" size={26} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            contentOffset={{ x: viewerIndex * SCREEN_WIDTH, y: 0 }}
            onMomentumScrollEnd={(e) => {
              const newIdx = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
              setViewerIndex(newIdx);
            }}
          >
            {viewerImages.map((uri, idx) => (
              <Pressable
                key={`viewer-${uri}-${idx}`}
                style={styles.modalImageSlide}
                onPress={() => setViewerVisible(false)}
              >
                <Image source={{ uri }} style={styles.modalFullImage} resizeMode="contain" />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44
  },
  modalScreen : {
    flex : 1,
    backgroundColor : '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44
  },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2'
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 16, fontWeight: '700', color: '#292929' },
  wrtieButton :{
    backgroundColor : "#FDF2F0",
    paddingHorizontal : 12,
    paddingVertical : 6,
    borderRadius : 14,
    borderWidth : 1,
    borderColor : '#F5C260',
    minWidth : 50,
    alignItems : 'center'
  },
  writeButtonText : {fontSize : 12, fontWeight :'700', color : '#C62917'},
  summaryCard: {
    padding: 16,
    backgroundColor: '#FAFAFA',
    borderBottomWidth: 1,
    borderBottomColor: '#EAEAEA'
  },
  placeTitle: { fontSize: 15, fontWeight: '700', color: '#292929', marginBottom: 10 },
  summaryRatingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bigScore: { fontSize: 30, fontWeight: '800', color: '#292929' },
  starRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  summaryCount: { fontSize: 12, color: '#737373', marginTop: 2 },
  listContent: { paddingBottom: 40 },
  reviewCard: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  reviewPlaceBadge: {
    fontSize: 12,
    fontWeight: '600',
    color: '#737373',
    marginBottom: 6,
  },
  reviewMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  itemScoreText: { fontSize: 12, fontWeight: '700', color: '#292929', marginLeft: 4 },
  authorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  authorNickname: {
    fontSize: 13,
    fontWeight: '700',
    color: '#292929',
  },
  metaText: { fontSize: 13, fontWeight : '500', color: '#060000' },
  reviewContent: { fontSize: 14, color: '#292929', lineHeight: 20, marginBottom: 10 },
  imageScroll: { marginBottom: 10 },
  reviewImage: {
    width: 96,
    height: 96,
    borderRadius: 8,
    backgroundColor: '#F5F5F5',
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  likeRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  likeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FDF2F0',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  likeButtonText: { fontSize: 12, fontWeight: '600', color: '#C62917' },
  emptyBox: { paddingVertical: 60, alignItems: 'center' },
  emptyText: { fontSize: 14, color: '#A6A6A6' },
  submitButton: {
    backgroundColor: '#C62917',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    minWidth: 52,
    alignItems: 'center'
  },
  submitButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  copiedPlaceBox: {
    backgroundColor: '#F9F9F9',
    padding: 12,
    borderRadius: 8,
    marginBottom: 16
  },
  copiedPlaceLabel: { fontSize: 11, color: '#737373', marginBottom: 4 },
  copiedPlaceValue: { fontSize: 14, fontWeight: '700', color: '#292929' },
  ratingSelectBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    marginBottom: 12
  },
  ratingSelectLabel: { fontSize: 14, fontWeight: '600', color: '#292929' },
  modalInput: {
    minHeight: 160,
    fontSize: 15,
    color: '#292929',
    lineHeight: 22,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    marginBottom: 14
  },
  photoAttachButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#F5F5F5'
  },
  photoAttachText: { fontSize: 13, fontWeight: '600', color: '#595959' },
  previewWrap: { position: 'relative' },
  removeImgBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center'
  },
  modalBackground: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center'
  },
  modalHeader: {
    position: 'absolute',
    top: 50,
    left: 0,
    right: 0,
    zIndex: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20
  },
  modalCountText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  modalCloseBtn: { padding: 6 },
  modalImageSlide: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center'
  },
  modalFullImage: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT * 0.75
  },
});