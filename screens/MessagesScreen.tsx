import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Alert,
  FlatList,
  Dimensions,
  Image,
  Linking,
  ActionSheetIOS,
  RefreshControl,
  AppState,
  type AppStateStatus,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { supabase } from '../lib/supabase';
import * as Notifications from 'expo-notifications';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import YoutubePlayer from 'react-native-youtube-iframe';
import {
  sendMessage as sendMessageApi,
  uploadAttachment,
  getAuthHeaders,
  attachmentUrl,
  resolveAttachmentDirectUrl,
  fetchAvailableRecipients,
  createDirectConversation,
  deleteMessage as deleteMessageApi,
  type LocalFile,
  type OutgoingAttachment,
} from '../lib/messagesApi';
import {
  uploadVideoAttachment,
  MAX_VIDEO_DURATION_SECONDS,
  MAX_ATTACHMENT_BYTES,
  VideoTooLongError,
  VideoTooLargeError,
  safeDeleteFile,
} from '../lib/videoAttachment';
import { VideoAttachmentPreview } from '../components/VideoAttachmentPreview';
import { VideoPlayerModal } from '../components/VideoPlayerModal';
import { LinkEmbed } from '../components/LinkEmbed';
import { MessageAttachmentImage } from '../components/MessageAttachmentImage';
import { setCurrentOpenConversationId } from '../lib/pushNotifications';
import { useAuth } from '../contexts/AuthContext';
import { useAthleteTabs } from '../contexts/AthleteTabsContext';
import { useTabBarPadding } from '../components/AthleteTabBar';

// expo-image-manipulator loaded lazily: an app binary built before the module
// existed must fall back to the original image, not crash the screen.
function getImageManipulator(): typeof import('expo-image-manipulator') | null {
  try {
    return require('expo-image-manipulator');
  } catch {
    return null;
  }
}

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Longest edge, in pixels, that a photo attachment is downscaled to before
// upload. Nothing in this app renders an attachment above a phone screen's
// width, so a 12–48MP camera original is only upload time and storage.
const MAX_IMAGE_DIMENSION = 2048;

interface Profile {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  avatar_url?: string;
  app_role?: string;
}

interface Conversation {
  id: string;
  type: string;
  title?: string;
  is_locked?: boolean;
  updated_at: string;
  participants: Array<{
    user_id: string;
    profiles: Profile;
  }>;
  last_message?: {
    content: string;
    created_at: string;
    sender_id: string | null;
    is_system_message?: boolean;
  };
  unread_count: number;
}

// Read-only automation/notification channel.
//
// This used to match the title against 'Notifications' and the literal
// '🤖 Automation' emoji string, so renaming a thread unlocked its composer
// and a genuinely locked thread was only locked by coincidence of its name.
// `is_locked` is the actual flag, and the server rejects sends to a locked
// conversation regardless of what this returns.
function isNotificationsConversation(conversation: Conversation): boolean {
  if (conversation.is_locked) return true;
  return conversation.type === 'announcement' || conversation.type === 'notifications';
}

interface Message {
  id: string;
  content: string;
  sender_id: string | null;
  created_at: string;
  sender: Profile | null;
  // Local-only, set on an optimistic bubble that hasn't been confirmed by
  // the server yet. Absent on every message that came from the database.
  status?: 'sending' | 'failed';
  // Local-only: how many attachments this optimistic send carries. The real
  // attachment records don't exist until the server accepts the message.
  localAttachmentCount?: number;
  is_system_message?: boolean;
  system_message_type?: string;
  attachments?: Array<{
    // A stored file has storage_path and no file_url; an external link
    // (pasted YouTube/Vimeo) has file_url and no storage_path. Exactly one is
    // present — see lib/messaging/message-body.ts on the API side.
    file_url?: string;
    storage_path?: string;
    file_name: string;
    file_type: string;
    file_size: number;
    mime_type?: string;
    thumbnail_path?: string;
    duration_seconds?: number;
  }>;
}

export default function MessagesScreen({ navigation, route }: any) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<Conversation | null>(null);
  // Inside a conversation the composer needs the bottom of the screen, so the athlete tab bar steps aside.
  const { setBarHidden } = useAthleteTabs();
  const tabPad = useTabBarPadding();
  useEffect(() => {
    setBarHidden(!!selectedConversation);
    return () => setBarHidden(false);
  }, [selectedConversation, setBarHidden]);
  // conversationId from a tapped message-notification's route params. See
  // the auto-open effect below for how this is consumed and cleared.
  const routeConversationId = (route?.params as { conversationId?: string } | undefined)?.conversationId;
  // Synchronous re-entrancy guard for that effect — see its comment for why
  // the param clear alone can't do this job. Holds the conversation id
  // currently mid-auto-open, or null once that chain has settled.
  const autoOpeningIdRef = useRef<string | null>(null);
  // The conversation id we've already tried to un-archive for a push — see
  // the miss branch of the auto-open effect.
  const unarchiveAttemptedRef = useRef<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshingConversations, setRefreshingConversations] = useState(false);
  const [refreshingMessages, setRefreshingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  // Staff see a different empty inbox: they start conversations, athletes wait
  // to be messaged. `rolesResolved` gates it so a coach never flashes the
  // athlete copy while the role is still loading.
  const { isStaff, rolesResolved } = useAuth();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [athleteId, setAthleteId] = useState<string>('');
  const [orgId, setOrgId] = useState<string>('');
  const messagesEndRef = useRef<ScrollView>(null);

  // Auto-scroll bookkeeping. `isNearBottomRef` tracks whether the user is
  // parked at the live end of the thread; `shouldForceScrollRef` is a
  // one-shot override set when we KNOW the view should jump to the bottom
  // regardless (opening a thread, the user's own send) — see the
  // ScrollView's onContentSizeChange.
  const isNearBottomRef = useRef(true);
  const shouldForceScrollRef = useRef(true);

  // Pagination over a long thread. `fetchMessages` loads the newest page;
  // `loadOlderMessages` walks backwards from `oldestLoadedAtRef`.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const oldestLoadedAtRef = useRef<string | null>(null);

  // New conversation dialog state
  const [showNewConversationDialog, setShowNewConversationDialog] = useState(false);
  const [availableUsers, setAvailableUsers] = useState<Profile[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [creatingConversation, setCreatingConversation] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);

  // Attachment state
  const [attachments, setAttachments] = useState<Array<{
    uri: string;
    name: string;
    type: string;
    size?: number;
    duration?: number;
    // Pixel dimensions from the picker, used by prepareForUpload to decide
    // whether a photo needs downscaling (and along which edge).
    width?: number;
    height?: number;
  }>>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  // Compression takes real time (seconds); this drives a "Preparing video…"
  // label so the composer doesn't look frozen/crashed while it runs.
  const [preparingVideo, setPreparingVideo] = useState(false);
  // Successful uploads, keyed by the attachment's local `uri`. A partial
  // failure (e.g. attachment 2 of 3 throws) must not re-upload attachment 1
  // on retry — signUpload mints a fresh storage path every call, so a
  // re-upload would orphan the first object. Cleared on send success, on
  // attachment removal, and whenever the selected conversation changes.
  const uploadedAttachmentsCacheRef = useRef<Record<string, OutgoingAttachment>>({});
  // Payloads for failed sends, keyed by the optimistic bubble's local id, so
  // "Tap to retry" has something to re-send. Entries are removed once the
  // send succeeds.
  const pendingSendsRef = useRef<Record<string, { content: string; attachments: typeof attachments }>>({});
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);

  // Image viewer state
  const [viewingImage, setViewingImage] = useState<string | null>(null);
  // Fullscreen video player state. `playingVideoUri` is always an
  // already-playable URL (a resolved signed URL, or a legacy public
  // file_url) — never the `/api/messages/attachments/...` endpoint URL. See
  // `openVideoAttachment` below and the Task 14 carry-forward ruling.
  const [playingVideoUri, setPlayingVideoUri] = useState<string | null>(null);
  const [authHeaders, setAuthHeaders] = useState<Record<string, string>>({});
  // True once `authHeaders` has been populated at least once. getAuthHeaders()
  // is async, so the very first render always has `authHeaders = {}` — this
  // flag lets the render below hold off issuing an attachment request with
  // an empty header object instead of firing one unauthenticated on mount.
  const [authHeadersReady, setAuthHeadersReady] = useState(false);

  // Load current user and conversations
  useEffect(() => {
    loadUserAndConversations();
  }, []);

  // Auto-open the conversation a message notification pointed at. On a cold
  // start this screen mounts before `fetchConversations` resolves, so
  // `conversations` starts empty — this effect re-runs as that list updates
  // and only proceeds once the target conversation is actually in it,
  // instead of silently dropping the navigation intent. Once the target is
  // opened, the route param is cleared (`conversationId: undefined`) so a
  // REPEAT notification for the same conversation — tap it, back out,
  // receive another message there, tap again — arrives as a genuine params
  // change (undefined -> id) rather than being a no-op.
  //
  // That param-clearing alone is NOT enough to stop this effect calling
  // selectConversation twice for a single notification, because
  // `conversations` is also a dependency: selectConversation ->
  // markConversationAsRead awaits a Supabase update and then always calls
  // setConversations (a fresh array from .map(), even when unread_count was
  // already 0) — a state change that is a proper subset of the work this
  // effect's own `.then()` is waiting on. React re-runs this effect for that
  // conversations change while routeConversationId is still set (the
  // `.then()` hasn't fired yet), finds the same target again, and would call
  // selectConversation a second time — clearing the thread the user is
  // already looking at via its `setMessages([])`, then refetching it, plus a
  // duplicate markConversationAsRead round trip.
  //
  // `autoOpeningIdRef` guards exactly that window: set synchronously, in the
  // same tick the target is found, before `selectConversation` is called —
  // unlike the param clear, which can only take effect once the whole async
  // chain settles. A re-entrant run within that window sees the ref already
  // matches and bails. It's cleared in `.finally()`, once the chain settles
  // either way, so: (a) the NEXT genuine notification (different tap, param
  // went through its undefined step in between) isn't blocked, and (b) a
  // failed open can't wedge the guard for the rest of the session.
  useEffect(() => {
    if (!routeConversationId) return;
    if (autoOpeningIdRef.current === routeConversationId) return;
    const target = conversations.find(c => c.id === routeConversationId);
    if (!target) {
      // The push points at a conversation that isn't in the list. The list
      // filters `is_archived = false`, so the overwhelmingly common cause is
      // that the user archived this thread and the other party has now
      // replied — receiving a message is an un-archive in every other
      // messaging app, and this used to be a silent dead end: tap the push,
      // land on the inbox, nothing happens, no way to reach the message.
      // Un-archive this user's participant row and refetch; the refreshed
      // `conversations` re-runs this effect, which then finds the target.
      //
      // Guarded by `unarchiveAttemptedRef` so a genuinely unreachable id
      // (deleted, or one the user was removed from) retries at most once
      // instead of looping on every list update.
      if (loading) return;
      if (unarchiveAttemptedRef.current === routeConversationId) return;
      unarchiveAttemptedRef.current = routeConversationId;
      unarchiveAndRefetch(routeConversationId).catch((error) =>
        console.error('Could not open the archived conversation from a notification:', error)
      );
      return;
    }
    autoOpeningIdRef.current = routeConversationId;
    selectConversation(target)
      .then(() => {
        navigation.setParams({ conversationId: undefined });
      })
      .catch((error) => {
        console.error('Could not auto-open conversation from notification:', error);
      })
      .finally(() => {
        autoOpeningIdRef.current = null;
      });
  }, [routeConversationId, conversations]);

  // Needed so <Image> (and, via VideoAttachmentPreview, video posters) can
  // authenticate requests to the attachment endpoint — this app carries no
  // cookie session. Supabase access tokens last ~1 hour and refresh in the
  // background; without also listening for that refresh, every attachment
  // request 401s an hour into a session with no recovery short of
  // remounting this screen.
  useEffect(() => {
    let cancelled = false;

    function refreshAuthHeaders() {
      getAuthHeaders()
        .then((headers) => {
          if (cancelled) return;
          setAuthHeaders(headers);
          setAuthHeadersReady(true);
        })
        .catch((error) => console.error('Could not load auth headers:', error));
    }

    refreshAuthHeaders();

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        refreshAuthHeaders();
      }
    });

    return () => {
      cancelled = true;
      authListener.subscription.unsubscribe();
    };
  }, []);

  async function loadUserAndConversations() {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigation.replace('Login');
        return;
      }

      setCurrentUser(user);

      // First try to get athlete info (for athlete users)
      const { data: athlete } = await supabase
        .from('athletes')
        .select('id, org_id')
        .eq('user_id', user.id)
        .single();

      if (athlete) {
        setAthleteId(athlete.id);
        setOrgId(athlete.org_id);
      } else {
        // For parent accounts, get org_id from their profile
        const { data: profile } = await supabase
          .from('profiles')
          .select('org_id')
          .eq('id', user.id)
          .single();

        if (profile?.org_id) {
          setOrgId(profile.org_id);
        }
      }

      await fetchConversations(user.id);
    } catch (error) {
      console.error('Error loading user:', error);
    } finally {
      setLoading(false);
    }
  }

  const onRefreshConversations = useCallback(async () => {
    if (!currentUser?.id) return;
    setRefreshingConversations(true);
    try {
      await fetchConversations(currentUser.id);
    } finally {
      setRefreshingConversations(false);
    }
  }, [currentUser?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRefreshMessages = useCallback(async () => {
    if (!selectedConversation?.id) return;
    setRefreshingMessages(true);
    try {
      await fetchMessages(selectedConversation.id);
    } finally {
      setRefreshingMessages(false);
    }
  }, [selectedConversation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchConversations(userId: string) {
    try {
      // Fetch conversations where user is a participant
      const { data: participations, error: partError } = await supabase
        .from('conversation_participants')
        .select('conversation_id, last_read_at')
        .eq('user_id', userId)
        .eq('is_archived', false);

      if (partError) throw partError;
      if (!participations || participations.length === 0) {
        setConversations([]);
        return;
      }

      const conversationIds = participations.map(p => p.conversation_id);
      const lastReadMap = new Map(participations.map(p => [p.conversation_id, p.last_read_at]));

      // Fetch conversations with participants
      const { data: convs, error: convError } = await supabase
        .from('conversations')
        .select(`
          id,
          type,
          title,
          is_locked,
          updated_at,
          participants:conversation_participants (
            user_id,
            profiles:user_id (
              id,
              first_name,
              last_name,
              email,
              avatar_url
            )
          )
        `)
        .in('id', conversationIds)
        .order('updated_at', { ascending: false });

      if (convError) throw convError;

      // Derive last-message + unread for ALL conversations in 2 batched queries
      // instead of 2 per conversation (was an N+1: 20 conversations = 40 round-trips
      // on every open). Query 1 pulls lightweight message metadata (no content) for
      // every conversation; Query 2 pulls content only for each conversation's latest.
      const { data: msgMeta } = await supabase
        .from('messages')
        .select('id, conversation_id, created_at, sender_id')
        .in('conversation_id', conversationIds)
        .eq('is_deleted', false)
        .order('created_at', { ascending: false });

      const lastMsgByConv = new Map<string, { id: string; created_at: string; sender_id: string }>();
      const unreadByConv = new Map<string, number>();
      for (const m of msgMeta || []) {
        // Rows are newest-first, so the first row seen per conversation is its latest.
        if (!lastMsgByConv.has(m.conversation_id)) {
          lastMsgByConv.set(m.conversation_id, { id: m.id, created_at: m.created_at, sender_id: m.sender_id });
        }
        // Unread = messages from others newer than this user's last_read_at
        // (all of others' messages when never read) — same semantics as before.
        if (m.sender_id !== userId) {
          const lastRead = lastReadMap.get(m.conversation_id);
          if (!lastRead || new Date(m.created_at) > new Date(lastRead)) {
            unreadByConv.set(m.conversation_id, (unreadByConv.get(m.conversation_id) || 0) + 1);
          }
        }
      }

      // Content for just the latest message of each conversation.
      const lastMsgIds = Array.from(lastMsgByConv.values()).map(v => v.id);
      const contentById = new Map<string, string>();
      if (lastMsgIds.length > 0) {
        const { data: lastMsgs } = await supabase
          .from('messages')
          .select('id, content')
          .in('id', lastMsgIds);
        for (const lm of lastMsgs || []) contentById.set(lm.id, lm.content);
      }

      const conversationsWithMessages = (convs || []).map((conv) => {
        const last = lastMsgByConv.get(conv.id);
        return {
          ...conv,
          last_message: last
            ? { content: contentById.get(last.id) || '', created_at: last.created_at, sender_id: last.sender_id }
            : undefined,
          unread_count: unreadByConv.get(conv.id) || 0,
        };
      });

      setConversations(conversationsWithMessages);
    } catch (error) {
      console.error('Error fetching conversations:', error);
    }
  }

  // Un-archives one conversation for the current user and reloads the list.
  // Only ever called for a conversation a push notification pointed at — the
  // server only sends that push to participants, so the user is entitled to
  // the thread; the row simply sits behind `is_archived = true`.
  async function unarchiveAndRefetch(conversationId: string) {
    const userId = currentUser?.id;
    if (!userId) return;

    const { error } = await supabase
      .from('conversation_participants')
      .update({ is_archived: false })
      .eq('conversation_id', conversationId)
      .eq('user_id', userId);

    if (error) throw error;

    await fetchConversations(userId);
  }

  // One page of thread history. 100 was already the (unpaginated) cap; it is
  // now the page size, walked backwards by `loadOlderMessages`.
  const MESSAGE_PAGE_SIZE = 100;

  const MESSAGE_SELECT = `
          id,
          content,
          sender_id,
          created_at,
          attachments,
          is_system_message,
          system_message_type,
          sender:sender_id (
            id,
            first_name,
            last_name,
            email,
            avatar_url
          )
        `;

  async function fetchMessages(conversationId: string) {
    try {
      const { data, error } = await supabase
        .from('messages')
        .select(MESSAGE_SELECT)
        .eq('conversation_id', conversationId)
        .eq('is_deleted', false)
        // Newest page first, then reversed for display. Older pages are
        // fetched on demand by loadOlderMessages.
        .order('created_at', { ascending: false })
        .limit(MESSAGE_PAGE_SIZE);

      if (error) throw error;
      const page = (data || []).reverse();
      setMessages(page);
      oldestLoadedAtRef.current = page.length > 0 ? (page[0] as any).created_at : null;
      setHasMoreMessages((data || []).length === MESSAGE_PAGE_SIZE);

      // Opening a thread always lands at the live end.
      isNearBottomRef.current = true;
      shouldForceScrollRef.current = true;

      // Scroll to bottom after messages load
      setTimeout(() => {
        messagesEndRef.current?.scrollToEnd({ animated: false });
      }, 100);
    } catch (error) {
      console.error('Error fetching messages:', error);
    }
  }

  // Fetches the page of messages immediately older than the oldest one
  // currently loaded and prepends it. The ScrollView's
  // `maintainVisibleContentPosition` keeps the row the user is looking at
  // pinned in place while the content above it grows.
  async function loadOlderMessages() {
    const conversationId = selectedConversation?.id;
    const before = oldestLoadedAtRef.current;
    if (!conversationId || !before || loadingOlder || !hasMoreMessages) return;

    setLoadingOlder(true);
    try {
      const { data, error } = await supabase
        .from('messages')
        .select(MESSAGE_SELECT)
        .eq('conversation_id', conversationId)
        .eq('is_deleted', false)
        .lt('created_at', before)
        .order('created_at', { ascending: false })
        .limit(MESSAGE_PAGE_SIZE);

      if (error) throw error;

      const older = (data || []).reverse();
      if (older.length === 0) {
        setHasMoreMessages(false);
        return;
      }

      oldestLoadedAtRef.current = (older[0] as any).created_at;
      setHasMoreMessages((data || []).length === MESSAGE_PAGE_SIZE);
      setMessages(prev => {
        const seen = new Set(prev.map(m => m.id));
        const fresh = (older as unknown as Message[]).filter(m => !seen.has(m.id));
        return [...fresh, ...prev];
      });
    } catch (error) {
      console.error('Error loading older messages:', error);
      Alert.alert('Error', 'Could not load earlier messages. Please try again.');
    } finally {
      setLoadingOlder(false);
    }
  }

  // Feeds `isNearBottomRef` (see the ScrollView's onContentSizeChange). 120px
  // of slack so a partially-scrolled-up-by-a-pixel view still follows.
  function handleMessagesScroll(event: any) {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (contentOffset.y + layoutMeasurement.height);
    isNearBottomRef.current = distanceFromBottom <= 120;
  }

  async function selectConversation(conversation: Conversation) {
    setSelectedConversation(conversation);
    setMessages([]);
    await fetchMessages(conversation.id);
    await markConversationAsRead(conversation.id);
  }

  async function markConversationAsRead(conversationId: string) {
    // Without this guard the update below ran with `user_id = undefined`,
    // which matches no row — the read never persisted and the badge came
    // back on the next fetch.
    if (!currentUser?.id) return;
    try {
      await supabase
        .from('conversation_participants')
        .update({ last_read_at: new Date().toISOString() })
        .eq('conversation_id', conversationId)
        .eq('user_id', currentUser.id);

      // Update local state
      setConversations(prev =>
        prev.map(c =>
          c.id === conversationId ? { ...c, unread_count: 0 } : c
        )
      );

      // The server sends a `badge` count on message pushes, so the app icon
      // keeps whatever the last push set until something clears it. Reading
      // a thread is the moment to do that. Best-effort: a failure here must
      // never break marking the conversation read.
      try {
        await Notifications.setBadgeCountAsync(0);
      } catch (badgeError) {
        console.warn('Could not clear the app icon badge:', badgeError);
      }
    } catch (error) {
      console.error('Error marking as read:', error);
    }
  }

  // Setup realtime subscription for messages
  // A cached upload belongs to one conversation's storage path; switching
  // conversations invalidates it regardless of whether the attachment picker
  // state also gets cleared.
  useEffect(() => {
    uploadedAttachmentsCacheRef.current = {};
  }, [selectedConversation?.id]);

  useEffect(() => {
    if (!currentUser || !selectedConversation) return;

    const channel = supabase
      .channel(`conversation:${selectedConversation.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${selectedConversation.id}`,
        },
        async (payload) => {
          // Fetch full message with sender details
          const { data: newMessage } = await supabase
            .from('messages')
            .select(`
              id,
              content,
              sender_id,
              created_at,
              attachments,
              is_system_message,
              system_message_type,
              sender:sender_id (
                id,
                first_name,
                last_name,
                email,
                avatar_url
              )
            `)
            .eq('id', payload.new.id)
            .single();

          if (newMessage) {
            setMessages(prev => {
              const exists = prev.some(m => m.id === newMessage.id);
              if (exists) return prev;
              return [...prev, newMessage as Message];
            });

            // Mark as read if from another user
            if (newMessage.sender_id !== currentUser.id) {
              markConversationAsRead(selectedConversation.id);
            }

            // Scroll to bottom — but only if the user is reading the live
            // end. Someone scrolled back through history doesn't get yanked
            // forward because a new message arrived.
            if (isNearBottomRef.current) {
              setTimeout(() => {
                messagesEndRef.current?.scrollToEnd({ animated: true });
              }, 100);
            }
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser, selectedConversation]);

  // Setup realtime subscription for new conversations
  useEffect(() => {
    if (!currentUser) return;

    const channel = supabase
      .channel('new-conversations')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'conversation_participants',
          filter: `user_id=eq.${currentUser.id}`,
        },
        async () => {
          // Refresh conversations list
          await fetchConversations(currentUser.id);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser]);

  // Inbox realtime. The subscription above only covers the OPEN thread and
  // brand-new conversations, so a message arriving in an existing
  // conversation the user wasn't looking at left the list showing a stale
  // preview and a stale unread count until a manual pull-to-refresh. This
  // one has no conversation filter — RLS already scopes `messages` to
  // conversations the user participates in.
  const selectedConversationIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedConversationIdRef.current = selectedConversation?.id ?? null;
  }, [selectedConversation?.id]);

  useEffect(() => {
    if (!currentUser) return;

    const channel = supabase
      .channel('inbox-messages')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => {
          const row = payload.new as {
            id: string;
            conversation_id: string;
            content: string;
            created_at: string;
            sender_id: string | null;
            is_deleted?: boolean;
          };
          if (!row?.conversation_id) return;
          if (row.is_deleted) return;
          // The open thread has its own subscription, which also marks it
          // read — leave it alone.
          if (row.conversation_id === selectedConversationIdRef.current) return;
          // Nothing to badge for the user's own message sent from another
          // device; the preview still updates below.
          const fromSomeoneElse = row.sender_id !== currentUser.id;

          let known = true;
          setConversations(prev => {
            const idx = prev.findIndex(c => c.id === row.conversation_id);
            if (idx === -1) {
              known = false;
              return prev;
            }
            const updated = {
              ...prev[idx],
              last_message: {
                content: row.content || '',
                created_at: row.created_at,
                sender_id: row.sender_id,
              },
              unread_count: prev[idx].unread_count + (fromSomeoneElse ? 1 : 0),
              updated_at: row.created_at,
            };
            // Newest conversation to the top, matching the list's
            // updated_at-descending order.
            return [updated, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
          });

          // A message in a conversation this client has never seen (created
          // while the app was open, or previously archived) — the list is
          // the only place that can resolve it.
          if (!known) {
            fetchConversations(currentUser.id).catch((error) =>
              console.error('Could not refresh conversations for an unknown thread:', error)
            );
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentUser]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tell the push handler which thread is on screen so it can suppress a
  // banner for a message the user is already watching arrive.
  useEffect(() => {
    setCurrentOpenConversationId(selectedConversation?.id ?? null);
    return () => setCurrentOpenConversationId(null);
  }, [selectedConversation?.id]);

  // Realtime recovery on foreground. iOS suspends the websocket while the
  // app is backgrounded, and Supabase's reconnect does not replay what was
  // missed — so anything that arrived during that window is simply absent.
  // Refetch on the background -> active transition.
  useEffect(() => {
    if (!currentUser?.id) return;

    let previousState: AppStateStatus = AppState.currentState;

    const subscription = AppState.addEventListener('change', (nextState) => {
      const cameToForeground =
        (previousState === 'background' || previousState === 'inactive') && nextState === 'active';
      previousState = nextState;
      if (!cameToForeground) return;

      fetchConversations(currentUser.id).catch((error) =>
        console.error('Could not refresh conversations on foreground:', error)
      );
      const openId = selectedConversationIdRef.current;
      if (openId) {
        fetchMessages(openId).catch((error) =>
          console.error('Could not refresh messages on foreground:', error)
        );
      }
    });

    return () => subscription.remove();
  }, [currentUser?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function sendMessage() {
    if (!selectedConversation || (!newMessage.trim() && attachments.length === 0)) return;

    const messageContent = newMessage.trim();
    const currentAttachments = [...attachments];
    // Clear the composer immediately — the text now lives in the optimistic
    // bubble (and, if the send fails, in pendingSendsRef for the retry).
    setNewMessage('');

    await performSend(selectedConversation.id, messageContent, currentAttachments, null);
  }

  // Re-runs a failed send from its stashed payload. Cheap: every attachment
  // that already uploaded is still in uploadedAttachmentsCacheRef keyed by
  // its local uri, so only the parts that actually failed are redone.
  async function retrySend(localId: string) {
    const pending = pendingSendsRef.current[localId];
    if (!pending || !selectedConversation) return;
    if (sending) return;
    setMessages(prev => prev.map(m => (m.id === localId ? { ...m, status: 'sending' as const } : m)));
    await performSend(selectedConversation.id, pending.content, pending.attachments, localId);
  }

  /**
   * The real send. A message is rendered into the thread the instant the
   * user hits send — previously the bubble only appeared after the whole
   * upload + API round trip, which on gym LTE with a video meant a minute of
   * a thread that looked like nothing had happened.
   *
   * `retryOfLocalId` is the id of the optimistic bubble being retried, or
   * null for a first attempt. A first failure leaves a "Tap to retry"
   * bubble and no alert; only a failed RETRY raises the alert, so the user
   * isn't interrupted by a modal for something they can fix with one tap.
   */
  async function performSend(
    conversationId: string,
    messageContent: string,
    currentAttachments: typeof attachments,
    retryOfLocalId: string | null
  ) {
    const isRetry = retryOfLocalId !== null;
    const localId = retryOfLocalId ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    setSending(true);
    setUploading(currentAttachments.length > 0);

    if (!isRetry) {
      const optimistic: Message = {
        id: localId,
        content: messageContent,
        sender_id: currentUser?.id ?? null,
        created_at: new Date().toISOString(),
        sender: null,
        status: 'sending',
        localAttachmentCount: currentAttachments.length,
      };
      setMessages(prev => [...prev, optimistic]);
      // The user just sent something — always follow it, wherever they were
      // scrolled.
      isNearBottomRef.current = true;
      shouldForceScrollRef.current = true;
    }
    // Attachments deliberately stay mounted (with their thumbnails and, as
    // the upload loop below progresses, a real per-attachment progress bar)
    // for the whole send. This used to clear here, which unmounted the
    // entire preview strip — the array gating it was empty for the whole
    // upload — so the progress bar this feature exists to show never drew;
    // the user just saw a spinner in the send button for a minute-long
    // video upload. They're removed from view only once the send fully
    // succeeds, below. On failure they were never cleared in the first
    // place, so there is nothing to restore.
    setUploadErrors({});

    try {
      // Upload attachments sequentially (not Promise.all): two concurrent
      // video uploads on gym LTE starve each other and make the progress bar
      // meaningless. Each file streams from disk straight to its signed URL
      // via lib/messagesApi.ts — no fetch(uri).blob()/arrayBuffer() — so a
      // video-sized file doesn't get materialized in the JS heap.
      const uploadedAttachments: OutgoingAttachment[] = [];
      for (const attachment of currentAttachments) {
        // Reuse a prior successful upload on retry rather than re-uploading:
        // signUpload mints a fresh storage path every call, so redoing an
        // already-succeeded upload would leave the first object orphaned.
        const cached = uploadedAttachmentsCacheRef.current[attachment.uri];
        if (cached) {
          uploadedAttachments.push(cached);
          continue;
        }

        const isVideo = (attachment.type || '').startsWith('video/');
        const onProgress = (pct: number) =>
          setUploadProgress((p) => ({ ...p, [attachment.uri]: pct }));

        try {
          let uploaded: OutgoingAttachment;
          if (isVideo) {
            setPreparingVideo(true);
            try {
              uploaded = await uploadVideoAttachment(
                conversationId,
                { uri: attachment.uri, name: attachment.name, mimeType: 'video/mp4', size: attachment.size ?? 0 },
                attachment.duration,
                onProgress
              );
            } finally {
              setPreparingVideo(false);
            }
          } else {
            const prepared = await prepareForUpload(attachment);
            try {
              uploaded = await uploadAttachment(conversationId, prepared, onProgress);
            } finally {
              // Delete the throwaway HEIC->JPEG conversion whether the
              // upload above succeeded or threw, exactly as the video path
              // (uploadVideoAttachment) cleans up its own compressed copy.
              // Never touches attachment.uri, the user's original asset.
              if (prepared.tempUri) {
                await safeDeleteFile(prepared.tempUri);
              }
            }
          }
          uploadedAttachmentsCacheRef.current[attachment.uri] = uploaded;
          uploadedAttachments.push(uploaded);
        } catch (uploadError) {
          console.error('Error uploading attachment:', uploadError);
          // VideoTooLongError/VideoTooLargeError carry a message written for
          // a user to read directly — surface it as-is rather than a generic
          // "Upload failed".
          const isVideoLimitError =
            uploadError instanceof VideoTooLongError || uploadError instanceof VideoTooLargeError;
          setUploadErrors((e) => ({
            ...e,
            [attachment.uri]:
              isVideoLimitError || (uploadError instanceof Error && uploadError.message)
                ? (uploadError as Error).message
                : 'Upload failed',
          }));
          // Don't leave a stale progress bar from this failed attempt sitting
          // at whatever percentage it reached.
          setUploadProgress((p) => {
            const next = { ...p };
            delete next[attachment.uri];
            return next;
          });
          throw uploadError;
        }
      }

      // All sends go through the API — including attachment-only sends,
      // which the server now accepts — so email/push/in-app notifications
      // fire. The API route owns the conversation's updated_at bump.
      const data = await sendMessageApi(conversationId, messageContent, uploadedAttachments);

      // The send succeeded, so every attachment in this batch is now
      // durably referenced by the message — nothing left to reuse on retry.
      for (const attachment of currentAttachments) {
        delete uploadedAttachmentsCacheRef.current[attachment.uri];
      }

      // Swap the optimistic bubble for the server's message, in place, so
      // the thread doesn't reorder or flicker. The realtime subscription may
      // also have delivered this same message already — drop the duplicate.
      delete pendingSendsRef.current[localId];
      if (data) {
        setMessages(prev => {
          const withoutServerDupe = prev.filter(m => m.id !== (data as any).id);
          const idx = withoutServerDupe.findIndex(m => m.id === localId);
          const server = data as unknown as Message;
          if (idx === -1) return [...withoutServerDupe, server];
          const next = [...withoutServerDupe];
          next[idx] = server;
          return next;
        });
      } else {
        // No message body came back (shouldn't happen) — the optimistic
        // bubble can't stay marked 'sending' forever.
        setMessages(prev => prev.filter(m => m.id !== localId));
      }

      // Refresh conversations to update last message
      await fetchConversations(currentUser.id);

      // Scroll to bottom
      if (isNearBottomRef.current) {
        setTimeout(() => {
          messagesEndRef.current?.scrollToEnd({ animated: true });
        }, 100);
      }

      // The message is durably sent — now, and only now, drop this batch's
      // attachments from the composer strip. Filtered by uri rather than a
      // blanket setAttachments([]) so an attachment the user started picking
      // while this send was still in flight isn't wiped out too.
      const sentUris = new Set(currentAttachments.map(a => a.uri));
      setAttachments(prev => prev.filter(a => !sentUris.has(a.uri)));
      setUploadProgress({});
    } catch (error) {
      console.error('Error sending message:', error);
      // The composer text is NOT restored: it is already visible in the
      // failed bubble, and pendingSendsRef holds the payload the retry
      // re-sends. Putting it back in the input as well would let the user
      // send the same message twice without realising.
      //
      // Attachments were never cleared above (see the comment where
      // sendMessage captures `currentAttachments`), so they're already
      // sitting in the composer — nothing to restore there either.
      pendingSendsRef.current[localId] = { content: messageContent, attachments: currentAttachments };
      setMessages(prev =>
        prev.some(m => m.id === localId)
          ? prev.map(m => (m.id === localId ? { ...m, status: 'failed' as const } : m))
          : prev
      );

      // Surface the real error (expired session, rejected mime, locked
      // conversation, network drop, ...) instead of one indistinguishable
      // generic message — this is the only diagnostic a device tester gets.
      // Only on a failed RETRY, though: a first failure already says so on
      // the bubble, one tap from fixing itself, and a modal there is noise.
      if (isRetry) {
        const message =
          error instanceof Error && error.message
            ? error.message
            : 'Failed to send message. Please try again.';
        Alert.alert('Error', message);
      }
    } finally {
      setSending(false);
      setUploading(false);
    }
  }

  async function deleteMessage(messageId: string) {
    Alert.alert(
      'Delete Message',
      'Are you sure you want to delete this message?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              // Through the API: a staff delete removes the message for
              // everyone, a participant deleting their own message only hides
              // it for them. Writing is_deleted here applied the staff
              // behaviour to everyone, so an athlete could destroy a message
              // out of a coach's inbox.
              await deleteMessageApi(messageId);

              setMessages(prev => prev.filter(m => m.id !== messageId));
              await fetchConversations(currentUser.id);
            } catch (error) {
              console.error('Error deleting message:', error);
              Alert.alert('Error', error instanceof Error ? error.message : 'Failed to delete message.');
            }
          },
        },
      ]
    );
  }

  async function deleteConversation(conversationId: string) {
    Alert.alert(
      'Delete Conversation',
      'Are you sure you want to delete this conversation?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              // For athletes, archive the conversation
              await supabase
                .from('conversation_participants')
                .update({ is_archived: true })
                .eq('conversation_id', conversationId)
                .eq('user_id', currentUser.id);

              setConversations(prev => prev.filter(c => c.id !== conversationId));
              if (selectedConversation?.id === conversationId) {
                setSelectedConversation(null);
                setMessages([]);
              }
            } catch (error) {
              console.error('Error deleting conversation:', error);
              Alert.alert('Error', 'Failed to delete conversation.');
            }
          },
        },
      ]
    );
  }

  async function fetchAvailableUsers() {
    setLoadingUsers(true);
    try {
      // The rules for who may message whom live on the server and are enforced
      // when the conversation is created. This screen used to reimplement them
      // against Postgres directly, so the picker and the create endpoint could
      // disagree -- and did: the local copy offered every staff member to a
      // coach, and checked for an 'admin' role this database does not have.
      const recipients = await fetchAvailableRecipients();
      setAvailableUsers(recipients as Profile[]);
    } catch (error) {
      console.error('Error fetching available users:', error);
      Alert.alert('Error', error instanceof Error ? error.message : 'Could not load recipients.');
      setAvailableUsers([]);
    } finally {
      setLoadingUsers(false);
    }
  }

  async function createNewConversation() {
    if (!selectedUserId || !orgId) return;

    setCreatingConversation(true);
    try {
      // Through the API, not the RPC directly. Calling the RPC from here
      // skipped the server's permission check entirely: any user could open a
      // conversation with any id, and the restriction lived only in this
      // screen's own picker.
      const created = await createDirectConversation(selectedUserId);
      const conversationId = created?.id;

      if (conversationId) {
        // Close dialog first
        setShowNewConversationDialog(false);
        setSelectedUserId(null);
        setUserSearchQuery('');

        // Refresh conversations list
        await fetchConversations(currentUser.id);

        // Fetch the full conversation data to select it
        const { data: convData } = await supabase
          .from('conversations')
          .select(`
            id,
            type,
            title,
            is_locked,
            updated_at,
            participants:conversation_participants (
              user_id,
              profiles:user_id (
                id,
                first_name,
                last_name,
                email,
                avatar_url
              )
            )
          `)
          .eq('id', conversationId)
          .single();

        if (convData) {
          // Auto-select the conversation to open the chat
          const fullConversation: Conversation = {
            ...convData,
            unread_count: 0,
          };
          selectConversation(fullConversation);
        }
      }
    } catch (error) {
      console.error('Error creating conversation:', error);
      Alert.alert('Error', error instanceof Error ? error.message : 'Failed to start conversation.');
    } finally {
      setCreatingConversation(false);
    }
  }

  function getConversationTitle(conversation: Conversation): string {
    if (conversation.title) return conversation.title;

    if (!conversation.participants || conversation.participants.length === 0) {
      return 'Conversation';
    }

    if (conversation.type === 'direct') {
      const otherParticipant = conversation.participants.find(
        p => p.user_id !== currentUser?.id
      );
      if (otherParticipant?.profiles) {
        const { first_name, last_name, email } = otherParticipant.profiles;
        return first_name || last_name
          ? `${first_name || ''} ${last_name || ''}`.trim()
          : email;
      }
    }
    return 'Conversation';
  }

  function getInitials(profile: Profile): string {
    const first = profile?.first_name?.[0] || '';
    const last = profile?.last_name?.[0] || '';
    return (first + last).toUpperCase() || profile?.email?.[0]?.toUpperCase() || '?';
  }

  function formatTime(dateString: string): string {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  function formatMessageTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  // Extract YouTube video ID from URL
  function extractYouTubeVideoId(url: string): string | null {
    const patterns = [
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
      /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    ];
    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) return match[1];
    }
    return null;
  }

  // Check if message content contains a YouTube URL
  function getYouTubeVideoId(content: string): string | null {
    const urlPattern = /(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)[^\s]+)/gi;
    const matches = content.match(urlPattern);
    if (matches) {
      for (const match of matches) {
        const videoId = extractYouTubeVideoId(match);
        if (videoId) return videoId;
      }
    }
    return null;
  }

  // ImagePicker reports `duration` in MILLISECONDS (and only for videos —
  // a photo asset has none). lib/videoAttachment.prepareVideo already reads
  // it that way, so this converts the same direction. A photo (undefined)
  // normalizes to 0 so it never trips a duration check.
  function normalizeAssetDurationSeconds(duration: number | null | undefined): number {
    if (!duration || !Number.isFinite(duration)) return 0;
    return Math.round(duration / 1000);
  }

  // Pick image from library
  async function pickImage() {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please allow access to your photo library to send images.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 0.8,
        // `allowsEditing` is a single option for this whole call, not scoped
        // to the media type the user ends up picking — with mediaTypes
        // covering both images and videos, turning it on forced every picked
        // PHOTO through iOS's square-crop screen too (a regression from
        // before this branch) and disabled multi-select. Dropped it in favor
        // of `videoMaxDuration` below plus `prepareVideo`'s VideoTooLongError
        // guard (lib/videoAttachment.ts): an over-length library video is
        // rejected with a clear error instead of silently accepted, it just
        // can't be trimmed in-picker anymore — the user has to pick a
        // shorter clip or trim it in Photos first.
        videoMaxDuration: MAX_VIDEO_DURATION_SECONDS,
      });

      if (!result.canceled && result.assets) {
        // `videoMaxDuration` only trims what the picker RECORDS; a video
        // already in the library comes back at its full length, so an
        // over-length clip used to be accepted here and only rejected
        // minutes later, after compression, by prepareVideo's
        // VideoTooLongError. Reject it at pick time instead.
        const overLength = result.assets.filter(
          (asset) => normalizeAssetDurationSeconds(asset.duration) > MAX_VIDEO_DURATION_SECONDS
        );
        if (overLength.length > 0) {
          Alert.alert('Video Too Long', `Videos must be ${MAX_VIDEO_DURATION_SECONDS} seconds or shorter.`);
        }
        const accepted = result.assets.filter(
          (asset) => normalizeAssetDurationSeconds(asset.duration) <= MAX_VIDEO_DURATION_SECONDS
        );
        if (accepted.length === 0) return;

        const newAttachments = accepted.map(asset => {
          let mimeType = asset.mimeType || (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
          let fileName = asset.fileName || `file_${Date.now()}`;

          if (mimeType === 'image/heic' || mimeType === 'image/heif') {
            mimeType = 'image/jpeg';
            fileName = fileName.replace(/\.heic$/i, '.jpg').replace(/\.heif$/i, '.jpg');
          }

          return {
            uri: asset.uri,
            name: fileName,
            type: mimeType,
            size: asset.fileSize,
            duration: asset.duration ?? undefined,
            width: asset.width,
            height: asset.height,
          };
        });
        setAttachments(prev => [...prev, ...newAttachments]);
      }
    } catch (error) {
      console.error('Error picking image:', error);
      Alert.alert('Error', 'Failed to open photo library. Please try again.');
    }
  }

  // Take photo with camera
  async function takePhoto() {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please allow camera access to take photos.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setAttachments(prev => [...prev, {
          uri: asset.uri,
          name: asset.fileName || `photo_${Date.now()}.jpg`,
          type: asset.mimeType || 'image/jpeg',
          size: asset.fileSize,
          width: asset.width,
          height: asset.height,
        }]);
      }
    } catch (error) {
      console.error('Error taking photo:', error);
      Alert.alert('Error', 'Failed to open camera. Please try again.');
    }
  }

  // Record video with camera
  async function recordVideo() {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please allow camera access to record video.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['videos'],
        videoMaxDuration: MAX_VIDEO_DURATION_SECONDS,
        videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
      });

      if (!result.canceled && result.assets[0]) {
        const asset = result.assets[0];
        setAttachments(prev => [...prev, {
          uri: asset.uri,
          name: asset.fileName || `video_${Date.now()}.mp4`,
          type: 'video/mp4',
          size: asset.fileSize,
          duration: asset.duration ?? undefined,
        }]);
      }
    } catch (error) {
      console.error('Error recording video:', error);
      Alert.alert('Error', 'Failed to open the camera. Please try again.');
    }
  }

  // Show attachment menu - toggle the popup
  function showAttachmentOptions() {
    setShowAttachmentMenu(!showAttachmentMenu);
  }

  // Handle attachment option selection
  function handleAttachmentOption(option: 'photo' | 'camera' | 'video' | 'document') {
    setShowAttachmentMenu(false);
    // Small delay to ensure menu closes before picker opens
    setTimeout(() => {
      if (option === 'photo') {
        pickImage();
      } else if (option === 'camera') {
        takePhoto();
      } else if (option === 'video') {
        recordVideo();
      } else if (option === 'document') {
        pickDocument();
      }
    }, 100);
  }

  // Pick document
  async function pickDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
      });

      if (!result.canceled && result.assets) {
        // The server rejects anything over MAX_ATTACHMENT_BYTES at signUpload
        // time, which meant the user watched a 300MB file upload before being
        // told no. Check it here, before it is ever added to the composer.
        const tooLarge = result.assets.filter((a) => (a.size ?? 0) > MAX_ATTACHMENT_BYTES);
        if (tooLarge.length > 0) {
          const limitMb = Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024));
          Alert.alert(
            'File Too Large',
            tooLarge.length === 1
              ? `"${tooLarge[0].name}" is larger than ${limitMb}MB and can't be sent.`
              : `${tooLarge.length} files are larger than ${limitMb}MB and can't be sent.`
          );
        }
        const accepted = result.assets.filter((a) => (a.size ?? 0) <= MAX_ATTACHMENT_BYTES);
        if (accepted.length === 0) return;

        const newAttachments = accepted.map(asset => ({
          uri: asset.uri,
          name: asset.name,
          type: asset.mimeType || 'application/octet-stream',
          size: asset.size,
        }));
        setAttachments(prev => [...prev, ...newAttachments]);
      }
    } catch (error) {
      console.error('Error picking document:', error);
      Alert.alert('Error', 'Failed to pick document. Please try again.');
    }
  }

  // Remove attachment
  function removeAttachment(index: number) {
    setAttachments(prev => {
      const removed = prev[index];
      if (removed) {
        delete uploadedAttachmentsCacheRef.current[removed.uri];
      }
      return prev.filter((_, i) => i !== index);
    });
  }

  // Opens a video attachment in the fullscreen player. Per the Task 14
  // carry-forward ruling, expo-video's player is not handed the
  // `/api/messages/attachments/...` endpoint URL directly — it has no cookie
  // session and isn't trusted to carry an Authorization header through that
  // endpoint's 302 redirect to Supabase Storage. A stored attachment is
  // resolved to its signed URL first, here, with the header attached to
  // THIS request; a legacy pre-migration attachment's public file_url needs
  // no resolution and is used as-is.
  async function openVideoAttachment(attachment: { storage_path?: string; file_url?: string }) {
    if (attachment.storage_path) {
      try {
        const resolved = await resolveAttachmentDirectUrl(attachment.storage_path);
        setPlayingVideoUri(resolved);
      } catch (error) {
        console.error('Could not resolve video URL:', error);
        Alert.alert('Error', 'Could not load this video. Please try again.');
      }
    } else if (attachment.file_url) {
      setPlayingVideoUri(attachment.file_url);
    } else {
      // Neither field present — silently doing nothing here just looks like
      // a broken tap to the user.
      Alert.alert('Error', 'This video is not available.');
    }
  }

  // Opens a document/file attachment (PDF, doc, csv, ...). Mirrors
  // openVideoAttachment above: the server deliberately drops `file_url` for
  // stored attachments (see lib/messaging/message-body.ts on the API side),
  // so a stored document must be resolved to its signed URL first via
  // `resolveAttachmentDirectUrl`; a legacy pre-migration attachment's public
  // `file_url` needs no resolution and is used as-is.
  async function openDocumentAttachment(attachment: { storage_path?: string; file_url?: string }) {
    try {
      const url = attachment.storage_path
        ? await resolveAttachmentDirectUrl(attachment.storage_path)
        : attachment.file_url;

      if (!url) {
        Alert.alert('Error', 'This file is not available.');
        return;
      }

      await Linking.openURL(url);
    } catch (error) {
      console.error('Could not open document attachment:', error);
      Alert.alert('Error', 'Could not open this file. Please try again.');
    }
  }

  // Prepares a picked file for upload: converts HEIC/HEIF to JPEG (Supabase
  // Storage and most viewers don't render HEIC) and guarantees `size` is
  // populated, since signUpload rejects a zero/missing size_bytes. The actual
  // upload (signing + streaming from disk) lives in lib/messagesApi.ts.
  async function prepareForUpload(attachment: {
    uri: string;
    name: string;
    type: string;
    size?: number;
    width?: number;
    height?: number;
  }): Promise<LocalFile & { tempUri?: string }> {
    let mimeType = attachment.type;
    let fileName = attachment.name;
    let fileUri = attachment.uri;

    // Convert HEIC/HEIF images to JPEG using ImageManipulator
    if (mimeType === 'image/heic' || mimeType === 'image/heif' || fileName.toLowerCase().endsWith('.heic') || fileName.toLowerCase().endsWith('.heif')) {
      try {
        const IM = getImageManipulator();
        if (!IM) throw new Error('expo-image-manipulator unavailable in this build');
        const manipulated = await IM.manipulateAsync(
          attachment.uri,
          [], // No transformations, just convert format
          { compress: 0.8, format: IM.SaveFormat.JPEG }
        );
        fileUri = manipulated.uri;
        mimeType = 'image/jpeg';
        fileName = fileName.replace(/\.(heic|heif)$/i, '.jpg');
      } catch (manipError) {
        console.warn('Failed to convert HEIC, trying original:', manipError);
        // Fall back to JPEG mime type anyway
        mimeType = 'image/jpeg';
        fileName = fileName.replace(/\.(heic|heif)$/i, '.jpg');
      }
    }

    // Downscale photos to a sane longest edge before upload. A modern phone
    // camera shot is 12–48MP / 4–12MB; nothing in this app ever renders one
    // above a phone screen's width, so the full-resolution original is pure
    // upload time on gym LTE and pure storage cost. 2048px is still well
    // above any display size here, and `compress` re-encodes at 0.8.
    //
    // Skipped for the HEIC branch above, which already produced a converted
    // JPEG, and for GIFs, which ImageManipulator would flatten to a single
    // frame.
    const longestEdge = Math.max(attachment.width || 0, attachment.height || 0);
    if (
      mimeType.startsWith('image/') &&
      mimeType !== 'image/gif' &&
      fileUri === attachment.uri &&
      longestEdge > MAX_IMAGE_DIMENSION
    ) {
      try {
        // Resize the LONGER edge so a portrait shot isn't upscaled — passing
        // only `width` would enlarge a tall narrow image.
        const resizeAction =
          (attachment.width || 0) >= (attachment.height || 0)
            ? { resize: { width: MAX_IMAGE_DIMENSION } }
            : { resize: { height: MAX_IMAGE_DIMENSION } };
        const IM2 = getImageManipulator();
        if (!IM2) throw new Error('expo-image-manipulator unavailable in this build');
        const resized = await IM2.manipulateAsync(
          fileUri,
          [resizeAction],
          { compress: 0.8, format: IM2.SaveFormat.JPEG }
        );
        fileUri = resized.uri;
        mimeType = 'image/jpeg';
        fileName = fileName.replace(/\.[^.]+$/, '') + '.jpg';
      } catch (resizeError) {
        // Non-fatal: send the original rather than failing the whole message.
        console.warn('Could not downscale image, sending original:', resizeError);
      }
    }

    let size = attachment.size || 0;
    if (fileUri !== attachment.uri) {
      // The file on disk is no longer the picked asset, so its reported size
      // is stale — re-read it below rather than signing an upload for the
      // wrong byte count.
      size = 0;
    }
    if (!size) {
      // This SDK's InfoOptions has no `size` flag to opt into — size comes
      // back whenever the file exists, with no extra option needed.
      const info = await FileSystem.getInfoAsync(fileUri);
      size = info.exists ? info.size ?? 0 : 0;
    }

    if (!size || !Number.isFinite(size)) {
      throw new Error(`Could not determine file size for ${fileName}`);
    }

    // `tempUri` is set only when this function created a NEW file on disk
    // (the HEIC/HEIF -> JPEG conversion above) — never the user's original
    // library asset at `attachment.uri`. The caller deletes it once the
    // upload settles, the same way uploadVideoAttachment cleans up its own
    // compressed copy. iOS shoots HEIC by default, so this is the common
    // case for photo sends, not an edge one — leaving it unhandled leaked a
    // full JPEG copy on disk for every HEIC picked.
    return {
      uri: fileUri,
      name: fileName,
      mimeType,
      size,
      tempUri: fileUri !== attachment.uri ? fileUri : undefined,
    };
  }

  // Format file size
  function formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  const filteredConversations = conversations.filter(conv =>
    getConversationTitle(conv).toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredUsers = availableUsers.filter(user => {
    const fullName = `${user.first_name || ''} ${user.last_name || ''}`.trim().toLowerCase();
    const email = user.email.toLowerCase();
    const query = userSearchQuery.toLowerCase();
    return fullName.includes(query) || email.includes(query);
  });

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#9BDDFF" />
          <Text style={styles.loadingText}>Loading messages...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Conversation List View
  if (!selectedConversation) {
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
              <Text style={styles.backButtonText}>‹ Back</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Messages</Text>
            <TouchableOpacity
              onPress={() => {
                setShowNewConversationDialog(true);
                fetchAvailableUsers();
              }}
              style={styles.newButton}
            >
              <LinearGradient
                colors={['#9BDDFF', '#7BC5F0']}
                style={styles.newButtonGradient}
              >
                <Text style={styles.newButtonText}>+ New</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>

          {/* Search */}
          <View style={styles.searchContainer}>
            <Text style={styles.searchIcon}>🔍</Text>
            <TextInput
              style={styles.searchInput}
              placeholder="Search conversations..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>
        </View>

        {/* Conversations List */}
        {filteredConversations.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>💬</Text>
            <Text style={styles.emptyTitle}>No conversations yet</Text>
            <Text style={styles.emptySubtitle}>
              {!rolesResolved ? ' ' : isStaff ? 'Start one with the button above' : 'Your coach will message you here'}
            </Text>
          </View>
        ) : (
          <FlatList
            data={filteredConversations}
            keyExtractor={item => item.id}
            contentContainerStyle={[styles.conversationsList, tabPad]}
            refreshControl={
              <RefreshControl
                refreshing={refreshingConversations}
                onRefresh={onRefreshConversations}
                tintColor="#9BDDFF" colors={["#9BDDFF"]} progressBackgroundColor="#1A1A1A"
              />
            }
            renderItem={({ item: conversation }) => {
              const otherParticipant = conversation.participants.find(
                p => p.user_id !== currentUser?.id
              );
              const isNotifications = isNotificationsConversation(conversation);

              return (
                <TouchableOpacity
                  style={[
                    styles.conversationItem,
                    selectedConversation?.id === conversation.id && styles.conversationItemSelected,
                  ]}
                  onPress={() => selectConversation(conversation)}
                  onLongPress={() => !isNotifications && deleteConversation(conversation.id)}
                >
                  {/* Avatar */}
                  {isNotifications ? (
                    <LinearGradient
                      colors={['#A855F7', '#6366F1']}
                      style={styles.avatar}
                    >
                      <Text style={styles.avatarEmoji}>🤖</Text>
                    </LinearGradient>
                  ) : (
                    <LinearGradient
                      colors={['#9BDDFF', '#7BC5F0']}
                      style={styles.avatar}
                    >
                      <Text style={styles.avatarText}>
                        {otherParticipant?.profiles ? getInitials(otherParticipant.profiles) : '?'}
                      </Text>
                    </LinearGradient>
                  )}

                  {/* Content */}
                  <View style={styles.conversationContent}>
                    <View style={styles.conversationHeader}>
                      <Text style={[
                        styles.conversationName,
                        isNotifications && styles.conversationNamePurple
                      ]} numberOfLines={1}>
                        {getConversationTitle(conversation)}
                      </Text>
                      {conversation.last_message && (
                        <Text style={styles.conversationTime}>
                          {formatTime(conversation.last_message.created_at)}
                        </Text>
                      )}
                    </View>

                    {conversation.last_message && (
                      <Text style={styles.conversationPreview} numberOfLines={1}>
                        {conversation.last_message.sender_id === currentUser?.id && 'You: '}
                        {conversation.last_message.content}
                      </Text>
                    )}
                  </View>

                  {/* Unread Badge */}
                  {conversation.unread_count > 0 && (
                    <View style={[
                      styles.unreadBadge,
                      isNotifications && styles.unreadBadgePurple
                    ]}>
                      <Text style={styles.unreadBadgeText}>
                        {conversation.unread_count}
                      </Text>
                    </View>
                  )}
                </TouchableOpacity>
              );
            }}
          />
        )}

        {/* New Conversation Modal */}
        <Modal
          visible={showNewConversationDialog}
          animationType="slide"
          transparent
          onRequestClose={() => setShowNewConversationDialog(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>New Message</Text>
              <Text style={styles.modalSubtitle}>Select a person to start a conversation</Text>

              {/* User Search */}
              <View style={styles.modalSearchContainer}>
                <Text style={styles.searchIcon}>🔍</Text>
                <TextInput
                  style={styles.modalSearchInput}
                  placeholder="Search by name or email..."
                  placeholderTextColor="rgba(255,255,255,0.4)"
                  value={userSearchQuery}
                  onChangeText={setUserSearchQuery}
                />
              </View>

              {/* User List */}
              <ScrollView style={styles.userList}>
                {loadingUsers ? (
                  <View style={styles.userListLoading}>
                    <ActivityIndicator size="small" color="#9BDDFF" />
                  </View>
                ) : filteredUsers.length === 0 ? (
                  <Text style={styles.userListEmpty}>
                    {userSearchQuery ? 'No users found' : 'No one available to message'}
                  </Text>
                ) : (
                  filteredUsers.map(user => {
                    // Determine role label
                    const getRoleLabel = (role?: string) => {
                      if (role === 'admin' || role === 'super_admin') return 'Admin';
                      if (role === 'director') return 'Director';
                      if (role === 'coach') return 'Coach';
                      return null;
                    };
                    const roleLabel = getRoleLabel(user.app_role);
                    const isAdmin = user.app_role === 'admin' || user.app_role === 'super_admin';

                    return (
                      <TouchableOpacity
                        key={user.id}
                        style={[
                          styles.userItem,
                          selectedUserId === user.id && styles.userItemSelected,
                        ]}
                        onPress={() => setSelectedUserId(user.id)}
                      >
                        <LinearGradient
                          colors={isAdmin ? ['#A855F7', '#9333EA'] : ['#9BDDFF', '#7BC5F0']}
                          style={styles.userAvatar}
                        >
                          <Text style={styles.userAvatarText}>{getInitials(user)}</Text>
                        </LinearGradient>
                        <View style={styles.userInfo}>
                          <View style={styles.userNameRow}>
                            <Text style={styles.userName}>
                              {user.first_name || user.last_name
                                ? `${user.first_name || ''} ${user.last_name || ''}`.trim()
                                : user.email}
                            </Text>
                            {roleLabel && (
                              <View style={[
                                styles.roleBadge,
                                isAdmin ? styles.roleBadgeAdmin : styles.roleBadgeCoach
                              ]}>
                                <Text style={[
                                  styles.roleBadgeText,
                                  isAdmin ? styles.roleBadgeTextAdmin : styles.roleBadgeTextCoach
                                ]}>
                                  {roleLabel}
                                </Text>
                              </View>
                            )}
                          </View>
                          {(user.first_name || user.last_name) && (
                            <Text style={styles.userEmail}>{user.email}</Text>
                          )}
                        </View>
                        {selectedUserId === user.id && (
                          <View style={styles.selectedIndicator}>
                            <View style={styles.selectedIndicatorInner} />
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>

              {/* Actions */}
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancelButton}
                  onPress={() => {
                    setShowNewConversationDialog(false);
                    setSelectedUserId(null);
                    setUserSearchQuery('');
                  }}
                >
                  <Text style={styles.modalCancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.modalStartButton,
                    (!selectedUserId || creatingConversation) && styles.modalStartButtonDisabled,
                  ]}
                  onPress={createNewConversation}
                  disabled={!selectedUserId || creatingConversation}
                >
                  <LinearGradient
                    colors={['#9BDDFF', '#7BC5F0']}
                    style={styles.modalStartButtonGradient}
                  >
                    <Text style={styles.modalStartButtonText}>
                      {creatingConversation ? 'Starting...' : 'Start Conversation'}
                    </Text>
                  </LinearGradient>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    );
  }

  // Conversation View
  const isNotificationsChat = selectedConversation ? isNotificationsConversation(selectedConversation) : false;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        // Android needs an explicit behavior too — with `undefined` the
        // composer sat under the soft keyboard. 'height' is the behavior
        // that works with the pan windowSoftInputMode set in app.json.
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* Chat Header */}
        <View style={[
          styles.chatHeader,
          isNotificationsChat && styles.chatHeaderPurple
        ]}>
          <TouchableOpacity
            onPress={() => {
              setSelectedConversation(null);
              setMessages([]);
            }}
            style={styles.chatBackButton}
          >
            <Text style={[
              styles.chatBackButtonText,
              isNotificationsChat && styles.chatBackButtonTextPurple
            ]}>‹</Text>
          </TouchableOpacity>

          <View style={styles.chatHeaderInfo}>
            {isNotificationsChat && (
              <View style={styles.chatHeaderAvatarContainer}>
                <LinearGradient
                  colors={['#A855F7', '#6366F1']}
                  style={styles.chatHeaderAvatar}
                >
                  <Text style={styles.chatHeaderAvatarEmoji}>🤖</Text>
                </LinearGradient>
              </View>
            )}
            <View>
              <Text style={[
                styles.chatHeaderTitle,
                isNotificationsChat && styles.chatHeaderTitlePurple
              ]} numberOfLines={1}>
                {getConversationTitle(selectedConversation)}
              </Text>
              <Text style={styles.chatHeaderSubtitle}>
                {isNotificationsChat
                  ? 'Automated notifications from the system'
                  : selectedConversation.type === 'direct' ? 'Direct Message' : 'Group'}
              </Text>
            </View>
          </View>

          {!isNotificationsChat && (
            <TouchableOpacity
              onPress={() => deleteConversation(selectedConversation.id)}
              style={styles.chatDeleteButton}
            >
              <Text style={styles.chatDeleteButtonText}>🗑️</Text>
            </TouchableOpacity>
          )}
          {isNotificationsChat && <View style={styles.chatDeleteButton} />}
        </View>

        {/* Messages */}
        <ScrollView
          ref={messagesEndRef}
          style={styles.messagesContainer}
          contentContainerStyle={styles.messagesContent}
          // Only follow new content when the user is already reading the
          // bottom of the thread (or just sent something). This used to
          // scrollToEnd unconditionally, so anything that changed content
          // height — an image finishing its load, a YouTube embed sizing
          // itself, a realtime message arriving — yanked the view away from
          // whatever the user had scrolled back to read.
          onScroll={handleMessagesScroll}
          scrollEventThrottle={16}
          onContentSizeChange={() => {
            if (isNearBottomRef.current || shouldForceScrollRef.current) {
              shouldForceScrollRef.current = false;
              messagesEndRef.current?.scrollToEnd({ animated: false });
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshingMessages}
              onRefresh={onRefreshMessages}
              tintColor="#9BDDFF" colors={["#9BDDFF"]} progressBackgroundColor="#1A1A1A"
            />
          }
          // Keeps the row the user is reading pinned while an older page is
          // prepended above it. Index 1 skips the "Load earlier" header.
          maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
        >
          {/* Load-older control. An explicit button rather than an
              on-scroll-to-top trigger: this ScrollView already owns a
              pull-to-refresh gesture at the top, and stacking an
              auto-paginate on the same edge fires it every time the user
              flicks up. */}
          {hasMoreMessages && (
            <TouchableOpacity
              style={styles.loadEarlierButton}
              onPress={loadOlderMessages}
              disabled={loadingOlder}
            >
              {loadingOlder ? (
                <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
              ) : (
                <Text style={styles.loadEarlierText}>Load earlier messages</Text>
              )}
            </TouchableOpacity>
          )}

          {messages.map((message) => {
            const isOwn = message.sender_id === currentUser?.id;
            const isSystemMessage = message.is_system_message === true;
            const youtubeVideoId = getYouTubeVideoId(message.content);

            // System message rendering
            if (isSystemMessage) {
              return (
                <View key={message.id} style={styles.messageRow}>
                  <LinearGradient
                    colors={['#A855F7', '#6366F1']}
                    style={styles.messageAvatar}
                  >
                    <Text style={styles.systemMessageAvatarEmoji}>🤖</Text>
                  </LinearGradient>

                  <View style={styles.systemMessageBubble}>
                    <Text style={styles.systemMessageSender}>Automation</Text>
                    <Text style={styles.systemMessageText}>{message.content}</Text>
                    <Text style={styles.systemMessageTime}>
                      {formatMessageTime(message.created_at)}
                    </Text>
                  </View>
                </View>
              );
            }

            return (
              <TouchableOpacity
                key={message.id}
                style={[styles.messageRow, isOwn && styles.messageRowOwn]}
                // `message.status` marks an optimistic bubble whose server
                // row doesn't exist yet — there is nothing to delete.
                onLongPress={() => isOwn && !message.status && deleteMessage(message.id)}
                activeOpacity={0.8}
              >
                {!isOwn && (
                  <LinearGradient
                    colors={['#9BDDFF', '#7BC5F0']}
                    style={styles.messageAvatar}
                  >
                    <Text style={styles.messageAvatarText}>
                      {message.sender ? getInitials(message.sender) : '?'}
                    </Text>
                  </LinearGradient>
                )}

                <View style={[styles.messageBubble, isOwn ? styles.messageBubbleOwn : styles.messageBubbleOther]}>
                  {isOwn ? (
                    <LinearGradient
                      colors={['#9BDDFF', '#7BC5F0']}
                      style={styles.messageBubbleGradient}
                    >
                      {/* Attachments for own messages */}
                      {message.attachments && message.attachments.length > 0 && (
                        <View style={styles.attachmentsContainer}>
                          {message.attachments.map((attachment, idx) => (
                            <TouchableOpacity
                              key={idx}
                              onPress={() => {
                                if (attachment.file_type === 'image') {
                                  setViewingImage(
                                    attachment.storage_path
                                      ? attachmentUrl(attachment.storage_path)
                                      : attachment.file_url ?? null
                                  );
                                } else if (attachment.file_type !== 'video') {
                                  openDocumentAttachment(attachment);
                                }
                                // video: no-op — VideoAttachmentPreview handles its own press.
                              }}
                            >
                              {attachment.file_type === 'image' ? (
                                // Holds off until auth headers exist, and
                                // retries once through a freshly signed URL
                                // if the load fails — see the component.
                                <MessageAttachmentImage
                                  storagePath={attachment.storage_path}
                                  fileUrl={attachment.file_url}
                                  endpointUrl={
                                    attachment.storage_path ? attachmentUrl(attachment.storage_path) : ''
                                  }
                                  authHeaders={authHeaders}
                                  authHeadersReady={authHeadersReady}
                                />
                              ) : attachment.file_type === 'video' ? (
                                (attachment.mime_type || '').includes('youtube') ||
                                (attachment.mime_type || '').includes('vimeo') ? (
                                  <LinkEmbed url={attachment.file_url ?? ''} />
                                ) : attachment.thumbnail_path && !authHeadersReady ? (
                                  // Same reasoning as the image case above —
                                  // the poster is fetched through the same
                                  // authorizing endpoint.
                                  <View style={[styles.attachmentImage, styles.attachmentImagePending]}>
                                    <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
                                  </View>
                                ) : (
                                  <VideoAttachmentPreview
                                    attachment={attachment}
                                    authHeaders={authHeaders}
                                    onPress={() => openVideoAttachment(attachment)}
                                  />
                                )
                              ) : (
                                <View style={styles.fileAttachment}>
                                  <Text style={styles.fileIcon}>📎</Text>
                                  <View style={styles.fileInfo}>
                                    <Text style={styles.attachmentFileName} numberOfLines={1}>
                                      {attachment.file_name}
                                    </Text>
                                    {attachment.file_size > 0 && (
                                      <Text style={styles.attachmentFileSize}>
                                        {formatFileSize(attachment.file_size)}
                                      </Text>
                                    )}
                                  </View>
                                </View>
                              )}
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

                      {/* YouTube Embed for own messages */}
                      {youtubeVideoId && (
                        <View style={styles.youtubeContainer}>
                          <YoutubePlayer
                            height={160}
                            width={SCREEN_WIDTH * 0.65}
                            videoId={youtubeVideoId}
                            play={false}
                          />
                        </View>
                      )}

                      {message.content && (
                        <Text style={[styles.messageText, styles.messageTextOwn]}>
                          {message.content}
                        </Text>
                      )}
                      {/* Optimistic bubble: this send hasn't been confirmed
                          by the server yet. The real attachment records
                          don't exist until it is, so the count stands in for
                          the thumbnails. */}
                      {message.status && (message.localAttachmentCount ?? 0) > 0 && (
                        <Text style={[styles.messageText, styles.messageTextOwn]}>
                          📎 {message.localAttachmentCount} attachment
                          {message.localAttachmentCount === 1 ? '' : 's'}
                        </Text>
                      )}
                      {message.status === 'failed' ? (
                        <TouchableOpacity onPress={() => retrySend(message.id)} disabled={sending}>
                          <Text style={styles.messageFailedText}>Not sent · Tap to retry</Text>
                        </TouchableOpacity>
                      ) : (
                        <Text style={[styles.messageTime, styles.messageTimeOwn]}>
                          {message.status === 'sending' ? 'Sending…' : formatMessageTime(message.created_at)}
                        </Text>
                      )}
                    </LinearGradient>
                  ) : (
                    <>
                      {/* Attachments for other messages */}
                      {message.attachments && message.attachments.length > 0 && (
                        <View style={styles.attachmentsContainer}>
                          {message.attachments.map((attachment, idx) => (
                            <TouchableOpacity
                              key={idx}
                              onPress={() => {
                                if (attachment.file_type === 'image') {
                                  setViewingImage(
                                    attachment.storage_path
                                      ? attachmentUrl(attachment.storage_path)
                                      : attachment.file_url ?? null
                                  );
                                } else if (attachment.file_type !== 'video') {
                                  openDocumentAttachment(attachment);
                                }
                                // video: no-op — VideoAttachmentPreview handles its own press.
                              }}
                            >
                              {attachment.file_type === 'image' ? (
                                // Holds off until auth headers exist, and
                                // retries once through a freshly signed URL
                                // if the load fails — see the component.
                                <MessageAttachmentImage
                                  storagePath={attachment.storage_path}
                                  fileUrl={attachment.file_url}
                                  endpointUrl={
                                    attachment.storage_path ? attachmentUrl(attachment.storage_path) : ''
                                  }
                                  authHeaders={authHeaders}
                                  authHeadersReady={authHeadersReady}
                                />
                              ) : attachment.file_type === 'video' ? (
                                (attachment.mime_type || '').includes('youtube') ||
                                (attachment.mime_type || '').includes('vimeo') ? (
                                  <LinkEmbed url={attachment.file_url ?? ''} />
                                ) : attachment.thumbnail_path && !authHeadersReady ? (
                                  // Same reasoning as the image case above —
                                  // the poster is fetched through the same
                                  // authorizing endpoint.
                                  <View style={[styles.attachmentImage, styles.attachmentImagePending]}>
                                    <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
                                  </View>
                                ) : (
                                  <VideoAttachmentPreview
                                    attachment={attachment}
                                    authHeaders={authHeaders}
                                    onPress={() => openVideoAttachment(attachment)}
                                  />
                                )
                              ) : (
                                <View style={styles.fileAttachmentOther}>
                                  <Text style={styles.fileIcon}>📎</Text>
                                  <View style={styles.fileInfo}>
                                    <Text style={styles.attachmentFileNameOther} numberOfLines={1}>
                                      {attachment.file_name}
                                    </Text>
                                    {attachment.file_size > 0 && (
                                      <Text style={styles.attachmentFileSizeOther}>
                                        {formatFileSize(attachment.file_size)}
                                      </Text>
                                    )}
                                  </View>
                                </View>
                              )}
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}

                      {/* YouTube Embed for other messages */}
                      {youtubeVideoId && (
                        <View style={styles.youtubeContainer}>
                          <YoutubePlayer
                            height={160}
                            width={SCREEN_WIDTH * 0.65}
                            videoId={youtubeVideoId}
                            play={false}
                          />
                        </View>
                      )}

                      {message.content && (
                        <Text style={styles.messageText}>{message.content}</Text>
                      )}
                      <Text style={styles.messageTime}>
                        {formatMessageTime(message.created_at)}
                      </Text>
                    </>
                  )}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Compression runs for real seconds; without this the composer looks
            frozen/crashed while it's happening. */}
        {!isNotificationsChat && preparingVideo && (
          <View style={styles.preparingVideoContainer}>
            <ActivityIndicator size="small" color="rgba(255,255,255,0.7)" />
            <Text style={styles.preparingVideoText}>Preparing video…</Text>
          </View>
        )}

        {/* Attachment Preview - only show if not notifications channel */}
        {!isNotificationsChat && attachments.length > 0 && (
          <View style={styles.attachmentPreviewContainer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {attachments.map((attachment, index) => {
                const isUploadingThis = sending && uploadProgress[attachment.uri] !== undefined;
                return (
                  <View
                    key={index}
                    style={[styles.attachmentPreviewItem, sending && styles.attachmentPreviewItemSending]}
                  >
                    {attachment.type.startsWith('image/') ? (
                      <Image
                        source={{ uri: attachment.uri }}
                        style={styles.attachmentPreviewImage}
                        resizeMode="cover"
                      />
                    ) : attachment.type.startsWith('video/') ? (
                      <View style={styles.attachmentPreviewFile}>
                        <Text style={styles.attachmentPreviewIcon}>🎬</Text>
                      </View>
                    ) : (
                      <View style={styles.attachmentPreviewFile}>
                        <Text style={styles.attachmentPreviewIcon}>📎</Text>
                      </View>
                    )}
                    {isUploadingThis && (
                      <View style={styles.attachmentPreviewSendingOverlay}>
                        <ActivityIndicator size="small" color="#fff" />
                      </View>
                    )}
                    {/* Disabled while sending: this attachment is already
                        captured in the send's own closure, so removing it
                        from view here couldn't stop or change its upload —
                        only confuse the user about what's actually in
                        flight. */}
                    <TouchableOpacity
                      style={[styles.removeAttachmentButton, sending && styles.removeAttachmentButtonDisabled]}
                      onPress={() => removeAttachment(index)}
                      disabled={sending}
                    >
                      <Text style={styles.removeAttachmentText}>×</Text>
                    </TouchableOpacity>
                    <Text style={styles.attachmentPreviewName} numberOfLines={1}>
                      {attachment.name}
                    </Text>
                    {uploadProgress[attachment.uri] !== undefined && uploadProgress[attachment.uri] < 100 && (
                      <View style={styles.progressTrack}>
                        <View style={[styles.progressFill, { width: `${uploadProgress[attachment.uri]}%` }]} />
                      </View>
                    )}
                    {uploadErrors[attachment.uri] && (
                      <Text style={styles.uploadError} numberOfLines={2}>
                        {uploadErrors[attachment.uri]}
                      </Text>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Message Input - show read-only message for notifications channel */}
        {isNotificationsChat ? (
          <View style={styles.notificationsInputContainer}>
            <Text style={styles.notificationsInputText}>
              This is an automated notification channel. You cannot reply to these messages.
            </Text>
          </View>
        ) : (
          <View style={styles.inputContainer}>
            {/* Attachment Button */}
            <TouchableOpacity
              style={styles.attachmentButton}
              onPress={showAttachmentOptions}
            >
              <Text style={styles.attachmentButtonText}>+</Text>
            </TouchableOpacity>

            <TextInput
              style={styles.messageInput}
              placeholder="Type a message..."
              placeholderTextColor="rgba(255,255,255,0.4)"
              value={newMessage}
              onChangeText={setNewMessage}
              multiline
              maxLength={2000}
            />
            <TouchableOpacity
              style={[
                styles.sendButton,
                (!newMessage.trim() && attachments.length === 0 || sending) && styles.sendButtonDisabled,
              ]}
              onPress={sendMessage}
              disabled={(!newMessage.trim() && attachments.length === 0) || sending}
            >
              <LinearGradient
                colors={['#9BDDFF', '#7BC5F0']}
                style={styles.sendButtonGradient}
              >
                {sending || uploading ? (
                  <ActivityIndicator size="small" color="#000" />
                ) : (
                  <Text style={styles.sendButtonText}>➤</Text>
                )}
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}

        {/* Attachment Menu Popup - positioned above the + button */}
        {showAttachmentMenu && (
          <>
            {/* Backdrop to close menu when tapping outside */}
            <TouchableOpacity
              style={styles.attachmentMenuBackdrop}
              activeOpacity={1}
              onPress={() => setShowAttachmentMenu(false)}
            />
            {/* Menu popup */}
            <View style={styles.attachmentMenuPopup}>
              <TouchableOpacity
                style={styles.attachmentMenuPopupItem}
                onPress={() => handleAttachmentOption('photo')}
              >
                <Text style={styles.attachmentMenuIcon}>🖼️</Text>
                <Text style={styles.attachmentMenuText}>Photo/Video</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.attachmentMenuPopupItem}
                onPress={() => handleAttachmentOption('camera')}
              >
                <Text style={styles.attachmentMenuIcon}>📷</Text>
                <Text style={styles.attachmentMenuText}>Camera</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.attachmentMenuPopupItem}
                onPress={() => handleAttachmentOption('video')}
              >
                <Text style={styles.attachmentMenuIcon}>🎥</Text>
                <Text style={styles.attachmentMenuText}>Record Video</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.attachmentMenuPopupItem}
                onPress={() => handleAttachmentOption('document')}
              >
                <Text style={styles.attachmentMenuIcon}>📄</Text>
                <Text style={styles.attachmentMenuText}>Document</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* Full Screen Image Viewer Modal */}
        <Modal
          visible={viewingImage !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setViewingImage(null)}
        >
          <TouchableOpacity
            style={styles.imageViewerOverlay}
            activeOpacity={1}
            onPress={() => setViewingImage(null)}
          >
            <View style={styles.imageViewerContainer}>
              {viewingImage && (
                <Image
                  source={{ uri: viewingImage, headers: authHeaders }}
                  style={styles.imageViewerImage}
                  resizeMode="contain"
                />
              )}
            </View>
            <TouchableOpacity
              style={styles.imageViewerCloseButton}
              onPress={() => setViewingImage(null)}
            >
              <Text style={styles.imageViewerCloseText}>×</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>

        <VideoPlayerModal
          uri={playingVideoUri}
          visible={!!playingVideoUri}
          onClose={() => setPlayingVideoUri(null)}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 14,
    color: 'rgba(255,255,255,0.5)',
  },
  header: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  backButton: {
    padding: 4,
  },
  backButtonText: {
    fontSize: 16,
    color: '#9BDDFF',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
  },
  newButton: {
    borderRadius: 8,
    overflow: 'hidden',
  },
  newButtonGradient: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  newButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#000000',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 8,
    paddingHorizontal: 12,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    height: 40,
    color: '#FFFFFF',
    fontSize: 14,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 16,
    opacity: 0.5,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.6)',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.4)',
  },
  conversationsList: {
    padding: 8,
  },
  conversationItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    marginBottom: 4,
  },
  conversationItemSelected: {
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  avatarText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#000000',
  },
  conversationContent: {
    flex: 1,
    minWidth: 0,
  },
  conversationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 4,
  },
  conversationName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
    flex: 1,
    marginRight: 8,
  },
  conversationNamePurple: {
    color: '#A855F7',
  },
  avatarEmoji: {
    fontSize: 20,
  },
  conversationTime: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.4)',
  },
  conversationPreview: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.5)',
  },
  unreadBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#9BDDFF',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  unreadBadgePurple: {
    backgroundColor: '#A855F7',
  },
  unreadBadgeText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#000000',
  },
  // Chat View Styles
  keyboardAvoid: {
    flex: 1,
  },
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  chatHeaderPurple: {
    backgroundColor: 'rgba(168, 85, 247, 0.1)',
    borderBottomColor: 'rgba(168, 85, 247, 0.2)',
  },
  chatBackButton: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatBackButtonText: {
    fontSize: 28,
    color: '#9BDDFF',
    fontWeight: '300',
  },
  chatBackButtonTextPurple: {
    color: '#A855F7',
  },
  chatHeaderInfo: {
    flex: 1,
    marginLeft: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  chatHeaderAvatarContainer: {
    marginRight: 10,
  },
  chatHeaderAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatHeaderAvatarEmoji: {
    fontSize: 18,
  },
  chatHeaderTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  chatHeaderTitlePurple: {
    color: '#A855F7',
  },
  chatHeaderSubtitle: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.5)',
  },
  chatDeleteButton: {
    width: 40,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatDeleteButtonText: {
    fontSize: 20,
  },
  messagesContainer: {
    flex: 1,
  },
  messagesContent: {
    padding: 16,
    paddingBottom: 8,
  },
  messageFailedText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F87171',
    marginTop: 4,
  },
  loadEarlierButton: {
    alignSelf: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    marginBottom: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    minHeight: 32,
    justifyContent: 'center',
  },
  loadEarlierText: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
    fontWeight: '600',
  },
  messageRow: {
    flexDirection: 'row',
    marginBottom: 12,
    alignItems: 'flex-end',
  },
  messageRowOwn: {
    justifyContent: 'flex-end',
  },
  messageAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  messageAvatarText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#000000',
  },
  // System message styles
  systemMessageAvatarEmoji: {
    fontSize: 16,
  },
  systemMessageBubble: {
    maxWidth: '75%',
    borderRadius: 16,
    borderBottomLeftRadius: 4,
    padding: 12,
    backgroundColor: 'rgba(168, 85, 247, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(168, 85, 247, 0.3)',
  },
  systemMessageSender: {
    fontSize: 12,
    fontWeight: '600',
    color: '#A855F7',
    marginBottom: 4,
  },
  systemMessageText: {
    fontSize: 15,
    color: '#FFFFFF',
    lineHeight: 22,
  },
  systemMessageTime: {
    fontSize: 11,
    color: 'rgba(168, 85, 247, 0.7)',
    marginTop: 6,
  },
  messageBubble: {
    maxWidth: '75%',
    borderRadius: 16,
    overflow: 'hidden',
  },
  messageBubbleOwn: {
    borderBottomRightRadius: 4,
  },
  messageBubbleOther: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderBottomLeftRadius: 4,
    padding: 12,
  },
  messageBubbleGradient: {
    padding: 12,
  },
  messageText: {
    fontSize: 15,
    color: '#FFFFFF',
    lineHeight: 20,
  },
  messageTextOwn: {
    color: '#000000',
  },
  messageTime: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 4,
  },
  messageTimeOwn: {
    color: 'rgba(0,0,0,0.5)',
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.05)',
    alignItems: 'flex-end',
  },
  notificationsInputContainer: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: 'rgba(168, 85, 247, 0.2)',
    backgroundColor: 'rgba(168, 85, 247, 0.1)',
    alignItems: 'center',
  },
  notificationsInputText: {
    fontSize: 13,
    color: 'rgba(168, 85, 247, 0.8)',
    textAlign: 'center',
    fontStyle: 'italic',
  },
  messageInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: '#FFFFFF',
    fontSize: 15,
    marginRight: 8,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
  },
  sendButtonDisabled: {
    opacity: 0.5,
  },
  sendButtonGradient: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendButtonText: {
    fontSize: 20,
    color: '#000000',
  },
  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    padding: 20,
    maxHeight: '80%',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 4,
  },
  modalSubtitle: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.5)',
    marginBottom: 16,
  },
  modalSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 8,
    paddingHorizontal: 12,
    marginBottom: 16,
  },
  modalSearchInput: {
    flex: 1,
    height: 40,
    color: '#FFFFFF',
    fontSize: 14,
  },
  userList: {
    maxHeight: 300,
    marginBottom: 16,
  },
  userListLoading: {
    padding: 32,
    alignItems: 'center',
  },
  userListEmpty: {
    textAlign: 'center',
    padding: 32,
    color: 'rgba(255,255,255,0.4)',
  },
  userItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 8,
    marginBottom: 4,
  },
  userItemSelected: {
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  userAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  userAvatarText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#000000',
  },
  userInfo: {
    flex: 1,
  },
  userNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  userName: {
    fontSize: 15,
    fontWeight: '500',
    color: '#FFFFFF',
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  roleBadgeAdmin: {
    backgroundColor: 'rgba(168, 85, 247, 0.2)',
  },
  roleBadgeCoach: {
    backgroundColor: 'rgba(155, 221, 255, 0.2)',
  },
  roleBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  roleBadgeTextAdmin: {
    color: '#A855F7',
  },
  roleBadgeTextCoach: {
    color: '#9BDDFF',
  },
  userEmail: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.5)',
  },
  selectedIndicator: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#9BDDFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectedIndicatorInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#000000',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
  },
  modalCancelButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
  },
  modalCancelButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  modalStartButton: {
    flex: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  modalStartButtonDisabled: {
    opacity: 0.5,
  },
  modalStartButtonGradient: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  modalStartButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000000',
  },
  // Attachment styles
  attachmentButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  attachmentButtonText: {
    fontSize: 24,
    color: '#9BDDFF',
    fontWeight: '300',
  },
  attachmentsContainer: {
    marginBottom: 8,
  },
  attachmentImage: {
    width: SCREEN_WIDTH * 0.55,
    height: 150,
    borderRadius: 8,
    marginBottom: 4,
  },
  attachmentImagePending: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  videoAttachment: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 4,
  },
  videoAttachmentOther: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 4,
  },
  videoIcon: {
    fontSize: 20,
    marginRight: 8,
  },
  fileAttachment: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 4,
  },
  fileAttachmentOther: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 4,
  },
  fileIcon: {
    fontSize: 20,
    marginRight: 8,
  },
  fileInfo: {
    flex: 1,
  },
  attachmentFileName: {
    fontSize: 13,
    color: '#000000',
    fontWeight: '500',
  },
  attachmentFileNameOther: {
    fontSize: 13,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  attachmentFileSize: {
    fontSize: 11,
    color: 'rgba(0,0,0,0.5)',
    marginTop: 2,
  },
  attachmentFileSizeOther: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.5)',
    marginTop: 2,
  },
  youtubeContainer: {
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 8,
  },
  preparingVideoContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    gap: 8,
  },
  preparingVideoText: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
  },
  // Attachment preview styles
  attachmentPreviewContainer: {
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  attachmentPreviewItem: {
    marginRight: 12,
    alignItems: 'center',
    width: 80,
  },
  // Applied while `sending` is true so the strip visibly reads as "in
  // flight" for the whole upload, not just via the send-button spinner.
  attachmentPreviewItemSending: {
    opacity: 0.6,
  },
  attachmentPreviewImage: {
    width: 60,
    height: 60,
    borderRadius: 8,
  },
  attachmentPreviewFile: {
    width: 60,
    height: 60,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  attachmentPreviewSendingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 60,
    height: 60,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  attachmentPreviewIcon: {
    fontSize: 24,
  },
  removeAttachmentButton: {
    position: 'absolute',
    top: -4,
    right: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FF4444',
    justifyContent: 'center',
    alignItems: 'center',
  },
  removeAttachmentButtonDisabled: {
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  removeAttachmentText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
    lineHeight: 18,
  },
  attachmentPreviewName: {
    fontSize: 10,
    color: 'rgba(255,255,255,0.6)',
    marginTop: 4,
    textAlign: 'center',
  },
  progressTrack: {
    width: '100%',
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255,255,255,0.15)',
    marginTop: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 1.5,
    backgroundColor: '#9BDDFF',
  },
  uploadError: {
    fontSize: 9,
    color: '#FF6B6B',
    marginTop: 4,
    textAlign: 'center',
  },
  // Attachment menu styles
  attachmentMenuBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
  },
  attachmentMenuPopup: {
    position: 'absolute',
    bottom: 70,
    left: 12,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  attachmentMenuPopupItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  attachmentMenuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  attachmentMenu: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 12,
    paddingBottom: 30,
    paddingHorizontal: 16,
  },
  attachmentMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
  },
  attachmentMenuIcon: {
    fontSize: 24,
    marginRight: 16,
  },
  attachmentMenuText: {
    fontSize: 16,
    color: '#FFFFFF',
  },
  attachmentMenuCancel: {
    justifyContent: 'center',
    borderBottomWidth: 0,
    marginTop: 8,
  },
  attachmentMenuCancelText: {
    fontSize: 16,
    color: '#FF4444',
    fontWeight: '600',
    textAlign: 'center',
  },
  // Image viewer styles
  imageViewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageViewerContainer: {
    width: SCREEN_WIDTH,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageViewerImage: {
    width: SCREEN_WIDTH,
    height: '80%',
  },
  imageViewerCloseButton: {
    position: 'absolute',
    top: 50,
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageViewerCloseText: {
    fontSize: 28,
    color: '#FFFFFF',
    fontWeight: '300',
    lineHeight: 32,
  },
});
