import React, { useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import LogoLoader from '../components/LogoLoader';

export default function LoadingScreen({ navigation }: any) {
  const { session, initializing, isParentAccount, isStaff, rolesResolved } = useAuth();

  // Navigation logic - redirect once auth is ready
  useEffect(() => {
    if (initializing) return;
    if (!session) {
      navigation.replace('Login');
      return;
    }
    // Session present — wait until staff/account roles resolve so staff route
    // to their own screens rather than flashing the athlete dashboard.
    if (!rolesResolved) return;
    const target = isStaff ? 'StaffWeb' : isParentAccount ? 'ParentDashboard' : 'Dashboard';
    navigation.replace(target);
  }, [initializing, session, rolesResolved, isParentAccount, isStaff, navigation]);

  return <LogoLoader />;
}

