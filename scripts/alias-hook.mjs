// node 로 소스를 직접 실행할 때 "@/..." 경로 별칭을 풀어줍니다.
// Next.js 와 vitest 는 각자 리졸버가 있지만 plain node 는 없어서 필요합니다.
// tsconfig.json 의 paths 설정과 같은 의미입니다.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const srcDir = path.resolve(import.meta.dirname, "../src");

/**
 * 확장자가 없으면 `.ts` 와 `/index.ts` 를 차례로 봅니다.
 *
 * `/index.ts` 를 안 보면 `@/modules/trading` 같은 디렉터리 임포트가 실패합니다.
 * Next.js·vitest 는 알아서 푸는데 plain node 만 못 풀어서, 소스가 아니라
 * 스크립트에서만 터집니다. 한참 뒤에야 드러나는 종류의 차이입니다.
 */
function resolveTs(base) {
  if (path.extname(base)) return base;
  const file = `${base}.ts`;
  if (existsSync(file)) return file;
  const index = path.join(base, "index.ts");
  if (existsSync(index)) return index;
  return file; // 없으면 .ts 로 두고 node 가 에러를 내게 합니다
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!specifier.startsWith("@/")) return nextResolve(specifier, context);
    const target = resolveTs(path.join(srcDir, specifier.slice(2)));
    return nextResolve(pathToFileURL(target).href, context);
  },
});
