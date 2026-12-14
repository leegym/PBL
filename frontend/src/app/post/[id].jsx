import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Dimensions,
  Pressable,
} from 'react-native';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  postDetail,
  likePost,
  scrap_toggle,
  add_comment,
  toggleCommentLike,
  deleteComment,
  deletePost,
  listingDetail,
} from '../../api/boardApi';
import CommentItem from '../../components/board/CommentItem';
import { useAuth } from '../../context/AuthContext';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export default function PostDetailScreen() {
  const { id, type } = useLocalSearchParams();
  const isListing = type === 'listing';

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const inputRef = useRef(null);
  const { user, setUser, requireAuth } = useAuth();

  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [commentText, setCommentText] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [replyTarget, setReplyTarget] = useState(null);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardOpen(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardOpen(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const targetPostId = post && post.id ? post.id : Array.isArray(id) ? id[0] : id;

  // 일반 게시글은 user.scrap_post_ids, 매물은 user.scrap_listing_ids 기준 (둘 다 DB에 저장)
  const scrapIds = user ? (isListing ? user.scrap_listing_ids : user.scrap_post_ids) : null;
  const isScrapped = Boolean(
    Array.isArray(scrapIds) && scrapIds.map(Number).includes(Number(targetPostId))
  );

  const isLiked =
    !isListing &&
    Boolean(
      user &&
        Array.isArray(user.liked_post_ids) &&
        user.liked_post_ids.map(Number).includes(Number(targetPostId))
    );

  // 본인 작성 글 여부 (앱 재실행 후에도 DB user_id 기준으로 정확히 판별)
  const isMine =
    !isListing &&
    Boolean(user && post && post.user_id && Number(post.user_id) === Number(user.id));

  const load_post = async () => {
    try {
      const data = isListing ? await listingDetail(id) : await postDetail(id);
      setPost(data);
    } catch (error) {
      Alert.alert('오류', '게시글을 불러올 수 없습니다.');
      router.back();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load_post();
  }, [id]);

  // 공감 토글
  const likehandle = async () => {
    if (!post) return;
    if (!requireAuth('공감')) return;

    try {
      const res = await likePost(post.id, user.id);
      const nextLikes =
        typeof res === 'number' ? res : res && res.like_count !== undefined ? res.like_count : post.like_count;

      setPost((prev) => (prev ? { ...prev, like_count: nextLikes } : prev));
      if (res && Array.isArray(res.liked_post_ids)) {
        setUser((prev) => (prev ? { ...prev, liked_post_ids: res.liked_post_ids } : prev));
      }
    } catch (err) {
      Alert.alert('오류', err.message || '공감 처리에 실패했습니다.');
    }
  };

  // 스크랩 토글
  const scraphandle = async () => {
    if (!requireAuth('스크랩')) return;

    try {
      const res = await scrap_toggle(targetPostId, user.id, isListing);

      if (isListing) {
        setUser((prev) =>
          prev ? { ...prev, scrap_listing_ids: res.scrap_listing_ids || [] } : prev
        );
        setPost((prev) => (prev ? { ...prev, isScrapped: res.scrapped } : prev));
      } else {
        setUser((prev) =>
          prev ? { ...prev, scrap_post_ids: res.scrap_post_ids || [] } : prev
        );
        setPost((prev) => (prev ? { ...prev, isScrapped: res.scrapped } : prev));
      }
    } catch (err) {
      Alert.alert('오류', err.message || '스크랩 처리에 실패했습니다.');
    }
  };

  // 대댓글 대상 지정
  const replyhandle = (targetComment) => {
    if (replyTarget && replyTarget.id === targetComment.id) {
      setReplyTarget(null);
    } else {
      setReplyTarget(targetComment);
      if (inputRef.current) {
        inputRef.current.focus();
      }
    }
  };

  // 댓글 추가
  const addcommenthandle = async () => {
    if (!requireAuth('댓글 작성')) return;
    if (!commentText.trim() || !post) return;

    try {
      await add_comment(post.id, {
        user_id: user.id,
        content: commentText,
        isAnonymous,
        parentId: replyTarget ? replyTarget.id : null,
      });

      setCommentText('');
      setReplyTarget(null);
      await load_post();
    } catch (error) {
      Alert.alert('오류', error.message || '댓글 작성에 실패했습니다.');
    }
  };

  // 댓글 좋아요
  const commentLikeHandle = async (targetComment) => {
    if (!requireAuth('댓글 좋아요')) return;

    try {
      const res = await toggleCommentLike(targetComment.id, user.id);
      if (res && Array.isArray(res.liked_comment_ids)) {
        setUser((prev) => (prev ? { ...prev, liked_comment_ids: res.liked_comment_ids } : prev));
      }
      setPost((prev) => {
        if (!prev || !Array.isArray(prev.comments)) return prev;
        return {
          ...prev,
          comments: prev.comments.map((c) =>
            c.id === targetComment.id
              ? { ...c, like_count: res.like_count, isLiked: res.liked }
              : c
          ),
        };
      });
    } catch (err) {
      Alert.alert('오류', err.message || '댓글 좋아요에 실패했습니다.');
    }
  };

  // 내 댓글 삭제
  const commentDeleteHandle = (targetComment) => {
    if (!requireAuth('댓글 삭제')) return;

    Alert.alert('댓글 삭제', '댓글을 삭제하시겠습니까?', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteComment(targetComment.id, user.id);
            if (replyTarget && replyTarget.id === targetComment.id) setReplyTarget(null);
            await load_post();
          } catch (err) {
            Alert.alert('오류', err.message || '댓글 삭제에 실패했습니다.');
          }
        },
      },
    ]);
  };

  // 게시글 삭제
  const deletehandle = () => {
    if (!post || !isMine) return;

    Alert.alert('게시글 삭제', '게시글을 정말 삭제하시겠습니까?', [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제',
        style: 'destructive',
        onPress: async () => {
          try {
            await deletePost(post.id, user.id);
            setUser((prev) =>
              prev
                ? {
                    ...prev,
                    scrap_post_ids: (prev.scrap_post_ids || []).filter(
                      (pid) => Number(pid) !== Number(post.id)
                    ),
                    liked_post_ids: (prev.liked_post_ids || []).filter(
                      (pid) => Number(pid) !== Number(post.id)
                    ),
                  }
                : prev
            );
            router.back();
          } catch (error) {
            Alert.alert('오류', '게시글 삭제에 실패했습니다.');
          }
        },
      },
    ]);
  };

  const openImageViewer = (index) => {
    setViewerIndex(index);
    setViewerVisible(true);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ headerShown: false }} />
        <ActivityIndicator size="large" color="#FF5A36" />
      </View>
    );
  }
  if (!post) return null;

  const raw_images = Array.isArray(post.images)
    ? post.images
    : Array.isArray(post.image)
    ? post.image
    : [];
  const postImages = raw_images
    .map((item) => (typeof item === 'string' ? item : item && item.uri))
    .filter(Boolean);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior="padding"
    >
      <Stack.Screen options={{ headerShown: false }} />

      {/* 상단 헤더 */}
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Feather name="chevron-left" size={24} color="#292929" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{post.boardName} 게시판</Text>
        <View style={styles.headerSideButton}>
          {isMine && (
            <TouchableOpacity onPress={deletehandle}>
              <Feather name="trash-2" size={20} color="#C62917" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          isListing && { paddingBottom: 24 + insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.postBox}>
          {isListing ? (
            <View style={styles.listingDetailWrap}>
              <View style={styles.listingBadgeRow}>
                <View style={styles.listingCampusBadge}>
                  <Text style={styles.listingCampusBadgeText}>{post.campusText}</Text>
                </View>
                <View style={styles.listingSubBadge}>
                  <Text style={styles.listingSubBadgeText}>{post.dongText}</Text>
                </View>
                <View style={styles.listingSubBadge}>
                  <Text style={styles.listingSubBadgeText}>{post.roomTypeText}</Text>
                </View>
              </View>

              <Text style={styles.title}>{post.buildingName}</Text>
              <TouchableOpacity
                style={styles.reviewScoreBox}
                activeOpacity={0.75}
                onPress={() =>
                  router.push({
                    pathname: '/post/reviews',
                    params: {
                      buildingKey: post.building_key,
                      buildingName:
                        post.building_name && post.building_name !== '일반원룸'
                          ? post.building_name
                          : '일반 원룸',
                      buildingAddress: post.jibunAddress || post.roadAddress || post.address,
                      rawAddress: post.rawAddress || post.address,
                    },
                  })
                }
              >
                <View style={styles.reviewScoreLeft}>
                  <View style={styles.starRow}>
                    {[1, 2, 3, 4, 5].map((num) => (
                      <Text
                        key={num}
                        style={{
                          fontSize: 15,
                          color: num <= Math.round(post.avgRating || 0) ? '#FFC939' : '#E0E0E0',
                        }}
                      >
                        ★
                      </Text>
                    ))}
                  </View>
                  <Text style={styles.reviewScoreNumber}>
                    {post.reviewCount > 0 ? `${post.avgRating.toFixed(1)} / 5.0` : '평점 없음'}
                  </Text>
                  <Text style={styles.reviewCountLabel}>(리뷰 {post.reviewCount || 0}개)</Text>
                </View>

                <View style={styles.reviewLinkRight}>
                  <Text style={styles.reviewLinkText}>리뷰 보기</Text>
                  <Feather name="chevron-right" size={16} color="#C62917" />
                </View>
              </TouchableOpacity>

              <View style={styles.priceCard}>
                <View style={styles.priceCardItem}>
                  <Text style={styles.priceCardLabel}>보증금</Text>
                  <Text style={styles.priceCardValue}>{post.depositText}</Text>
                </View>
                <View style={styles.priceCardDivider} />
                <View style={styles.priceCardItem}>
                  <Text style={styles.priceCardLabel}>월세</Text>
                  <Text style={styles.priceCardValue}>{post.monthlyRentText}</Text>
                </View>
                <View style={styles.priceCardDivider} />
                <View style={styles.priceCardItem}>
                  <Text style={styles.priceCardLabel}>관리비</Text>
                  <Text style={styles.priceCardValue}>{post.maintenanceFeeText}</Text>
                </View>
              </View>

              {postImages.length === 1 && (
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() => openImageViewer(0)}
                  style={styles.singleImageWrapper}
                >
                  <Image source={{ uri: postImages[0] }} style={styles.singleImage} />
                </TouchableOpacity>
              )}

              {postImages.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.multiImageScroll}
                  contentContainerStyle={styles.multiImageContainer}
                >
                  {postImages.map((uri, idx) => (
                    <TouchableOpacity
                      key={`${uri}-${idx}`}
                      activeOpacity={0.9}
                      onPress={() => openImageViewer(idx)}
                      style={styles.multiImageWrapper}
                    >
                      <Image source={{ uri }} style={styles.multiImage} />
                      <View style={styles.imageIndexBadge}>
                        <Text style={styles.imageIndexText}>
                          {idx + 1}/{postImages.length}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}

              <Text style={styles.sectionHeading}>매물 설명</Text>
              <Text style={styles.content}>{post.descriptionText}</Text>

              <Text style={styles.sectionHeading}>매물 정보</Text>
              <View style={styles.specTable}>
                <View style={styles.specRow}>
                  <Text style={styles.specLabel}>캠퍼스 / 동</Text>
                  <Text style={styles.specValue}>
                    {post.campusText} · {post.dongText}
                  </Text>
                </View>
                <View style={styles.specRow}>
                  <Text style={styles.specLabel}>방 종류</Text>
                  <Text style={styles.specValue}>{post.roomTypeText}</Text>
                </View>
                <View style={styles.specRow}>
                  <Text style={styles.specLabel}>전용면적</Text>
                  <Text style={styles.specValue}>{post.areaText}</Text>
                </View>
                <View style={styles.specRow}>
                  <Text style={styles.specLabel}>해당 층수</Text>
                  <Text style={styles.specValue}>{post.floorText}</Text>
                </View>
                {post.roadAddress ? (
                  <View style={styles.specRow}>
                    <Text style={styles.specLabel}>도로명주소</Text>
                    <Text style={styles.specValue}>{post.roadAddress}</Text>
                  </View>
                ) : null}
                <View style={[styles.specRow, { borderBottomWidth: 0 }]}>
                  <Text style={styles.specLabel}>{post.roadAddress ? '지번주소' : '주소'}</Text>
                  <Text style={styles.specValue}>{post.jibunAddress || post.address}</Text>
                </View>
              </View>

              <Text style={styles.sectionHeading}>옵션 정보</Text>
              {post.optionList && post.optionList.length > 0 ? (
                <View style={styles.optionChipWrap}>
                  {post.optionList.map((opt, idx) => (
                    <View key={`${opt}-${idx}`} style={styles.optionChip}>
                      <Text style={styles.optionChipText}>{opt}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.emptyInfoText}>등록된 옵션 정보가 없습니다.</Text>
              )}
            </View>
          ) : (
            <>
              <View style={styles.authorRow}>
                <View style={styles.avatar}>
                  <Feather name="user" size={18} color="#FFFFFF" />
                </View>
                <View>
                  <Text style={styles.authorName}>{post.author.trim()}</Text>
                  <Text style={styles.createdAt}>{post.createdAt.trim()}</Text>
                </View>
              </View>

              <Text style={styles.title}>{post.title.trim()}</Text>
              <Text style={styles.content}>{post.content.trim()}</Text>

              {postImages.length === 1 && (
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={() => openImageViewer(0)}
                  style={styles.singleImageWrapper}
                >
                  <Image source={{ uri: postImages[0] }} style={styles.singleImage} />
                </TouchableOpacity>
              )}

              {postImages.length > 1 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.multiImageScroll}
                  contentContainerStyle={styles.multiImageContainer}
                >
                  {postImages.map((uri, idx) => (
                    <TouchableOpacity
                      key={`${uri}-${idx}`}
                      activeOpacity={0.9}
                      onPress={() => openImageViewer(idx)}
                      style={styles.multiImageWrapper}
                    >
                      <Image source={{ uri }} style={styles.multiImage} />
                      <View style={styles.imageIndexBadge}>
                        <Text style={styles.imageIndexText}>
                          {idx + 1}/{postImages.length}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              )}
            </>
          )}

          {!isListing && (
            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Feather name="thumbs-up" size={13} color="#F91F15" />
                <Text style={[styles.statText, { color: '#F91F15' }]}>{post.like_count}</Text>
              </View>
              <View style={styles.statItem}>
                <Feather name="message-circle" size={13} color="#0CA5AF" />
                <Text style={[styles.statText, { color: '#0CA5AF' }]}>{post.commentCount}</Text>
              </View>
            </View>
          )}

          {/* 공감 / 스크랩 버튼 (isLiked, isScrapped 상태 정확히 연결) */}
          <View style={styles.actionRow}>
            {!isListing && (
              <TouchableOpacity style={styles.actionButton} onPress={likehandle}>
                <Feather
                  name="thumbs-up"
                  size={14}
                  color={isLiked ? '#F91F15' : '#737373'}
                />
                <Text style={[styles.actionButtonText, isLiked && { color: '#F91F15' }]}>
                  {isLiked ? '공감됨' : '공감'}
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.actionButton} onPress={scraphandle}>
              <Feather
                name="bookmark"
                size={14}
                color={isScrapped ? '#FFC939' : '#737373'}
              />
              <Text style={[styles.actionButtonText, isScrapped && { color: '#D49B00' }]}>
                {isScrapped ? '스크랩됨' : '스크랩'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {!isListing && (
          <View style={styles.commentList}>
            {post.comments && post.comments.length > 0 ? (
              post.comments.map((c) => (
                <CommentItem
                  key={c.id}
                  comment={c}
                  onReplyPress={replyhandle}
                  onLikePress={commentLikeHandle}
                  onDeletePress={commentDeleteHandle}
                  isMine={Boolean(user && c.user_id && Number(c.user_id) === Number(user.id))}
                  isReplyTarget={Boolean(replyTarget && replyTarget.id === c.id)}
                />
              ))
            ) : (
              <View style={styles.emptyComments}>
                <Text style={styles.emptyCommentsText}>첫 번째 댓글을 남겨보세요.</Text>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {replyTarget && (
        <View style={styles.replyBanner}>
          <Text style={styles.replyBannerText}>
            <Text style={{ fontWeight: '700', color: '#FF5A36' }}>{replyTarget.author}</Text>
            님에게 대댓글 입력하세요.
          </Text>
          <TouchableOpacity onPress={() => setReplyTarget(null)}>
            <Feather name="x" size={16} color="#737373" />
          </TouchableOpacity>
        </View>
      )}

      {!isListing && (
        <View
          style={[
            styles.inputBar,
            { paddingBottom: keyboardOpen ? 8 : Math.max(insets.bottom, 8) + 4 },
          ]}
        >
          <TouchableOpacity
            style={styles.anonCheck}
            onPress={() => setIsAnonymous(!isAnonymous)}
          >
            <Feather
              name="check-square"
              size={16}
              color={isAnonymous ? '#FF5A36' : '#C4C4C4'}
            />
            <Text style={[styles.anonText, isAnonymous && { color: '#FF5A36' }]}>익명</Text>
          </TouchableOpacity>

          <TextInput
            ref={inputRef}
            style={styles.input}
            placeholder={replyTarget ? '대댓글을 입력하세요.' : '댓글을 입력하세요.'}
            placeholderTextColor="#A6A6A6"
            value={commentText}
            onChangeText={setCommentText}
          />

          <TouchableOpacity style={styles.sendButton} onPress={addcommenthandle}>
            <Feather name="send" size={18} color="#FF5A36" />
          </TouchableOpacity>
        </View>
      )}

      <Modal
        visible={viewerVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setViewerVisible(false)}
      >
        <View style={styles.modalBackground}>
          <View style={[styles.modalHeader, { top: insets.top + 12 }]}>
            <Text style={styles.modalCountText}>
              {viewerIndex + 1} / {postImages.length}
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
            {postImages.map((uri, idx) => (
              <Pressable
                key={`modal-${uri}-${idx}`}
                style={styles.modalImageSlide}
                onPress={() => setViewerVisible(false)}
              >
                <Image
                  source={{ uri }}
                  style={styles.modalFullImage}
                  resizeMode="contain"
                />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FFFFFF' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  headerSideButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButton: { padding: 4 },
  headerTitle: { fontSize: 16, fontWeight: '700', color: '#292929', textAlign: 'center' },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: 24 },
  postBox: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
  },
  listingDetailWrap: { marginBottom: 8 },
  listingBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  listingCampusBadge: {
    backgroundColor: '#FDF2F0',
    borderWidth: 1,
    borderColor: '#F5C6C0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  listingCampusBadgeText: { fontSize: 11, fontWeight: '700', color: '#C62917' },
  listingSubBadge: {
    backgroundColor: '#F5F5F5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  listingSubBadgeText: { fontSize: 11, fontWeight: '600', color: '#595959' },
  priceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAFAFA',
    borderWidth: 1,
    borderColor: '#EAEAEA',
    borderRadius: 10,
    paddingVertical: 14,
    marginTop: 4,
    marginBottom: 18,
  },
  priceCardItem: { flex: 1, alignItems: 'center', gap: 4 },
  priceCardDivider: { width: 1, height: 28, backgroundColor: '#E6E6E6' },
  priceCardLabel: { fontSize: 12, color: '#737373', fontWeight: '500' },
  priceCardValue: { fontSize: 15, fontWeight: '700', color: '#292929' },
  sectionHeading: { fontSize: 14, fontWeight: '700', color: '#292929', marginBottom: 8 },
  specTable: {
    borderWidth: 1,
    borderColor: '#F0F0F0',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    marginBottom: 18,
  },
  specRow: {
    flexDirection: 'row',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F5F5',
  },
  specLabel: { width: 88, fontSize: 13, color: '#737373', fontWeight: '500' },
  specValue: { flex: 1, fontSize: 13, color: '#292929', fontWeight: '500' },
  optionChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 18 },
  optionChip: {
    backgroundColor: '#F5F5F5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  optionChipText: { fontSize: 12, color: '#404040', fontWeight: '600' },
  emptyInfoText: { fontSize: 13, color: '#A6A6A6', marginBottom: 18 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#D6D6D6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorName: { fontSize: 14, fontWeight: '700', color: '#292929' },
  createdAt: { fontSize: 12, color: '#A6A6A6', marginTop: 2 },
  title: { fontSize: 18, fontWeight: '700', color: '#292929', marginBottom: 8 },
  content: { fontSize: 15, color: '#292929', lineHeight: 22, marginBottom: 16 },
  reviewScoreBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  reviewScoreLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  starRow: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  reviewScoreNumber: { fontSize: 14, fontWeight: '700', color: '#292929' },
  reviewCountLabel: { fontSize: 12, color: '#737373', fontWeight: '500' },
  reviewLinkRight: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  reviewLinkText: { fontSize: 12, fontWeight: '700', color: '#C62917' },
  singleImageWrapper: {
    width: '100%',
    height: 260,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#F5F5F5',
    borderWidth: 1,
    borderColor: '#EAEAEA',
    marginBottom: 16,
  },
  singleImage: { width: '100%', height: '100%', resizeMode: 'cover' },
  multiImageScroll: { marginBottom: 16 },
  multiImageContainer: { gap: 10, paddingRight: 8 },
  multiImageWrapper: {
    position: 'relative',
    width: 210,
    height: 210,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#F5F5F5',
    borderWidth: 1,
    borderColor: '#EAEAEA',
  },
  multiImage: { width: '100%', height: '100%', resizeMode: 'cover' },
  imageIndexBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  imageIndexText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  statItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statText: { fontSize: 12, fontWeight: '600' },
  actionRow: { flexDirection: 'row', gap: 8, marginLeft: -8 },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F9F9F9',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  actionButtonText: { fontSize: 12, fontWeight: '600', color: '#737373' },
  commentList: { flex: 1 },
  emptyComments: { padding: 32, alignItems: 'center' },
  emptyCommentsText: { color: '#A6A6A6', fontSize: 13 },
  replyBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#FFF5F2',
    borderTopWidth: 1,
    borderTopColor: '#FFE0D6',
  },
  replyBannerText: { fontSize: 12, color: '#595959' },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: '#F2F2F2',
    backgroundColor: '#FFFFFF',
  },
  anonCheck: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 8 },
  anonText: { fontSize: 12, fontWeight: '600', color: '#A6A6A6' },
  input: {
    flex: 1,
    minHeight: 38,
    backgroundColor: '#F5F5F5',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: Platform.OS === 'android' ? 6 : 8,
    fontSize: 14,
    color: '#292929',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  sendButton: { padding: 8, marginLeft: 4 },
  modalBackground: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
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
    paddingHorizontal: 20,
  },
  modalCountText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  modalCloseBtn: { padding: 6 },
  modalImageSlide: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalFullImage: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT * 0.75 },
});