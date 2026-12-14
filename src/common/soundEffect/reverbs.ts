export interface ReverbInfo {
  file: string
  group: 'room' | 'hall' | 'special'
  nameKey: string
  mainGain: number
  sendGain: number
  /** seconds, one decimal; measured by scripts/analyze-reverb-irs.js */
  rt60: number
}

// file / mainGain / sendGain are the former `convolutions` table of the player; this is now the single source.
// group, nameKey and rt60 come from scripts/analyze-reverb-irs.js (names are in the lang files).
export const REVERBS: readonly ReverbInfo[] = [
  { file: 'filter-telephone.wav', group: 'special', nameKey: 'player__sound_effect_reverb_filter_telephone', mainGain: 0.0, sendGain: 3.0, rt60: 0.0 },
  { file: 's2_r4_bd.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_s2_r4_bd', mainGain: 1.8, sendGain: 0.9, rt60: 1.9 },
  { file: 'bright-hall.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_bright_hall', mainGain: 0.8, sendGain: 2.4, rt60: 3.4 },
  { file: 'cinema-diningroom.wav', group: 'room', nameKey: 'player__sound_effect_reverb_cinema_diningroom', mainGain: 0.6, sendGain: 2.3, rt60: 0.5 },
  { file: 'dining-living-true-stereo.wav', group: 'room', nameKey: 'player__sound_effect_reverb_dining_living_true_stereo', mainGain: 0.6, sendGain: 1.8, rt60: 0.4 },
  { file: 'living-bedroom-leveled.wav', group: 'room', nameKey: 'player__sound_effect_reverb_living_bedroom_leveled', mainGain: 0.6, sendGain: 2.1, rt60: 0.5 },
  { file: 'spreader50-65ms.wav', group: 'room', nameKey: 'player__sound_effect_reverb_spreader50_65ms', mainGain: 1, sendGain: 2.5, rt60: 0.1 },
  { file: 's3_r1_bd.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_s3_r1_bd', mainGain: 1.8, sendGain: 0.8, rt60: 1.7 },
  { file: 'matrix-reverb1.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_matrix_reverb1', mainGain: 1.5, sendGain: 0.9, rt60: 2.5 },
  { file: 'matrix-reverb2.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_matrix_reverb2', mainGain: 1.3, sendGain: 1, rt60: 1.8 },
  { file: 'cardiod-35-10-spread.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_cardiod_35_10_spread', mainGain: 1.8, sendGain: 0.6, rt60: 2.5 },
  { file: 'tim-omni-35-10-magnetic.wav', group: 'hall', nameKey: 'player__sound_effect_reverb_tim_omni_35_10_magnetic', mainGain: 1, sendGain: 0.2, rt60: 2.6 },
  { file: 'feedback-spring.wav', group: 'special', nameKey: 'player__sound_effect_reverb_feedback_spring', mainGain: 1.8, sendGain: 0.8, rt60: 2.7 },
]
