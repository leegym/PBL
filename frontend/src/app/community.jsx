// 게시판 화면

import React, { useState, useEffect, useCallback } from 'react';
import { View, FlatList, StyleSheet, TouchableOpacity, Text, Pressable, Platform, StatusBar, Alert } from 'react-native';
import { useRouter, Stack, useFocusEffect } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import PostItem from '../components/board/PostItem';
import { fetchPosts, BOARDS, MENU } from '../api/boardApi';
import { useLocalSearchParams } from 'expo-router';
import { BottomBar } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { boardCampusNotice, useBoardCampus } from '../constants/boardCampus';

export default function BoardIndexScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { user, requireAuth } = useAuth();
  const boardCampus = useBoardCampus(user); // 글 쓸 수 있는 캠퍼스 게시판 (내 집 정보 기준)

  const [selectedCategory, setSelectedCategory] = useState('all');
  const [sortBy, setSortBy] = useState('latest');
  const [posts, setPosts] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const allMenus = [...BOARDS, ...MENU];
  const currentMenu = allMenus.find((m) => m.id === selectedCategory) || BOARDS[0];

  const load_posts = async (category, sortOption) => {
    try {
      const data = await fetchPosts(category, sortOption);
      setPosts(Array.isArray(data) ? data : []); 
    } catch (error) {
      console.error('목록 불러오기 실패:', error);
    }
  };

  useEffect(() => {
    if (params.part === 'campus') {
      setSelectedCategory('all');     // 통합게시판 탭으로 전환
    }
  }, [params.part]);

  // 게시판 카테고리나 정렬 옵션이 바뀔 때마다 즉시 재조회
  useEffect(() => {
    load_posts(selectedCategory, sortBy);
  }, [selectedCategory, sortBy]);

  // 상세 화면에서 좋아요를 누르거나 새 글을 쓰고 돌아왔을 때도 현재 정렬 기준으로 갱신
  useFocusEffect(
    useCallback(() => {
      load_posts(selectedCategory, sortBy);
    }, [selectedCategory, sortBy, user])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load_posts(selectedCategory, sortBy);
    setRefreshing(false);
  };

  const handleSelectMenu = (categoryId) => {
    if ((categoryId === 'scrap' || categoryId === 'myPosts') && !requireAuth(categoryId === 'scrap' ? '스크랩 목록' : '내가 쓴 글')) {
      setIsSidebarOpen(false);
      return;
    }
    setSelectedCategory(categoryId);
    setIsSidebarOpen(false);
  };

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* 상단 커스텀 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Feather name="chevron-left" size={24} color="#292929" />
        </TouchableOpacity>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>{currentMenu.name}</Text>
        </View>

        <TouchableOpacity
          onPress={() => setIsSidebarOpen(true)}
          style={styles.menuBtn}
          hitSlop={{ top: 15, bottom: 15, left: 15, right: 15 }}
          activeOpacity={0.6}
        >
          <Feather name="menu" size={26} color="#292929" />
        </TouchableOpacity>
        
      </View>
      <View style = {styles.sortBar_up}>
        <Text style={styles.postCountText}>
          게시판 선택
        </Text>
        <View style={styles.sortButtonGroup}>
          {BOARDS.map((board) => {
            const isActive = selectedCategory === board.id;
            return (
              <View key={board.id}>
                <TouchableOpacity
                  style={[styles.sortChip, isActive && styles.sidebarItemActive]}
                  onPress={() => handleSelectMenu(board.id)}
                  activeOpacity={0.7}
                >
                  <Feather
                    name={board.id === 'all' ? 'layers' : 'map-pin'}
                    size={17}
                    color={isActive ? '#C62917' : '#737373'}
                  />
                  <Text style={[styles.sortText, isActive && styles.sidebarTextActive]}>
                    {board.name.split(' ')[0]}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          })}
        </View>          
      </View>
      {/* 정렬 필터 바 */}
      <View style={styles.sortBar}>
        <Text style={styles.postCountText}>
          총 {posts ? posts.length : 0}개의 게시글
        </Text>
        <View style={styles.sortButtonGroup}>
          <TouchableOpacity
            style={[styles.sortChip, sortBy === 'latest' && styles.sortChipActive]}
            onPress={() => setSortBy('latest')}
            activeOpacity={0.7}
          >
            <Feather
              name="clock"
              size={12}
              color={sortBy === 'latest' ? '#C62917' : '#A6A6A6'}
            />
            <Text style={[styles.sortText, sortBy === 'latest' && styles.sortTextActive]}>최신순</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sortChip, sortBy === 'likes' && styles.sortChipActive]}
            onPress={() => setSortBy('likes')}
            activeOpacity={0.7}
          >
            <Feather
              name="thumbs-up"
              size={12}
              color={sortBy === 'likes' ? '#C62917' : '#A6A6A6'}
            />
            <Text style={[styles.sortText, sortBy === 'likes' && styles.sortTextActive]}>좋아요순</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 게시글 목록 */}
      <FlatList
        data={posts}
        initialNumToRender={10}       
        maxToRenderPerBatch={10}       
        windowSize={5}               
        removeClippedSubviews={Platform.OS === 'android'}
        keyExtractor={(item) => (item.isListing ? `listing-${item.id}` : `post-${item.id}`)}
        renderItem={({ item }) => (
          <PostItem
            post={item}
            showRegionBadge={
              selectedCategory === 'all' ||
              selectedCategory === 'scrap' ||
              selectedCategory === 'myPosts'
            }
            onPress={() =>
              router.push({
                pathname: `/post/${item.id}`,
                params: item.isListing ? { type: 'listing' } : {},
              })
            }
          />
        )}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {selectedCategory == "scrap" ? '스크랩된 게시글이 없습니다' : 
              selectedCategory == "myPosts"? '내가 쓴 게시글이 없습니다' : '등록된 게시글이 없습니다'}.</Text>
          </View>
        }
        refreshing={refreshing}
        onRefresh={onRefresh}
        contentContainerStyle={styles.listContent}
      />

      {/* 하단 글쓰기 버튼 */}
      {selectedCategory !== 'scrap' && selectedCategory !== 'myPosts' && (
        <TouchableOpacity
          style={styles.writeButton}
          activeOpacity={0.8}
          onPress={() => {
            if (!requireAuth('게시글 작성')) return;
            // 내 집 정보 캠퍼스 게시판에만 글쓰기 (통합 게시판에서는 내 캠퍼스 게시판으로)
            if (boardCampus && selectedCategory !== 'all' && selectedCategory !== boardCampus) {
              Alert.alert('글을 쓸 수 없어요', boardCampusNotice(boardCampus));
              return;
            }
            const targetBoard = selectedCategory === 'all' ? boardCampus || 'gajwa' : selectedCategory;
            router.push(`/post/write?campus=${targetBoard}`);
          }}
        >
          <Feather name="edit-2" size={14} color="#C62917" />
          <Text style={styles.writeButtonText}>글 쓰기</Text>
        </TouchableOpacity>
      )}

      {/* 우측 사이드바 화면 구성 */}
      {isSidebarOpen && (
        <View style={styles.sidebarOverlay}>
          <Pressable
            style={styles.backdrop}
            onPress={() => setIsSidebarOpen(false)}
          />

          <View style={styles.sidebar}>
            <View style={styles.sidebarHeader}>
              <Text style={styles.sidebarHeaderTitle}> 게시판</Text>
              <TouchableOpacity
                onPress={() => setIsSidebarOpen(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Feather name="x" size={24} color="#292929" />
              </TouchableOpacity>
            </View>

            <View style={styles.menuSection}>
              {BOARDS.map((board) => {
                const isActive = selectedCategory === board.id;
                return (
                  <View key={board.id}>
                    <TouchableOpacity
                      style={[styles.sidebarItem, isActive && styles.sidebarItemActive]}
                      onPress={() => handleSelectMenu(board.id)}
                      activeOpacity={0.7}
                    >
                      <Feather
                        name={board.id === 'all' ? 'layers' : 'map-pin'}
                        size={17}
                        color={isActive ? '#C62917' : '#737373'}
                      />
                      <Text style={[styles.sidebarText, isActive && styles.sidebarTextActive]}>
                        {board.name}
                      </Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </View>
            <View style={styles.divider} />

            <View style={styles.menuSection}>
              {MENU.map((menu) => {
                const isActive = selectedCategory === menu.id;
                return (
                  <TouchableOpacity
                    key={menu.id}
                    style={[styles.sidebarItem, isActive && styles.sidebarItemActive]}
                    onPress={() => handleSelectMenu(menu.id)}
                    activeOpacity={0.7}
                  >
                    <Feather
                      name={menu.icon}
                      size={17}
                      color={isActive ? '#e9422f' : '#989696'}
                    />
                    <Text style={[styles.sidebarText, isActive && styles.sidebarTextActive]}>
                      {menu.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </View>
      )}
      <BottomBar />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E6E6E6',
    backgroundColor: '#FFFFFF',
  },
  backBtn:{padding:7},
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#292929',
  },
  menuBtn: { padding: 6 },
  // 정렬 필터 바 스타일
  sortBar_up: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FAFAFA',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  sortBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FAFAFA',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  postCountText: {
    fontSize: 12,
    color: '#737373',
    fontWeight: '500',
  },
  sortButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E6E6E6',
  },
  sortChipActive: {
    backgroundColor: '#FDF2F0',
    borderColor: '#C62917',
  },
  sortText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#737373',
  },
  sortTextActive: {
    color: '#C62917',
    fontWeight: '700',
  },

  listContent: { paddingBottom: 100 },
  emptyBox: { paddingVertical: 60, alignItems: 'center' },
  emptyText: { color: '#A6A6A6', fontSize: 14 },
  writeButton: {
    position: 'absolute',
    bottom: 90,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#C62917',
    zIndex: 500,
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    gap: 6,
  },
  writeButtonText: { fontSize: 13, fontWeight: '600', color: '#292929' },

  sidebarOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    zIndex: 999,
    elevation: 999,
  },
  backdrop: { flex: 1 },
  sidebar: {
    width: 260,
    backgroundColor: '#FFFFFF',
    height: '100%',
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 16 : 60,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: -2, height: 0 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 10,
  },
  sidebarHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
    paddingHorizontal: 8,
  },
  sidebarHeaderTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#737373',
  },
  menuSection: { gap: 6 },
  sidebarItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  sidebarItemActive: { backgroundColor: '#FDF2F0' },
  sidebarText: { fontSize: 16, fontWeight: '600', color: '#292929' },
  sidebarTextActive: { color: '#C62917', fontWeight: '700' },
  divider: {
    height: 0.3,
    backgroundColor: '#111010',
    marginVertical: 16,
  },
});