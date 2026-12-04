export const SPEAKER_MODEL = 'Xenova/wavlm-base-plus-sv'
export const SPEAKER_REVISION = 'e61029603001bd11295c36d878698708bf59190f'
export type SpeakerProfile = { personId: string; displayName?: string; embeddings: number[][] }

export function normalizeEmbedding(input: unknown): number[] {
  if (!Array.isArray(input) || input.length !== 512 || input.some(x => typeof x !== 'number' || !Number.isFinite(x))) throw new Error('invalid_speaker_embedding')
  const norm = Math.sqrt(input.reduce((sum, x) => sum + x * x, 0))
  if (norm < 1e-8) throw new Error('empty_speaker_embedding')
  return input.map(x => x / norm)
}

/** Reject ambiguous matches; cosine similarity is not a probability or liveness proof. */
export function matchSpeaker(input: unknown, profiles: SpeakerProfile[], threshold = 0.86, margin = 0.04) {
  const vector = normalizeEmbedding(input)
  const scores = profiles.map(profile => ({ personId: profile.personId,
    score: Math.max(-1, ...profile.embeddings.map(sample => normalizeEmbedding(sample).reduce((sum, x, i) => sum + x * vector[i], 0))) }))
    .sort((a, b) => b.score - a.score)
  const best = scores[0], difference = best ? best.score - (scores[1]?.score ?? -1) : 0
  return { personId: best && best.score >= threshold && difference >= margin ? best.personId : null,
    confidence: Math.max(0, Math.min(1, best?.score || 0)), margin: difference }
}
