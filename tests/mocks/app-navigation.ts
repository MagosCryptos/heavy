// Mock for $app/navigation — route pages import goto/invalidate at module load,
// which Vite must resolve even when a test never navigates.
import { vi } from 'vitest';

export const goto = vi.fn();
export const invalidate = vi.fn();
export const invalidateAll = vi.fn();
export const preloadData = vi.fn();
export const preloadCode = vi.fn();
export const afterNavigate = vi.fn();
export const beforeNavigate = vi.fn();
