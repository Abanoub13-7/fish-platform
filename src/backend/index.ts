/**
 * Picks the backend once, at module load, and hands the same object to everyone.
 *
 * VITE_BACKEND decides explicitly ('fixtures' or 'appwrite'). Without it, a project
 * that has an Appwrite endpoint and project id configured uses Appwrite, and a
 * checkout with no configuration at all still opens on demo data instead of a
 * blank error screen.
 */
import type { Backend } from './types'
import { createAppwriteBackend } from './appwrite'
import { createFixturesBackend } from './fixtures'

function choose(): Backend {
  const explicit = import.meta.env.VITE_BACKEND as string | undefined
  if (explicit === 'fixtures') return createFixturesBackend()
  if (explicit === 'appwrite') return createAppwriteBackend()
  const endpoint = import.meta.env.VITE_APPWRITE_ENDPOINT as string | undefined
  const project = import.meta.env.VITE_APPWRITE_PROJECT_ID as string | undefined
  return endpoint && project ? createAppwriteBackend() : createFixturesBackend()
}

export const backend: Backend = choose()

export * from './types'
