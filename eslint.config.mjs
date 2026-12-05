import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['node_modules/', 'dist/', 'coverage/', '.husky/'],
  },
  ...tseslint.configs.recommended,
  prettier,
  {
    rules: {
      // The existing tree predates type-aware linting; keep the signal useful
      // without forcing an unrelated `any` cleanup in this hardening slice.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // The services omit sensitive fields with `const { password, ...safe }`.
          ignoreRestSiblings: true,
        },
      ],
      'no-console': 'warn',
    },
  },
);
