import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

/**
 * Next.js rules plus the TypeScript set; ignores for build output are built in.
 *
 * Baseline: the app was written before ESLint ran here, so the rules below
 * report today's code as warnings instead of failing the build. They are real
 * findings queued for a separate cleanup, not rules to keep off forever.
 */
export default [
  ...coreWebVitals,
  ...typescript,
  {
    ignores: ["tsconfig.tsbuildinfo", "coverage/**"],
  },
  {
    rules: {
      // React Compiler-era checks (react-hooks v7): the existing screens set
      // state in effects and read refs during render on purpose.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/immutability": "warn",
      // `useLocal` is a storage helper, not a hook; the rule reads the name.
      "react-hooks/rules-of-hooks": "warn",
      // The settings screens keep a local `module` variable naming a module.
      "@next/next/no-assign-module-variable": "warn",
      "@next/next/no-html-link-for-pages": "warn",
    },
  },
];
