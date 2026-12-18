import React, { createContext, useContext, useMemo, useRef, useState } from 'react';

/**
 * What the athlete tab bar needs to know to decide which menu items to show.
 * DashboardScreen owns this data (it already loads it for the home feed) and
 * publishes it here; the tab bar, which lives above every screen, reads it.
 */
export interface AthleteTabsInfo {
  athleteId: string;
  userId: string | null;
  isMember: boolean;
  hasPitchingData: boolean;
  hasArmCareData: boolean;
  hasHittingData: boolean;
  hasForceData: boolean;
  hasMocapData: boolean;
  unreadMessages: number;
  newResources: number;
  /** Waivers still to sign (filled in by the More page). */
  unsignedWaivers: number;
  /** Profile card on More. */
  athleteName: string;
  positionLine: string;
}

const EMPTY: AthleteTabsInfo = {
  athleteId: '',
  userId: null,
  isMember: false,
  hasPitchingData: false,
  hasArmCareData: false,
  hasHittingData: false,
  hasForceData: false,
  hasMocapData: false,
  unreadMessages: 0,
  newResources: 0,
  unsignedWaivers: 0,
  athleteName: '',
  positionLine: '',
};

interface Ctx {
  info: AthleteTabsInfo;
  setInfo: (info: AthleteTabsInfo) => void;
  /** Dashboard registers its settings sheet opener here; More → Settings calls it. */
  openSettingsRef: React.MutableRefObject<(() => void) | null>;
  /** True while the athlete tab bar is in charge (athlete stack); old floating menus hide. */
  tabsActive: boolean;
  setTabsActive: (on: boolean) => void;
  /** A screen can hide the bar while it needs the whole screen (an open chat conversation). */
  barHidden: boolean;
  setBarHidden: (on: boolean) => void;
}

const AthleteTabsContext = createContext<Ctx | null>(null);

export function AthleteTabsProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfo] = useState<AthleteTabsInfo>(EMPTY);
  const openSettingsRef = useRef<(() => void) | null>(null);
  const [tabsActive, setTabsActive] = useState(false);
  const [barHidden, setBarHidden] = useState(false);
  const value = useMemo(
    () => ({ info, setInfo, openSettingsRef, tabsActive, setTabsActive, barHidden, setBarHidden }),
    [info, tabsActive, barHidden],
  );
  return <AthleteTabsContext.Provider value={value}>{children}</AthleteTabsContext.Provider>;
}

export function useAthleteTabs(): Ctx {
  const ctx = useContext(AthleteTabsContext);
  if (!ctx) throw new Error('useAthleteTabs must be used inside AthleteTabsProvider');
  return ctx;
}
