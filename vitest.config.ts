import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [svelte({ hot: false })],
  test: {
    include: ['tests/**/*.test.ts'],
    unstubGlobals: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/shared/model/itemComponents/**/*.ts',
        'src/documents/Actor/timedItemEffects.ts',
        'src/view/BaseCharacter/itemPresentation.ts',
      ],
    },
  },
});
