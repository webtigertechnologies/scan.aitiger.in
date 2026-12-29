import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "dist/**", "src/generated/**", "next-env.d.ts", ".data/**"] },
  ...next,
  ...ts,
  // Images are private files behind a sign-in check, so Next's image optimiser cannot fetch them.
  { rules: { "@next/next/no-img-element": "off", "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }] } },
];
export default config;
