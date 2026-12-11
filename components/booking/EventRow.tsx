import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Image,
} from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { BookableEvent, formatEventTime } from '../../types/booking';

interface EventRowProps {
  event: BookableEvent;
  onPress: () => void;
  onCancelPress?: () => void;
  bookingInProgress: boolean;
}

export default function EventRow({
  event,
  onPress,
  onCancelPress,
  bookingInProgress,
}: EventRowProps) {
  const spotsRemaining = event.capacity - event.bookedCount;
  const isFull = spotsRemaining <= 0;

  // Check if event has already passed
  const isPast = event.startTime < new Date();

  const renderButton = () => {
    // 1. Already booked - show Reserved button (even for past events)
    if (event.isBooked) {
      return (
        <TouchableOpacity
          style={styles.reservedButton}
          onPress={isPast ? undefined : onCancelPress}
          activeOpacity={isPast ? 1 : 0.8}
          disabled={isPast}
        >
          <View style={[styles.reservedGradient, isPast && styles.attendedFill]}>
            <Text style={[styles.reservedText, isPast && styles.pastReservedText]}>
              {isPast ? 'Attended' : 'Reserved'}
            </Text>
          </View>
        </TouchableOpacity>
      );
    }

    // 2. Past event - show Event Passed
    if (isPast) {
      return (
        <View style={[styles.reserveButton, styles.pastButton]}>
          <Text style={styles.pastText}>Passed</Text>
        </View>
      );
    }

    // 3. Booking window blocked - show reason in amber/warning color
    if (event.bookingWindowBlocked && event.bookingWindowReason) {
      return (
        <View style={[styles.reserveButton, styles.windowBlockedButton]}>
          <Text style={styles.windowBlockedText} numberOfLines={2}>
            {event.bookingWindowReason}
          </Text>
        </View>
      );
    }

    // 4. Gated by a plan or qualification the athlete doesn't hold. The
    //    server already decided and said why; the row says "Members only"
    //    and the sheet spells out which plan.
    if (event.isEligible === false && event.ineligibleReason) {
      return (
        <TouchableOpacity
          style={[styles.reserveButton, styles.gatedButton]}
          onPress={onPress}
          activeOpacity={0.7}
        >
          <Text style={styles.gatedText} numberOfLines={2}>
            {event.ineligibleReason === 'membership_required' ? 'Members only' : 'Requirements'}
          </Text>
        </TouchableOpacity>
      );
    }

    // 5. Full capacity - show disabled button
    if (isFull) {
      return (
        <View style={[styles.reserveButton, styles.fullButton]}>
          <Text style={styles.fullText}>Full</Text>
        </View>
      );
    }

    // 6. Available - show Reserve button
    return (
      <TouchableOpacity
        style={styles.reserveButton}
        onPress={onPress}
        activeOpacity={0.7}
        disabled={bookingInProgress}
      >
        <Text style={styles.reserveText}>
          {bookingInProgress ? 'Loading...' : 'Reserve'}
        </Text>
      </TouchableOpacity>
    );
  };

  const [clock, meridiem] = formatEventTime(event.startTime).split(/\s+/);

  return (
    <View style={styles.container}>
      {/* Time */}
      <View style={styles.leftSection}>
        <Text style={styles.time}>{clock}</Text>
        {meridiem ? <Text style={styles.meridiem}>{meridiem}</Text> : null}
      </View>

      {/* Coach */}
      <View style={styles.coachAvatar}>
        {event.coachAvatar ? (
          <Image source={{ uri: event.coachAvatar }} style={styles.avatarImage} />
        ) : (
          <View style={styles.avatarPlaceholder}>
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
              <Path
                d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"
                stroke="#9BDDFF"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Circle cx={12} cy={7} r={4} stroke="#9BDDFF" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </View>
        )}
      </View>

      {/* Event details */}
      <View style={styles.centerSection}>
        <Text style={styles.title} numberOfLines={1}>
          {event.title}
        </Text>
        <Text style={styles.coachName} numberOfLines={1}>{event.coachName}</Text>
        <Text style={styles.location} numberOfLines={1}>
          {event.isRemote ? 'Video call' : event.location} · {event.durationMinutes} min
        </Text>
      </View>

      {/* Button */}
      <View style={styles.rightSection}>{renderButton()}</View>
    </View>
  );
}

const ICE = '#9BDDFF';
const CARD = '#0c1016';
const RULE = 'rgba(255,255,255,0.07)';
const HAIR = 'rgba(255,255,255,0.12)';

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: RULE },
  leftSection: { width: 54 },
  time: { fontSize: 15, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.3, fontVariant: ['tabular-nums'] },
  meridiem: { fontSize: 10, fontWeight: '800', color: '#6b7280', letterSpacing: 1, marginTop: 1 },
  coachAvatar: { width: 34, height: 34, borderRadius: 17, overflow: 'hidden' },
  avatarImage: { width: 34, height: 34, borderRadius: 17 },
  avatarPlaceholder: { width: 34, height: 34, borderRadius: 17, backgroundColor: '#1b2430', borderWidth: 1, borderColor: '#2a3442', justifyContent: 'center', alignItems: 'center' },
  centerSection: { flex: 1, minWidth: 0 },
  title: { fontSize: 14.5, fontWeight: '700', color: '#FFFFFF' },
  coachName: { fontSize: 12, color: '#9ca3af', marginTop: 2 },
  location: { fontSize: 11.5, color: '#6b7280', marginTop: 1 },
  rightSection: { justifyContent: 'center' },
  reserveButton: { paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: ICE, borderRadius: 999, backgroundColor: 'transparent', alignItems: 'center' },
  reserveText: { fontSize: 12.5, fontWeight: '800', color: ICE },
  reservedButton: { borderRadius: 999, overflow: 'hidden' },
  reservedGradient: { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: ICE, alignItems: 'center' },
  attendedFill: { backgroundColor: '#1b2430' },
  reservedText: { fontSize: 12.5, fontWeight: '800', color: '#000' },
  fullButton: { borderColor: HAIR },
  fullText: { fontSize: 12.5, fontWeight: '800', color: '#9ca3af' },
  pastButton: { borderColor: RULE, backgroundColor: CARD },
  pastText: { fontSize: 12.5, fontWeight: '800', color: '#4b5563' },
  pastReservedText: { color: '#9ca3af' },
  windowBlockedButton: { borderColor: HAIR, paddingHorizontal: 10, paddingVertical: 6, maxWidth: 104, borderRadius: 12 },
  windowBlockedText: { fontSize: 10.5, fontWeight: '700', color: '#9ca3af', textAlign: 'center' },
  gatedButton: { borderColor: 'rgba(167,139,250,0.45)', paddingHorizontal: 10, paddingVertical: 6, maxWidth: 104 },
  gatedText: { fontSize: 11, fontWeight: '800', color: '#a78bfa', textAlign: 'center' },
});
