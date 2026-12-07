import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  Text,
  Platform,
  StatusBar,
  TextInput,
} from 'react-native';
import { useRouter, Stack } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import PostItem from '../components/board/PostItem';
import { fetchListings } from '../api/boardApi';
import { BottomBar } from '../components/ui';

const PAGE_SIZE = 15;

// 개별 카드 불필요한 리렌더링 방지
const ListingRow = memo(({ item, onSelect }) => {
  const handlePress = useCallback(() => {
    onSelect(item.id);
  }, [item.id, onSelect]);

  return <PostItem post={item} onPress={handlePress} />;
});

export default function ListingsScreen() {
  const router = useRouter();

  const [listings, setListings] = useState([]);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [refreshing, setRefreshing] = useState(false);
  const [listingCampus, setListingCampus] = useState('all');
  const [listingPriceSort, setListingPriceSort] = useState('none');
  const [listingSearch, setListingSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const reqSeqRef = useRef(0);

  // 검색어 입력 후 300ms 뒤에만 API 요청 (타이핑 중 연속 요청 방지)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(listingSearch.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [listingSearch]);

  const loadListings = useCallback(async (campusOption, priceOption, searchOption) => {
    const seq = ++reqSeqRef.current;
    try {
      const data = await fetchListings(campusOption, priceOption, searchOption);
      if (seq !== reqSeqRef.current) return; // 이전 느린 응답 무시
      const list = Array.isArray(data) ? data : [];
      setListings(list);
      setVisibleCount(PAGE_SIZE);
    } catch (error) {
      console.error('매물 목록 불러오기 실패:', error);
    }
  }, []);

  // 중복 실행되던 useFocusEffect를 제거하고 단일 useEffect로만 조회
  useEffect(() => {
    loadListings(listingCampus, listingPriceSort, debouncedSearch);
  }, [listingCampus, listingPriceSort, debouncedSearch, loadListings]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadListings(listingCampus, listingPriceSort, debouncedSearch);
    setRefreshing(false);
  }, [listingCampus, listingPriceSort, debouncedSearch, loadListings]);

  const toggleCampus = useCallback(() => {
    setListingCampus((prev) => {
      if (prev === 'all') return 'gajwa';
      if (prev === 'gajwa') return 'chilam';
      return 'all';
    });
  }, []);

  const togglePrice = useCallback(() => {
    setListingPriceSort((prev) => {
      if (prev === 'none') return 'desc';
      if (prev === 'desc') return 'asc';
      return 'none';
    });
  }, []);

  const handleSelectPost = useCallback(
    (id) => {
      router.push({
        pathname: `/post/${id}`,
        params: { type: 'listing' },
      });
    },
    [router]
  );

  // 화면에는 15개 단위로만 잘라서 렌더링 (초기 렉 및 메모리 과부하 방지)
  const visibleListings = useMemo(
    () => listings.slice(0, visibleCount),
    [listings, visibleCount]
  );

  const handleEndReached = useCallback(() => {
    setVisibleCount((prev) => (prev < listings.length ? prev + PAGE_SIZE : prev));
  }, [listings.length]);

  const renderItem = useCallback(
    ({ item }) => <ListingRow item={item} onSelect={handleSelectPost} />,
    [handleSelectPost]
  );

  const keyExtractor = useCallback((item) => `listing-${item.id}`, []);

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* 상단 헤더 (뒤로가기 포함) */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Feather name="chevron-left" size={24} color="#292929" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>매물 게시판</Text>
        <View style={{ width: 32 }} />
      </View>

      {/* 주소·건물명 검색바 */}
      <View style={styles.searchBarContainer}>
        <View style={styles.searchInputBox}>
          <Feather name="search" size={16} color="#A6A6A6" />
          <TextInput
            style={styles.searchInput}
            placeholder="도로명, 지번 주소 또는 건물명 검색"
            placeholderTextColor="#A6A6A6"
            value={listingSearch}
            onChangeText={setListingSearch}
            returnKeyType="search"
            autoCorrect={false}
          />
          {listingSearch.length > 0 && (
            <TouchableOpacity
              onPress={() => setListingSearch('')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Feather name="x-circle" size={16} color="#A6A6A6" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* 정렬 필터 바 */}
      <View style={styles.sortBar}>
        <Text style={styles.postCountText} numberOfLines={1}>총 {listings.length}개의 매물</Text>

        <View style={styles.sortButtonGroup}>
          <TouchableOpacity
            style={[
              styles.sortChip,
              listingPriceSort === 'none' && listingCampus === 'all' && styles.sortChipActive,
            ]}
            onPress={() => {
              setListingCampus('all');
              setListingPriceSort('none');
            }}
            activeOpacity={0.7}
          >
            <Feather
              name="clock"
              size={12}
              color={
                listingPriceSort === 'none' && listingCampus === 'all' ? '#C62917' : '#A6A6A6'
              }
            />
            <Text
              numberOfLines={1}
              style={[
                styles.sortText,
                listingPriceSort === 'none' && listingCampus === 'all' && styles.sortTextActive,
              ]}
            >
              최신순
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sortChip, listingCampus !== 'all' && styles.sortChipActive]}
            onPress={toggleCampus}
            activeOpacity={0.7}
          >
            <Feather
              name="map-pin"
              size={12}
              color={listingCampus !== 'all' ? '#C62917' : '#A6A6A6'}
            />
            <Text
              numberOfLines={1}
              style={[styles.sortText, listingCampus !== 'all' && styles.sortTextActive]}
            >
              {listingCampus === 'gajwa'
                ? '가좌동'
                : listingCampus === 'chilam'
                ? '칠암동'
                : '캠퍼스'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.sortChip, listingPriceSort !== 'none' && styles.sortChipActive]}
            onPress={togglePrice}
            activeOpacity={0.7}
          >
            <Feather
              name={
                listingPriceSort === 'desc'
                  ? 'arrow-up'
                  : listingPriceSort === 'asc'
                  ? 'arrow-down'
                  : 'dollar-sign'
              }
              size={12}
              color={listingPriceSort !== 'none' ? '#C62917' : '#A6A6A6'}
            />
            <Text
              numberOfLines={1}
              style={[styles.sortText, listingPriceSort !== 'none' && styles.sortTextActive]}
            >
              {listingPriceSort === 'desc'
                ? '비용 높은순'
                : listingPriceSort === 'asc'
                ? '비용 낮은순'
                : '비용순'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 매물 목록 */}
      <FlatList
        data={visibleListings}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>등록된 매물이 없습니다.</Text>
          </View>
        }
        refreshing={refreshing}
        onRefresh={onRefresh}
        contentContainerStyle={styles.listContent}
      />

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
  backBtn: { padding: 4 },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#292929',
  },
  searchBarContainer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  searchInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F5F5',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#292929',
    paddingVertical: 0,
  },
  sortBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    rowGap: 6,
    columnGap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FAFAFA',
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F0',
  },
  postCountText: {
    fontSize: 12,
    color: '#737373',
    fontWeight: '500',
    flexShrink: 0,
  },
  sortButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E6E6E6',
    flexShrink: 0,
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
  listContent: { paddingBottom: 40 },
  emptyBox: { paddingVertical: 60, alignItems: 'center' },
  emptyText: { color: '#A6A6A6', fontSize: 14 },
});