import { QueryClient } from "@tanstack/react-query";

/**
 * Stale time per data class (milliseconds), documented in one place so every
 * feature uses the same value instead of inventing its own.
 *
 * - reference      catalogs and calendar shapes; they change with settings, so
 *                  a long window plus tag invalidation is safe.
 * - reviewQueue    Grade Review queue / my submissions; marks move constantly
 *                  during review, and every decision invalidates it anyway.
 * - personalGrades gradebook reads and a student's own marks.
 * - reports        whole-school aggregates; expensive and snapshot-like.
 * - notifications  bell count and nav badges.
 * - documents      generated documents are user-triggered - never reused.
 */
export const STALE_TIME = {
  reference: 5 * 60_000,
  reviewQueue: 15_000,
  personalGrades: 30_000,
  reports: 5 * 60_000,
  notifications: 15_000,
  documents: 0,
} as const;

/**
 * The single SPA QueryClient. Server-side caching (services/shared perf
 * engine) complements this layer: the client decides how long a rendered
 * value may be reused, the server decides how long a computed response may.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STALE_TIME.personalGrades,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});
