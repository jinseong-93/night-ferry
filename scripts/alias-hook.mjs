// node 로 소스를 직접 실행할 때 "@/..." 경로 별칭을 풀어줍니다.
// Next.js 와 vitest 는 각자 리졸버가 있지만 plain node 는 없어서 필요합니다.
// tsconfig.json 의 paths 설정과 같은 의미입니다.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const srcDir = path.resolve(import.meta.dirname, "../src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const base = path.join(srcDir, specifier.slice(2));
    // 확장자가 없으면 .ts 를 붙입니다. 우리 소스는 전부 .ts 입니다.
    const target = path.extname(base) ? base : `${base}.ts`;
    return nextResolve(pathToFileURL(target).href, context);
  },
});
