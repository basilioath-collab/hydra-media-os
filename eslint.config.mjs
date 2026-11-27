import parser from '@typescript-eslint/parser';
import plugin from '@typescript-eslint/eslint-plugin';
export default [
  { ignores: ['**/.next/**', '**/next-env.d.ts', '**/node_modules/**'] },
  { files: ['**/*.{ts,tsx}'], languageOptions: { parser }, plugins: { '@typescript-eslint': plugin },
    rules: { ...plugin.configs.recommended.rules } },
];
