/**
 * Where the athlete tab bar shows. Pure (no React Native imports) so it is
 * testable in node jest; components/AthleteTabBar re-exports it for App.tsx.
 *
 * Hidden before sign-in, in focused flows where leaving mid-way loses work
 * (live workout logging, the arm care exam, rack mode), and on drill-down
 * detail screens, which have their own back button. Tab screens and the
 * first screen each Data / More item opens keep the bar.
 */
const NO_TAB_BAR_ROUTES = new Set([
  'Loading',
  'Login',
  'UpdatePassword',
  'WorkoutLogger',
  'ArmCareWizard',
  'RackSetup',
  'RackMode',
  'RackPinExit',
  // Detail screens
  'MocapPitchDetail',
  'PitchingSession',
  'PitchingTrends',
  'HittingSession',
  'HittingTrends',
  'BattedBallTrends',
  'PairedDataTrends',
  'TestDetail',
  'CompletedWorkout',
  'ArmCare',
]);

export function showsAthleteTabBar(routeName: string) {
  return !!routeName && !NO_TAB_BAR_ROUTES.has(routeName);
}
