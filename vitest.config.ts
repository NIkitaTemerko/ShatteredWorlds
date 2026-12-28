import { defineConfig } from 'vitest/config';

export default defineConfig({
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
