import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/coverage/**",
      "**/dist/**",
      "**/dist-mobile/**",
      "apps/mobile/www/**",
      "apps/mobile/android/**/build/**",
      "apps/mobile/android/app/src/main/assets/**",
      "**/node_modules/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
