import type { DeepLessonContent } from '../types';

// Reads a pre-generated lesson from the static library (public/lessons/<moduleId>.json).
// Returns null when the lesson is not in the library, the network fails, or the file is not valid,
// so the caller can fall back to the AI route.
export async function fetchLibraryLesson(moduleId: string): Promise<DeepLessonContent | null> {
  if (!/^[a-z0-9-]+$/i.test(moduleId)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`/lessons/${moduleId}.json`, { signal: controller.signal });
    if (!res.ok) return null;
    if (!(res.headers.get('content-type') || '').includes('json')) return null;
    const data = await res.json();
    if (!data || data.moduleId !== moduleId || !Array.isArray(data.coreConcepts)) return null;
    return data as DeepLessonContent;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
