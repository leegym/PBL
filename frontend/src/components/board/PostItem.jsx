import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Image, Platform } from 'react-native';
import { Feather } from '@expo/vector-icons';

function extractOriginalUrl(rawUri) {
  if (typeof rawUri !== 'string') return null;
  const idx = rawUri.indexOf('/api/image-proxy');
  if (idx === -1) return null;
  const queryIdx = rawUri.indexOf('url=', idx);
  if (queryIdx === -1) return null;

  const rawParam = rawUri.slice(queryIdx + 4);
  if (!rawParam) return null;

  if (/^https?%3A/i.test(rawParam)) {
    try {
      return decodeURIComponent(rawParam.split('&')[0]);
    } catch (_) {
      return null;
    }
  }
  if (/^https?:\/\//i.test(rawParam)) {
    return rawParam;
  }
  return null;
}

// 부동산 플랫폼별 직접 호출용 헤더 생성
function getDirectHeaders(targetUrl) {
  if (targetUrl.includes('pstatic.net') || targetUrl.includes('naver.com')) {
    return { Referer: 'https://m.land.naver.com/', 'User-Agent': 'Mozilla/5.0' };
  }
  if (targetUrl.includes('zigbang.com')) {
    return { Referer: 'https://www.zigbang.com/', 'User-Agent': 'Mozilla/5.0' };
  }
  if (targetUrl.includes('dabangapp.com') || targetUrl.includes('cloudfront.net')) {
    return { Referer: 'https://www.dabangapp.com/', 'User-Agent': 'Mozilla/5.0' };
  }
  const originMatch = targetUrl.match(/^(https?:\/\/[^/]+)/i);
  return {
    ...(originMatch ? { Referer: `${originMatch[1]}/` } : {}),
    'User-Agent': 'Mozilla/5.0',
  };
}

function PostItem({ post, onPress, showRegionBadge = false }) {
  const rawImages = Array.isArray(post.images)
    ? post.images
    : Array.isArray(post.image)
    ? post.image
    : [];
  const firstImageUri = rawImages.length > 0 ? rawImages[0] : null;

  // stage 0: 원본 직접 로드 -> 실패 시 stage 1: 프록시 우회 -> 실패 시 stage 2: 기본 아이콘
  const [errorState, setErrorState] = useState({ uri: null, stage: 0 });
  const currentStage = errorState.uri === firstImageUri ? errorState.stage : 0;

  const imageSource = useMemo(() => {
    if (!firstImageUri || currentStage >= 2) return null;

    if (Platform.OS !== 'web') {
      const originalUrl = extractOriginalUrl(firstImageUri);
      if (originalUrl && currentStage === 0) {
        return {
          uri: originalUrl,
          headers: getDirectHeaders(originalUrl),
          cache: 'force-cache',
        };
      }
    }

    return {
      uri: firstImageUri,
      headers: { 'ngrok-skip-browser-warning': 'true' },
      cache: 'force-cache',
    };
  }, [firstImageUri, currentStage]);

  const handleImageError = () => {
    const canFallbackToProxy =
      Platform.OS !== 'web' && currentStage === 0 && Boolean(extractOriginalUrl(firstImageUri));
    setErrorState({
      uri: firstImageUri,
      stage: canFallbackToProxy ? 1 : 2,
    });
  };

  return (
    <Pressable
      style={({ pressed }) => [styles.container, pressed && styles.pressed]}
      onPress={onPress}
    >
      {/* 좌측 매물/방 사진 썸네일 박스 */}
      <View style={[styles.imageBox, post.isListing && styles.listingImageBox]}>
        {imageSource ? (
          <>
            <Image
              source={imageSource}
              style={styles.imagestyle}
              resizeMode="cover"
              resizeMethod="resize"
              fadeDuration={0}
              onError={handleImageError}
            />
            {rawImages.length > 1 && (
              <View style={styles.imageCountBox}>
                <Text style={styles.imageCountText}>+{rawImages.length - 1}</Text>
              </View>
            )}
          </>
        ) : (
          <Feather name="home" size={24} color="#A6A6A6" />
        )}
      </View>

      {/* 우측 정보 영역: 매물 vs 일반 게시글 분기 */}
      {post.isListing ? (
        <View style={styles.infoBox}>
          <View style={styles.titleRow}>
            <View style={styles.regionBox}>
              <Text style={styles.regionBoxText}>
                {post.campus === 'chilam' ? '칠암동' : '가좌동'}
              </Text>
            </View>
          </View>
          <Text style={styles.title} numberOfLines={1}>
            {post.buildingName}
          </Text>
          <Text style={styles.priceText} numberOfLines={1}>
            {post.priceText}
          </Text>
          <Text style={styles.content} numberOfLines={1}>
            {post.descriptionText}
          </Text>
          <View style={styles.footer}>
            <Text style={styles.metaText} numberOfLines={1}>
              면적 {post.areaText}
            </Text>
          </View>
        </View>
      ) : (
        <View style={styles.infoBox}>
          <View style={styles.titleRow}>
            {showRegionBadge && post.boardName && (
              <View style={styles.regionBox}>
                <Text style={styles.regionBoxText}>{post.boardName}</Text>
              </View>
            )}
            <Text style={styles.title} numberOfLines={1}>
              {post.title}
            </Text>
          </View>

          <Text style={styles.content} numberOfLines={2}>
            {post.content}
          </Text>

          <View style={styles.footer}>
            <Text style={styles.metaText}>
              {post.createdAt} | {post.author}
            </Text>

            <View style={styles.statsContainer}>
              {post.like_count > 0 && (
                <View style={styles.statItem}>
                  <Feather name="thumbs-up" size={12} color="#C62917" />
                  <Text style={[styles.statText, { color: '#C62917' }]}>
                    {post.like_count}
                  </Text>
                </View>
              )}
              {post.commentCount > 0 && (
                <View style={styles.statItem}>
                  <Feather name="message-circle" size={12} color="#0CA5AF" />
                  <Text style={[styles.statText, { color: '#0CA5AF' }]}>
                    {post.commentCount}
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    backgroundColor: '#FFFFFF',
    gap: 14,
  },
  pressed: { backgroundColor: '#F9F9F9' },
  imageBox: {
    position: 'relative',
    width: 72,
    height: 72,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E6E6E6',
    backgroundColor: '#F9F9F9',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  listingImageBox: {
    width: 86,
    height: 96,
  },
  imagestyle: {
    width: '100%',
    height: '100%',
  },
  imageCountBox: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 6,
  },
  imageCountText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  infoBox: {
    flex: 1,
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  regionBox: {
    backgroundColor: '#e4dad8',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#F5C6C0',
  },
  regionBoxText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#C62917',
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: '#292929',
  },
  priceText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#C62917',
    marginVertical: 2,
  },
  content: {
    fontSize: 13,
    color: '#737373',
    lineHeight: 18,
    marginBottom: 4,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaText: {
    fontSize: 11,
    color: '#A6A6A6',
  },
  statsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  statText: {
    fontSize: 11,
    fontWeight: '500',
  },
});

export default React.memo(PostItem, (prevProps, nextProps) => {
  return (
    prevProps.post.id === nextProps.post.id &&
    prevProps.post.isListing === nextProps.post.isListing &&
    prevProps.post.like_count === nextProps.post.like_count &&
    prevProps.post.commentCount === nextProps.post.commentCount &&
    prevProps.showRegionBadge === nextProps.showRegionBadge
  );
});