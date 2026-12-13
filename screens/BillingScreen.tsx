import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { useStripe, initStripe, CardField, useConfirmSetupIntent } from '@stripe/stripe-react-native';
import { stripeInitParams } from '../lib/stripePair';
import { useTabBarPadding } from '../components/AthleteTabBar';
import { STEEL, ScreenHeader, Section } from '../components/hitting/steel';

// Steel look: ice is the only accent; icon circles use the steel chip.
const ICE = STEEL.force;
const CHIP_ON = '#1b2430';
const CHIP_ON_BORDER = '#2a3442';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://aspboostapp.vercel.app';

interface PaymentMethod {
  id: string;
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  is_default: boolean;
}

interface Payment {
  id: string;
  amount_cents: number;
  currency: string;
  payment_method: string;
  status: string;
  created_at: string;
  notes: string | null;
}

interface LinkedAthlete {
  id: string;
  athlete_id: string;
  first_name: string;
  last_name: string;
}

export default function BillingScreen({ navigation }: any) {
  const tabPad = useTabBarPadding();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [athleteId, setAthleteId] = useState<string | null>(null);
  const [linkedAthletes, setLinkedAthletes] = useState<LinkedAthlete[]>([]);
  const [selectedAthleteName, setSelectedAthleteName] = useState('');
  const [showAthleteSelector, setShowAthleteSelector] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loadingPaymentMethods, setLoadingPaymentMethods] = useState(false);
  const [loadingPayments, setLoadingPayments] = useState(false);

  // Add card modal state
  const [showAddCardModal, setShowAddCardModal] = useState(false);
  const [addingCard, setAddingCard] = useState(false);
  const [cardComplete, setCardComplete] = useState(false);
  const [setupIntentClientSecret, setSetupIntentClientSecret] = useState<string | null>(null);
  const [stripeAccountId, setStripeAccountId] = useState<string | null>(null);

  // Action loading states
  const [deletingCardId, setDeletingCardId] = useState<string | null>(null);
  const [settingDefaultCardId, setSettingDefaultCardId] = useState<string | null>(null);

  const { confirmSetupIntent } = useConfirmSetupIntent();

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    if (athleteId) {
      fetchPaymentMethods();
      fetchPaymentHistory();
    }
  }, [athleteId]);

  async function fetchInitialData() {
    try {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        navigation.replace('Login');
        return;
      }

      // Check if user is an athlete
      const { data: athleteData } = await supabase
        .from('athletes')
        .select('id, first_name, last_name')
        .eq('user_id', user.id)
        .single();

      if (athleteData) {
        setAthleteId(athleteData.id);
        setSelectedAthleteName(`${athleteData.first_name} ${athleteData.last_name}`);
        setLinkedAthletes([{ ...athleteData, athlete_id: athleteData.id }]);
        return;
      }

      // Check if user is a parent - use athlete_guardians table (same as rest of app)
      const { data: guardianLinks } = await supabase
        .from('athlete_guardians')
        .select(`
          athlete_id,
          athlete:profiles!athlete_guardians_athlete_id_fkey(
            id,
            first_name,
            last_name
          )
        `)
        .eq('guardian_id', user.id);

      if (guardianLinks && guardianLinks.length > 0) {
        // Need to get the athletes table ID for each linked profile
        const athletePromises = guardianLinks
          .filter((link: any) => link.athlete)
          .map(async (link: any) => {
            // Look up athletes table ID from user_id (profile id)
            const { data: athleteRecord } = await supabase
              .from('athletes')
              .select('id, first_name, last_name')
              .eq('user_id', link.athlete.id)
              .single();

            if (athleteRecord) {
              return {
                id: athleteRecord.id,
                athlete_id: athleteRecord.id,
                first_name: athleteRecord.first_name || link.athlete.first_name,
                last_name: athleteRecord.last_name || link.athlete.last_name,
              };
            }
            return null;
          });

        const athletes = (await Promise.all(athletePromises)).filter(Boolean);

        setLinkedAthletes(athletes);
        if (athletes.length > 0) {
          setAthleteId(athletes[0].athlete_id);
          setSelectedAthleteName(`${athletes[0].first_name} ${athletes[0].last_name}`);
        }
      }
    } catch (error) {
      console.error('Error fetching initial data:', error);
    } finally {
      setLoading(false);
    }
  }

  async function fetchPaymentMethods() {
    if (!athleteId) return;

    try {
      setLoadingPaymentMethods(true);
      const { data: { session } } = await supabase.auth.getSession();

      const response = await fetch(`${API_URL}/api/stripe/payment-methods?athlete_id=${athleteId}`, {
        headers: session?.access_token ? {
          'Authorization': `Bearer ${session.access_token}`,
        } : {},
      });

      const data = await response.json();

      if (response.ok) {
        setPaymentMethods(data.payment_methods || []);
      } else {
        console.error('Error fetching payment methods:', data.error);
      }
    } catch (error) {
      console.error('Error fetching payment methods:', error);
    } finally {
      setLoadingPaymentMethods(false);
    }
  }

  async function fetchPaymentHistory() {
    if (!athleteId) return;

    try {
      setLoadingPayments(true);
      const { data: paymentData } = await supabase
        .from('payments')
        .select('id, amount_cents, currency, payment_method, status, created_at, notes')
        .eq('athlete_id', athleteId)
        .order('created_at', { ascending: false })
        .limit(50);

      setPayments(paymentData || []);
    } catch (error) {
      console.error('Error fetching payment history:', error);
    } finally {
      setLoadingPayments(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    await Promise.all([fetchPaymentMethods(), fetchPaymentHistory()]);
    setRefreshing(false);
  }

  function selectAthlete(athlete: LinkedAthlete) {
    setAthleteId(athlete.athlete_id);
    setSelectedAthleteName(`${athlete.first_name} ${athlete.last_name}`);
    setShowAthleteSelector(false);
    setPaymentMethods([]);
    setPayments([]);
  }

  async function handleAddCard() {
    if (!athleteId) return;

    try {
      setAddingCard(true);
      const { data: { session } } = await supabase.auth.getSession();

      // Create setup intent
      const response = await fetch(`${API_URL}/api/stripe/setup-intent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { 'Authorization': `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ athlete_id: athleteId, stripe_client: 'direct' }),
      });

      const data = await response.json();

      if (!response.ok) {
        Alert.alert('Error', data.error || 'Failed to initialize card setup');
        setAddingCard(false);
        return;
      }

      setSetupIntentClientSecret(data.client_secret);
      setStripeAccountId(data.stripe_account ?? null);

      // Always init with exactly the server's (publishable_key, stripe_account) pair.
      // A null account must still re-init so a previously-set connected account is cleared.
      await initStripe({
        ...stripeInitParams(
          data.publishable_key,
          data.stripe_account,
          process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY || ''
        ),
        merchantIdentifier: 'merchant.com.aspboost',
        urlScheme: 'aspboost',
      });

      setShowAddCardModal(true);
      setAddingCard(false);
    } catch (error) {
      console.error('Error initializing card setup:', error);
      Alert.alert('Error', 'Failed to initialize card setup');
      setAddingCard(false);
    }
  }

  async function handleSaveCard() {
    if (!setupIntentClientSecret || !cardComplete) return;

    try {
      setAddingCard(true);

      const { setupIntent, error } = await confirmSetupIntent(setupIntentClientSecret, {
        paymentMethodType: 'Card',
      });

      if (error) {
        Alert.alert('Error', error.message || 'Failed to save card');
        setAddingCard(false);
        return;
      }

      // Success
      setShowAddCardModal(false);
      setSetupIntentClientSecret(null);
      setCardComplete(false);
      Alert.alert('Success', 'Card saved successfully!');
      await fetchPaymentMethods();
    } catch (error: any) {
      console.error('Error saving card:', error);
      Alert.alert('Error', error.message || 'Failed to save card');
    } finally {
      setAddingCard(false);
    }
  }

  async function handleDeleteCard(paymentMethodId: string) {
    Alert.alert(
      'Remove Card',
      'Are you sure you want to remove this card?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              setDeletingCardId(paymentMethodId);
              const { data: { session } } = await supabase.auth.getSession();

              const response = await fetch(
                `${API_URL}/api/stripe/payment-methods/${paymentMethodId}?athlete_id=${athleteId}`,
                {
                  method: 'DELETE',
                  headers: session?.access_token ? {
                    'Authorization': `Bearer ${session.access_token}`,
                  } : {},
                }
              );

              const data = await response.json();

              if (!response.ok) {
                Alert.alert('Error', data.error || 'Failed to remove card');
                return;
              }

              Alert.alert('Success', 'Card removed successfully');
              await fetchPaymentMethods();
            } catch (error) {
              console.error('Error deleting card:', error);
              Alert.alert('Error', 'Failed to remove card');
            } finally {
              setDeletingCardId(null);
            }
          },
        },
      ]
    );
  }

  async function handleSetDefaultCard(paymentMethodId: string) {
    try {
      setSettingDefaultCardId(paymentMethodId);
      const { data: { session } } = await supabase.auth.getSession();

      const response = await fetch(
        `${API_URL}/api/stripe/payment-methods/${paymentMethodId}?athlete_id=${athleteId}`,
        {
          method: 'PATCH',
          headers: session?.access_token ? {
            'Authorization': `Bearer ${session.access_token}`,
          } : {},
        }
      );

      const data = await response.json();

      if (!response.ok) {
        Alert.alert('Error', data.error || 'Failed to set default card');
        return;
      }

      Alert.alert('Success', 'Default card updated');
      await fetchPaymentMethods();
    } catch (error) {
      console.error('Error setting default card:', error);
      Alert.alert('Error', 'Failed to set default card');
    } finally {
      setSettingDefaultCardId(null);
    }
  }

  function formatAmount(cents: number, currency: string) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(cents / 100);
  }

  function formatDate(dateString: string) {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatBrand(brand: string) {
    const brandMap: Record<string, string> = {
      visa: 'Visa',
      mastercard: 'Mastercard',
      amex: 'American Express',
      discover: 'Discover',
      diners: 'Diners Club',
      jcb: 'JCB',
      unionpay: 'UnionPay',
    };
    return brandMap[brand.toLowerCase()] || brand;
  }

  function getPaymentMethodLabel(method: string) {
    const labels: Record<string, string> = {
      stripe: 'Card',
      cash: 'Cash',
      check: 'Check',
      comp: 'Comp',
      other: 'Other',
    };
    return labels[method] || method;
  }

  // Status tag: outlined only (stroke + text), never a tinted fill.
  function getStatusTag(status: string): { label: string; color: string; border: string } {
    switch (status) {
      case 'succeeded': return { label: 'PAID', color: STEEL.good, border: 'rgba(52,211,153,0.45)' };
      case 'pending': return { label: 'PENDING', color: STEEL.warn, border: STEEL.warn };
      case 'failed': return { label: 'FAILED', color: STEEL.bad, border: STEEL.bad };
      case 'refunded': return { label: 'REFUNDED', color: STEEL.sub, border: STEEL.hair };
      case 'cancelled': return { label: 'CANCELLED', color: STEEL.mute, border: STEEL.hair };
      default: return { label: status.toUpperCase(), color: STEEL.sub, border: STEEL.hair };
    }
  }

  // Row icon inside the steel circle: ice for paid, neutral otherwise.
  function getStatusIcon(status: string): { name: string; color: string } {
    switch (status) {
      case 'succeeded': return { name: 'checkmark', color: ICE };
      case 'pending': return { name: 'time-outline', color: STEEL.sub };
      case 'failed': return { name: 'alert-circle-outline', color: STEEL.bad };
      case 'refunded': return { name: 'return-down-back', color: STEEL.sub };
      case 'cancelled': return { name: 'close', color: STEEL.sub };
      default: return { name: 'help-circle-outline', color: STEEL.sub };
    }
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={ICE} />
          <Text style={styles.loadingText}>Loading billing...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!athleteId) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <Ionicons name="card-outline" size={48} color={STEEL.past} />
          <Text style={styles.loadingText}>No Account Found</Text>
          <Text style={styles.emptySubtext}>Unable to load billing information.</Text>
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButtonEmpty}>
            <Text style={styles.backButtonEmptyText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const multiAthlete = linkedAthletes.length > 1;

  return (
    <SafeAreaView style={styles.container} edges={tabPad ? ['top', 'left', 'right'] : undefined}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, tabPad]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={ICE} colors={[ICE]} progressBackgroundColor="#1A1A1A"
          />
        }
      >
        {/* Header — steel kit. Bleeds out of the scroll padding so its own
            16px inset lines up with the body. */}
        <View style={styles.headerBleed}>
          <ScreenHeader
            title="Billing"
            subtitle={multiAthlete ? undefined : selectedAthleteName}
            onBack={() => navigation.goBack()}
          />
        </View>

        {/* Athlete Selector for Parents */}
        {multiAthlete && (
          <TouchableOpacity
            onPress={() => setShowAthleteSelector(!showAthleteSelector)}
            style={styles.athleteSelector}
          >
            <Text style={styles.athleteSelectorLabel}>ATHLETE</Text>
            <Text style={styles.athleteSelectorText} numberOfLines={1}>{selectedAthleteName}</Text>
            <Ionicons
              name={showAthleteSelector ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={STEEL.mute}
              style={{ marginLeft: 'auto' }}
            />
          </TouchableOpacity>
        )}

        {/* Athlete Selector Dropdown */}
        {showAthleteSelector && (
          <View style={styles.athleteDropdown}>
            {linkedAthletes.map((athlete, i) => (
              <TouchableOpacity
                key={athlete.athlete_id}
                style={[
                  styles.athleteDropdownItem,
                  i > 0 && styles.athleteDropdownItemRule,
                  athlete.athlete_id === athleteId && styles.athleteDropdownItemSelected,
                ]}
                onPress={() => selectAthlete(athlete)}
              >
                <Text
                  style={[
                    styles.athleteDropdownItemText,
                    athlete.athlete_id === athleteId && styles.athleteDropdownItemTextSelected,
                  ]}
                >
                  {athlete.first_name} {athlete.last_name}
                </Text>
                {athlete.athlete_id === athleteId && (
                  <Ionicons name="checkmark" size={18} color={ICE} />
                )}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* Payment Methods Section */}
        <Section first>
          <View style={styles.eyebrowRow}>
            <Text style={styles.eyebrow}>PAYMENT METHODS</Text>
            <TouchableOpacity
              style={styles.addButton}
              onPress={handleAddCard}
              disabled={addingCard}
            >
              {addingCard ? (
                <ActivityIndicator size="small" color={ICE} />
              ) : (
                <>
                  <Ionicons name="add" size={14} color={ICE} />
                  <Text style={styles.addButtonText}>Add Card</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

          {loadingPaymentMethods ? (
            <View style={styles.loadingSection}>
              <ActivityIndicator size="small" color={ICE} />
            </View>
          ) : paymentMethods.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyStateText}>No saved payment methods</Text>
              <TouchableOpacity
                style={styles.emptyStateButton}
                onPress={handleAddCard}
                disabled={addingCard}
              >
                <Ionicons name="add" size={14} color={ICE} />
                <Text style={styles.emptyStateButtonText}>Add a card</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View>
              {paymentMethods.map((pm, i) => (
                <View
                  key={pm.id}
                  style={[styles.listRow, i === 0 && styles.listRowFirst]}
                >
                  <View style={styles.iconCircle}>
                    <Ionicons name="card-outline" size={16} color={ICE} />
                  </View>
                  <View style={styles.listRowMid}>
                    <Text style={styles.listRowTitle} numberOfLines={1}>
                      {formatBrand(pm.brand)} •••• {pm.last4}
                    </Text>
                    <Text style={styles.listRowSub} numberOfLines={1}>
                      Expires {pm.exp_month.toString().padStart(2, '0')}/{pm.exp_year}
                    </Text>
                  </View>

                  {pm.is_default && (
                    <View style={styles.tag}>
                      <Text style={styles.tagText}>DEFAULT</Text>
                    </View>
                  )}
                  <View style={styles.paymentMethodActions}>
                    {!pm.is_default && (
                      <TouchableOpacity
                        style={styles.actionButton}
                        onPress={() => handleSetDefaultCard(pm.id)}
                        disabled={settingDefaultCardId === pm.id}
                      >
                        {settingDefaultCardId === pm.id ? (
                          <ActivityIndicator size="small" color={STEEL.sub} />
                        ) : (
                          <Ionicons name="star-outline" size={18} color={STEEL.sub} />
                        )}
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => handleDeleteCard(pm.id)}
                      disabled={deletingCardId === pm.id}
                    >
                      {deletingCardId === pm.id ? (
                        <ActivityIndicator size="small" color={STEEL.bad} />
                      ) : (
                        <Ionicons name="trash-outline" size={18} color={STEEL.bad} />
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}

          <Text style={styles.sectionNote}>
            Manage your saved cards. Cards are stored securely with Stripe.
          </Text>
        </Section>

        {/* Transaction History Section */}
        <Section
          title="TRANSACTION HISTORY"
          right={!loadingPayments && payments.length > 0 ? `${payments.length}` : undefined}
        >
          {loadingPayments ? (
            <View style={styles.loadingSection}>
              <ActivityIndicator size="small" color={ICE} />
            </View>
          ) : payments.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyStateText}>No transactions yet</Text>
            </View>
          ) : (
            <View>
              {payments.map((payment, i) => {
                const tag = getStatusTag(payment.status);
                const icon = getStatusIcon(payment.status);
                return (
                  <View key={payment.id} style={[styles.listRow, i === 0 && styles.listRowFirst]}>
                    <View style={styles.iconCircle}>
                      <Ionicons name={icon.name as any} size={16} color={icon.color} />
                    </View>
                    <View style={styles.listRowMid}>
                      <Text style={styles.transactionAmount}>
                        {formatAmount(payment.amount_cents, payment.currency)}
                      </Text>
                      <Text style={styles.listRowSub} numberOfLines={1}>
                        {getPaymentMethodLabel(payment.payment_method)} · {formatDate(payment.created_at)}
                        {payment.notes ? ` · ${payment.notes}` : ''}
                      </Text>
                    </View>
                    <View style={[styles.statusTag, { borderColor: tag.border }]}>
                      <Text style={[styles.statusTagText, { color: tag.color }]}>{tag.label}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </Section>

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* Add Card Modal - Full Screen */}
      <Modal
        visible={showAddCardModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setShowAddCardModal(false);
          setSetupIntentClientSecret(null);
          setCardComplete(false);
        }}
      >
        <SafeAreaView style={styles.addCardModalContainer}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ flex: 1 }}
          >
            {/* Header */}
            <View style={styles.addCardModalHeader}>
              <TouchableOpacity
                onPress={() => {
                  setShowAddCardModal(false);
                  setSetupIntentClientSecret(null);
                  setCardComplete(false);
                }}
                style={styles.addCardModalCloseButton}
              >
                <Ionicons name="close" size={20} color={STEEL.sub} />
              </TouchableOpacity>
              <Text style={styles.addCardModalTitle}>Add Card</Text>
              <View style={{ width: 38 }} />
            </View>

            {/* Content */}
            <View style={styles.addCardModalContent}>
              <View style={styles.cardIconContainer}>
                <Ionicons name="card-outline" size={30} color={ICE} />
              </View>

              <Text style={styles.addCardModalHeading}>Payment Details</Text>
              <Text style={styles.addCardModalDescription}>
                Your card will be saved securely with Stripe for future purchases.
              </Text>

              <Text style={styles.fieldLabel}>CARD</Text>
              <View style={styles.cardFieldContainer}>
                <CardField
                  postalCodeEnabled={true}
                  placeholders={{
                    number: '4242 4242 4242 4242',
                  }}
                  cardStyle={{
                    backgroundColor: STEEL.card,
                    textColor: '#FFFFFF',
                    placeholderColor: STEEL.past,
                    borderWidth: 0,
                    borderRadius: 0,
                    fontSize: 16,
                  }}
                  style={styles.cardField}
                  onCardChange={(cardDetails) => {
                    setCardComplete(cardDetails.complete);
                  }}
                />
              </View>

              <View style={styles.secureNotice}>
                <Ionicons name="lock-closed-outline" size={13} color={STEEL.mute} />
                <Text style={styles.secureNoticeText}>
                  Secured by Stripe. We never store your card details.
                </Text>
              </View>
            </View>

            {/* Footer Actions */}
            <View style={styles.addCardModalFooter}>
              <TouchableOpacity
                style={[
                  styles.saveCardButton,
                  (!cardComplete || addingCard) && styles.saveCardButtonDisabled,
                ]}
                onPress={handleSaveCard}
                disabled={!cardComplete || addingCard}
              >
                {addingCard ? (
                  <ActivityIndicator size="small" color="#000" />
                ) : (
                  <Text style={styles.saveCardButtonText}>Save Card</Text>
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: STEEL.bg,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: STEEL.sub,
    fontSize: 14,
    marginTop: 16,
  },
  emptySubtext: {
    color: STEEL.mute,
    fontSize: 13,
    marginTop: 4,
  },
  backButtonEmpty: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: STEEL.hair,
  },
  backButtonEmptyText: {
    color: STEEL.text,
    fontSize: 14,
    fontWeight: '700',
  },
  headerBleed: { marginHorizontal: -16 },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
  },

  // Parent athlete selector
  athleteSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
    marginTop: 12,
    paddingHorizontal: 12,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    borderRadius: 12,
  },
  athleteSelectorLabel: {
    color: STEEL.mute,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  athleteSelectorText: {
    color: STEEL.text,
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  athleteDropdown: {
    marginTop: 8,
    backgroundColor: STEEL.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STEEL.rule,
    overflow: 'hidden',
  },
  athleteDropdownItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  athleteDropdownItemRule: {
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  athleteDropdownItemSelected: {
    backgroundColor: CHIP_ON,
  },
  athleteDropdownItemText: {
    color: STEEL.text,
    fontSize: 14,
    fontWeight: '600',
  },
  athleteDropdownItemTextSelected: {
    fontWeight: '800',
  },

  // Section chrome
  eyebrowRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  eyebrow: { color: '#e5e7eb', fontSize: 11, fontWeight: '800', letterSpacing: 2 },
  sectionNote: {
    fontSize: 11,
    fontWeight: '600',
    color: STEEL.mute,
    marginTop: 10,
  },
  // + Add Card — outlined ice pill
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(155,221,255,0.45)',
    minWidth: 96,
    justifyContent: 'center',
  },
  addButtonText: {
    color: ICE,
    fontSize: 12,
    fontWeight: '800',
  },
  loadingSection: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  emptyState: {
    paddingVertical: 22,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: STEEL.hair,
    borderRadius: 12,
  },
  emptyStateText: {
    color: STEEL.mute,
    fontSize: 13,
  },
  emptyStateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  emptyStateButtonText: {
    color: ICE,
    fontSize: 13,
    fontWeight: '700',
  },

  // Hairline list rows
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  listRowFirst: {
    borderTopWidth: 0,
    paddingTop: 0,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: CHIP_ON,
    borderWidth: 1,
    borderColor: CHIP_ON_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listRowMid: {
    flex: 1,
    minWidth: 0,
  },
  listRowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: STEEL.text,
  },
  listRowSub: {
    fontSize: 12,
    color: STEEL.mute,
    marginTop: 2,
  },
  tag: {
    borderWidth: 1,
    borderColor: STEEL.hair,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagText: {
    color: STEEL.sub,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  paymentMethodActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    padding: 6,
  },
  transactionAmount: {
    fontSize: 15,
    fontWeight: '800',
    color: STEEL.text,
    fontVariant: ['tabular-nums'],
  },
  statusTag: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusTagText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
  },

  // Add Card Modal
  addCardModalContainer: {
    flex: 1,
    backgroundColor: STEEL.bg,
  },
  addCardModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: STEEL.rule,
  },
  addCardModalCloseButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: STEEL.card,
    borderWidth: 1,
    borderColor: STEEL.rule,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addCardModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: STEEL.text,
  },
  addCardModalContent: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 36,
  },
  cardIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: CHIP_ON,
    borderWidth: 1,
    borderColor: CHIP_ON_BORDER,
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'center',
    marginBottom: 20,
  },
  addCardModalHeading: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.4,
    color: STEEL.text,
    textAlign: 'center',
    marginBottom: 6,
  },
  addCardModalDescription: {
    fontSize: 13.5,
    color: STEEL.sub,
    textAlign: 'center',
    marginBottom: 28,
    lineHeight: 20,
  },
  fieldLabel: {
    color: STEEL.mute,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginBottom: 6,
  },
  cardFieldContainer: {
    backgroundColor: STEEL.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: STEEL.rule,
    overflow: 'hidden',
  },
  cardField: {
    width: '100%',
    height: 52,
  },
  secureNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
  },
  secureNoticeText: {
    fontSize: 12,
    color: STEEL.mute,
  },
  addCardModalFooter: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    borderTopWidth: 1,
    borderTopColor: STEEL.rule,
  },
  saveCardButton: {
    height: 50,
    backgroundColor: ICE,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveCardButtonDisabled: {
    opacity: 0.5,
  },
  saveCardButtonText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#000',
  },
});
