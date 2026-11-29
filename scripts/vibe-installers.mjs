/**
 * Backwards-compatible wrapper around ./build-output.mjs.
 * Installers no longer write to %USERPROFILE%\Desktop\Vibe Installers; they land inside Prowtege/builds/.
 */
import { buildsDir, freeArchiveName, publishBuildFile } from "./build-output.mjs";

export { buildsDir, publishBuildFile };

export function vibeInstallersDir(env = process.env) {
  return buildsDir("windows", env);
}

export function freePrevName(dest) {
  return freeArchiveName(dest, buildsDir("windows"));
}

export function copyToVibeInstallers(src, outDir = buildsDir("windows")) {
  const { dest, archived, same } = publishBuildFile(src, outDir);
  return { dest, kept: archived, same };
}
