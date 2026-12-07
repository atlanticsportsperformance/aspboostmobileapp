/**
 * Mocap API client — fetches sessions, pitch details, percentile cohort data, and C3D binaries.
 */

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://aspboostapp.vercel.app';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface MocapPitch {
  id: string
  pitch_number: number
  pitch_type: string
  velocity_mph: number | null
  bat_speed_mph: number | null
  exit_velo_mph: number | null
  r2_video_key: string | null
  r2_c3d_key: string | null
  r2_uploaded_at: string | null
  is_session_highlight: boolean
}

export interface MocapSession {
  id: string
  session_date: string
  started_at: string
  ended_at: string | null
  category: string
  athlete_throws: string
  mocap_pitches: MocapPitch
  /** Every take of the session that is on the cloud, in pitch order. Older API deploys omit it. */
  takes?: MocapPitch[]
}

/** Pitching events (seconds from capture start). */
export interface PitchingEventTimes { pkh: number; fp: number; mer: number; br: number }
/** Hitting events (seconds from capture start). */
export interface HittingEventTimes { load: number; fp: number; fm: number; peakRot: number }
export type MocapEventTimes = Partial<PitchingEventTimes> & Partial<HittingEventTimes>

/** normalized_curves: metric key → 301-pt two-phase grid (PKH@50, FP@150, BR@250). */
export type MocapCurves = Record<string, (number | null)[]>

export interface MocapPitchDetail {
  pitch: {
    id: string
    pitchType: string
    velocity: number | null
    pitchNumber: number
    scalarMetrics: Record<string, number>
    // Fields below arrive with the redesigned-viewer API deploy; older
    // deployments omit them, so every one is optional and may be null.
    batSpeed?: number | null
    exitVelo?: number | null
    category?: string | null
    eventTimes?: MocapEventTimes | null
    curves?: MocapCurves | null
    handedness?: string | null
    playLevel?: string | null
    sex?: string | null
    heightM?: number | null
    massKg?: number | null
    cameraCount?: number | null
    calibRmse?: number | null
    cohortEligible?: boolean | null
  }
  windmillHistory?: unknown
  videoUrl: string | null
  c3dUrl: string | null
  /** Every camera angle of this take (signed URLs). Older API deploys omit these. */
  cameras?: { index: number; url: string }[]
  defaultCamera?: number | null
  sessionId?: string | null
}

type V3 = [number, number, number]

/** One swing's bat-and-ball numbers (lib/mocap/swing-contact-summary.ts on the server). */
export interface SwingContactLite {
  pitchId: string
  pitchNumber: number | null
  bats: 'R' | 'L'
  batPeakMph: number
  pitchMph: number | null
  pitchDescentDeg: number | null
  exitMph: number | null
  launchDeg: number | null
  barrelSpotIn: number
  heightMissIn: number
  attackDeg: number
  onLineIn: number
  outFrontIn: number
  contactHeightIn: number
  acrossIn: number
  squaredUpPct: number | null
  maxExitMph: number
  sweetSpotPct: number | null
  zone: { bottomIn: number; topIn: number } | null
}

/** The open swing: numbers plus the 3D bat path (contact frame, metres: x → pitcher, y → pull side, z up). */
export interface SwingContactFull extends SwingContactLite {
  path: { ms: number; handle: V3; tip: V3; sweet: V3; mph: number }[]
  pitchLine: V3[]
  exitLine: V3[]
  carryFt: number | null
  plus: { batMph: number; exitMph: number; carryFt: number } | null
}

export interface SwingContactResponse {
  swing: SwingContactFull | null
  session: SwingContactLite[]
}

/** True for hitting categories (baseball_hitting, softball_hitting). */
export function isHittingDetail(d: MocapPitchDetail | null | undefined): boolean {
  const c = d?.pitch?.category
  if (c) return c.includes('hitting')
  return d?.pitch?.batSpeed != null || d?.pitch?.exitVelo != null
}

export interface PercentileCohortResponse {
  cohort: { category: string; velocityMin: number }
  sampleSize: number
  metrics: Record<string, number>[]
}

// ─── API Functions ───────────────────────────────────────────────────────────

function authHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`,
  }
}

/**
 * Fetch all mocap sessions for an athlete.
 */
export async function fetchMocapSessions(
  athleteId: string,
  token: string
): Promise<MocapSession[]> {
  const res = await fetch(`${API_URL}/api/athletes/${athleteId}/mocap`, {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch mocap sessions: ${res.status}`)
  }
  const json = await res.json()
  return json.sessions || []
}

/**
 * Fetch pitch detail with signed URLs for video and C3D.
 */
export async function fetchPitchDetail(
  athleteId: string,
  pitchId: string,
  token: string
): Promise<MocapPitchDetail> {
  const res = await fetch(`${API_URL}/api/athletes/${athleteId}/mocap/${pitchId}`, {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch pitch detail: ${res.status}`)
  }
  return res.json()
}

/**
 * Fetch percentile cohort data for computing athlete rankings.
 */
export async function fetchPercentileCohort(
  velocityMin: number,
  token: string
): Promise<PercentileCohortResponse> {
  const res = await fetch(`${API_URL}/api/mocap/percentiles?velocity_min=${velocityMin}`, {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch percentile cohort: ${res.status}`)
  }
  return res.json()
}

/**
 * Fetch C3D binary file from a signed URL and return as ArrayBuffer.
 */
export async function fetchC3DBinary(signedUrl: string): Promise<ArrayBuffer> {
  const res = await fetch(signedUrl)
  if (!res.ok) {
    throw new Error(`Failed to fetch C3D file: ${res.status}`)
  }
  return res.arrayBuffer()
}

/**
 * Bat-and-ball contact for a hitting take and the rest of its session.
 * `swing` is null when the take has no tracked bat and ball. Throws when the
 * request fails (older API deploy, network), so callers can tell the two apart.
 */
export async function fetchSwingContact(
  athleteId: string,
  pitchId: string,
  token: string
): Promise<SwingContactResponse> {
  const res = await fetch(`${API_URL}/api/athletes/${athleteId}/mocap/${pitchId}/contact`, {
    headers: authHeaders(token),
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch swing contact: ${res.status}`)
  }
  const json = await res.json()
  return { swing: json?.swing ?? null, session: Array.isArray(json?.session) ? json.session : [] }
}
