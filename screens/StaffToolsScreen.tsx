import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { isTabletDevice } from '../lib/rack/device';

/** What only the app can do: it talks to the sensors. Everything else is on the website. */
export default function StaffToolsScreen() {
  const navigation = useNavigation<any>();
  const tools = [
    { route: 'CoachArmCareSearch', icon: 'fitness', title: 'ArmCare test', desc: 'Pick an athlete, then test with the Activ5 sensor' },
    ...(isTabletDevice() ? [{ route: 'RackSetup', icon: 'barbell', title: 'Set up this iPad as a rack', desc: "OVR velocity sensor, live sets on athletes' phones" }] : []),
  ];
  return (
    <SafeAreaView style={st.safe} edges={['top']}>
      <Text style={st.title}>Tools</Text>
      <View style={st.list}>
        {tools.map((t) => (
          <TouchableOpacity key={t.route} style={st.tool} onPress={() => navigation.navigate(t.route)} accessibilityRole="button">
            <View style={st.icon}><Ionicons name={t.icon as any} size={22} color="#9BDDFF" /></View>
            <View style={{ flex: 1 }}>
              <Text style={st.name}>{t.title}</Text>
              <Text style={st.desc}>{t.desc}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#6B7280" />
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0A0A0A' },
  title: { color: '#fff', fontSize: 28, fontWeight: '800', paddingHorizontal: 16, paddingTop: 12 },
  list: { padding: 16, gap: 12 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, padding: 16, borderRadius: 16, backgroundColor: '#131317', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  icon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(155,221,255,0.13)' },
  name: { color: '#fff', fontSize: 16, fontWeight: '700' },
  desc: { color: '#9CA3AF', fontSize: 13, marginTop: 2 },
});
