import { describe, expect, it } from 'vitest';
import { DAHOMEY_FRAME, DAHOMEY_ORIGIN, isEmbedContext, isToolPath } from './dahomeyEmbed';
describe('DaHomey music workspace embedding', () => {
  const input = { framed: true, name: DAHOMEY_FRAME, referrer: DAHOMEY_ORIGIN + '/', origin: 'https://gleeworld.org' };
  it('isolates only a designated frame', () => {
    expect(isEmbedContext(input)).toBe(true);
    expect(isEmbedContext({ ...input, framed: false })).toBe(false);
    expect(isEmbedContext({ ...input, name: '' })).toBe(false);
    expect(isEmbedContext({ ...input, referrer: 'https://dahomey.app.evil.test/' })).toBe(false);
    expect(isEmbedContext({ ...input, referrer: 'https://gleeworld.org/auth' })).toBe(true);
    expect(isEmbedContext({ ...input, referrer: '' })).toBe(true);
  });
  it('only removes navigation chrome for the intended tool routes', () => {
    for (const path of ['/studio', '/studio/sessions/test', '/studio/videos', '/studio/videos/test', '/dashboard/reading-music', '/dashboard/sight-reading/editor/test']) expect(isToolPath(path)).toBe(true);
    for (const path of ['/auth', '/dashboard', '/studio-hidden', '/studio/sessions/test/other', '/dashboard/reading-music/other', '/dashboard/admin']) expect(isToolPath(path)).toBe(false);
  });
});
