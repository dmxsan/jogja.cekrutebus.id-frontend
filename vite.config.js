import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [],
  build: {
    rollupOptions: {
      onwarn(warning, superOnWarn) {
        if (warning.code === 'THIS_IS_UNDEFINED') {
          return;
        }
        superOnWarn(warning);
      },
    },
  },
});
