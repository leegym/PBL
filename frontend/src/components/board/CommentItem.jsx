import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Feather } from '@expo/vector-icons';

export default function CommentItem({ comment, onReplyPress, onLikePress, onDeletePress, isMine, isReplyTarget }) {
  const depth = comment.depth || 0;
  const indentPadding = Math.min(depth * 18, 108);

  if (comment.is_deleted || comment.isDeleted) {
    return (
      <View style={[styles.deletedContainer, { paddingLeft: 16 + indentPadding }]}>
        {depth > 0 && (
          <Feather name="corner-down-right" size={14} color="#C4C4C4" style={styles.replyIcon} />
        )}
        <Text style={styles.deletedText}>삭제된 댓글입니다.</Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        depth > 0 && styles.replyContainer,
        isReplyTarget && styles.activeTargetContainer,
        { paddingLeft: 16 + indentPadding },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.authorBox}>
          {depth > 0 && (
            <Feather name="corner-down-right" size={14} color="#FF5A36" style={styles.replyIcon} />
          )}
          <View style={styles.avatar}>
            <Feather name="user" size={12} color="#FFFFFF" />
          </View>
          <Text style={styles.authorName}>{comment.author}</Text>
        </View>

        <View style={styles.actionBox}>
          <TouchableOpacity
            style={styles.actionButton}
            onPress={() => onReplyPress && onReplyPress(comment)}
          >
            <Feather
              name="message-circle"
              size={13}
              color={isReplyTarget ? '#FF5A36' : '#A6A6A6'}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.likeActionBtn}
            onPress={() => onLikePress && onLikePress(comment)}
          >
            <Feather
              name="thumbs-up"
              size={13}
              color={comment.isLiked ? '#F91F15' : '#A6A6A6'}
            />
            {comment.like_count > 0 && (
              <Text style={styles.likeCountText}>{comment.like_count}</Text>
            )}
          </TouchableOpacity>
          {isMine && (
            <TouchableOpacity
              style={styles.actionButton}
              onPress={() => onDeletePress && onDeletePress(comment)}
            >
              <Feather name="trash-2" size={13} color="#A6A6A6" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <Text style={[styles.content, depth > 0 && { marginLeft: 20 }]}>{comment.content}</Text>
      <Text style={[styles.createdAt, depth > 0 && { marginLeft: 20 }]}>{comment.createdAt}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: 12,
    paddingRight: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    backgroundColor: '#FFFFFF',
  },
  replyContainer: { backgroundColor: '#FAFAFA' },
  activeTargetContainer: { backgroundColor: '#FFF5F2' },
  deletedContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingRight: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F2F2F2',
    backgroundColor: '#FAFAFA',
  },
  deletedText: { fontSize: 13, color: '#A6A6A6' },
  replyIcon: { marginRight: 4 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  authorBox: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: '#D6D6D6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorName: { fontSize: 13, fontWeight: '700', color: '#292929' },
  actionBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F3F3',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 12,
  },
  actionButton: { padding: 2 },
  likeActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    padding: 2,
  },
  likeCountText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#F91F15',
  },
  content: { fontSize: 14, color: '#292929', lineHeight: 20, marginBottom: 4 },
  createdAt: { fontSize: 11, color: '#A6A6A6' },
});